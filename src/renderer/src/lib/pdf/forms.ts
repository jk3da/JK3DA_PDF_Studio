import {
  PDFBool,
  PDFName,
  PDFTextField,
  PDFCheckBox,
  PDFDropdown,
  PDFRadioGroup,
  PDFOptionList,
  PDFDict,
  type PDFDocument,
  type PDFForm
} from 'pdf-lib'
import { loadPdf } from './doc'
import { FontBook, type FontLoader } from './fonts'
import { pageGeometry, userRectToView } from './geometry'

export type FieldKind = 'text' | 'checkbox' | 'dropdown' | 'radio' | 'optionlist' | 'other'

export interface FormFieldInfo {
  name: string
  kind: FieldKind
  value: string | boolean | string[]
  options?: string[]
}

export type FieldValue = string | boolean | string[]

/** Liest alle Formularfelder samt aktuellem Wert aus. */
export async function readFields(bytes: Uint8Array): Promise<FormFieldInfo[]> {
  const doc = await loadPdf(bytes)
  const form = doc.getForm()
  return form.getFields().map((f): FormFieldInfo => {
    const name = f.getName()
    if (f instanceof PDFTextField) return { name, kind: 'text', value: f.getText() ?? '' }
    if (f instanceof PDFCheckBox) return { name, kind: 'checkbox', value: f.isChecked() }
    if (f instanceof PDFDropdown)
      return { name, kind: 'dropdown', value: f.getSelected()[0] ?? '', options: f.getOptions() }
    if (f instanceof PDFRadioGroup)
      return { name, kind: 'radio', value: f.getSelected() ?? '', options: f.getOptions() }
    if (f instanceof PDFOptionList)
      return { name, kind: 'optionlist', value: f.getSelected(), options: f.getOptions() }
    return { name, kind: 'other', value: '' }
  })
}

/**
 * Speichert ein ausgefülltes Formular. Die Standardschrift der Felder kann nur
 * westeuropäische Zeichen; enthält ein Wert mehr (Ł, Kyrillisch, ✓ …), wird die
 * Felddarstellung mit einer eingebetteten Systemschrift erzeugt.
 */
async function saveFilled(doc: PDFDocument, form: PDFForm, texts: string[], fonts?: FontLoader): Promise<Uint8Array> {
  try {
    return await doc.save()
  } catch (e) {
    if (!(e instanceof Error) || !/cannot encode/i.test(e.message)) throw e
  }
  const font = await new FontBook(doc, fonts).singleFor(texts.join(''))
  if (font) form.updateFieldAppearances(font)
  // Ohne passende Schrift: Wert speichern und die Darstellung dem Anzeigeprogramm überlassen.
  else form.acroForm.dict.set(PDFName.of('NeedAppearances'), PDFBool.True)
  return doc.save({ updateFieldAppearances: false })
}

const fieldError = (name: string, e: unknown): Error => {
  const msg = e instanceof Error ? e.message : String(e)
  const max = /maxLength=(\d+)/i.exec(msg)
  return new Error(max ? `Feld „${name}" erlaubt höchstens ${max[1]} Zeichen.` : `Feld „${name}": ${msg}`)
}

/** Schreibt Werte in die Felder und gibt neue Bytes zurück. */
export async function applyValues(
  bytes: Uint8Array,
  values: Record<string, FieldValue>,
  fonts?: FontLoader
): Promise<Uint8Array> {
  const doc = await loadPdf(bytes)
  const form = doc.getForm()
  const texts: string[] = []
  for (const f of form.getFields()) {
    const name = f.getName()
    if (!(name in values)) continue
    const v = values[name]
    try {
      if (f instanceof PDFTextField && typeof v === 'string') {
        f.setText(v)
        texts.push(v)
      } else if (f instanceof PDFCheckBox) (v ? f.check() : f.uncheck())
      else if (f instanceof PDFDropdown && typeof v === 'string') {
        if (v) f.select(v)
        texts.push(v)
      } else if (f instanceof PDFRadioGroup && typeof v === 'string') {
        if (v) f.select(v)
      } else if (f instanceof PDFOptionList && Array.isArray(v)) {
        if (v.length) f.select(v)
        texts.push(...v)
      }
    } catch (e) {
      throw fieldError(name, e)
    }
  }
  return saveFilled(doc, form, texts, fonts)
}

/** Brennt das Formular fest (Felder werden zu statischem Inhalt). */
export async function flattenForm(bytes: Uint8Array): Promise<Uint8Array> {
  try {
    const doc = await loadPdf(bytes)
    doc.getForm().flatten()
    return await doc.save()
  } catch (e) {
    if (!(e instanceof Error) || !/cannot encode/i.test(e.message)) throw e
  }
  // Ein Feld ohne fertige Darstellung enthält Zeichen, die die Standardschrift nicht kann:
  // die vorhandenen Darstellungen festschreiben, statt sie neu zu erzeugen.
  const doc = await loadPdf(bytes)
  doc.getForm().flatten({ updateFieldAppearances: false })
  return doc.save({ updateFieldAppearances: false })
}

// ------------------------------------------------- Claude-Steuerung (MCP)

export interface FieldWidgetInfo {
  /** 1-basierte Seite. */
  page: number
  /** Oben-links-Koordinaten in PDF-Punkten (wie die Annotationen). */
  x: number
  y: number
  w: number
  h: number
}

export interface FormFieldLayout extends FormFieldInfo {
  readOnly: boolean
  widgets: FieldWidgetInfo[]
}

/** Wie readFields, zusätzlich mit Seite + Position jedes Widgets. */
export async function readFieldLayout(bytes: Uint8Array): Promise<FormFieldLayout[]> {
  const doc = await loadPdf(bytes)
  const pages = doc.getPages()
  const byRef = new Map<string, number>()
  pages.forEach((p, i) => byRef.set(p.ref.toString(), i))
  // Fallback, falls ein Widget keinen /P-Eintrag hat: über /Annots der Seiten suchen.
  const byDict = new Map<PDFDict, number>()
  pages.forEach((p, i) => {
    const annots = p.node.Annots()
    if (!annots) return
    for (let k = 0; k < annots.size(); k++) {
      const d = annots.lookup(k)
      if (d instanceof PDFDict) byDict.set(d, i)
    }
  })
  const base = await readFields(bytes)
  const fields = doc.getForm().getFields()
  return fields.map((f, idx): FormFieldLayout => {
    const widgets: FieldWidgetInfo[] = []
    for (const w of f.acroField.getWidgets()) {
      const pRef = w.P()
      const pi = (pRef ? byRef.get(pRef.toString()) : undefined) ?? byDict.get(w.dict)
      if (pi === undefined) continue
      // In Ansichts-Koordinaten (wie die Annotationen): Drehung/Beschnitt der Seite berücksichtigen.
      const v = userRectToView(pageGeometry(pages[pi]), w.getRectangle())
      widgets.push({ page: pi + 1, x: Math.round(v.x), y: Math.round(v.y), w: Math.round(v.w), h: Math.round(v.h) })
    }
    return { ...base[idx], readOnly: f.isReadOnly(), widgets }
  })
}

export interface FillReport {
  bytes: Uint8Array
  applied: string[]
  errors: { name: string; error: string }[]
}

const truthy = (v: unknown): boolean =>
  v === true || (typeof v === 'string' && /^(true|ja|yes|x|1|on|an)$/i.test(v.trim())) || v === 1

/** Füllt Felder tolerant: Fehler pro Feld werden gemeldet statt alles abzubrechen. */
export async function fillFields(bytes: Uint8Array, values: Record<string, unknown>, fonts?: FontLoader): Promise<FillReport> {
  const doc = await loadPdf(bytes)
  const form = doc.getForm()
  const byName = new Map(form.getFields().map((f) => [f.getName(), f]))
  const applied: string[] = []
  const errors: { name: string; error: string }[] = []
  const texts: string[] = []
  for (const [name, v] of Object.entries(values)) {
    const f = byName.get(name)
    if (!f) {
      errors.push({ name, error: 'unknown field' })
      continue
    }
    try {
      if (f instanceof PDFTextField) {
        const s = v === null || v === undefined ? '' : String(v)
        f.setText(s)
        texts.push(s)
      }
      else if (f instanceof PDFCheckBox) (truthy(v) ? f.check() : f.uncheck())
      else if (f instanceof PDFDropdown || f instanceof PDFRadioGroup) {
        const s = String(v ?? '')
        const opts = f.getOptions()
        if (!opts.includes(s)) throw new Error(`value must be one of: ${opts.join(', ')}`)
        f.select(s)
        texts.push(s)
      } else if (f instanceof PDFOptionList) {
        const list = Array.isArray(v) ? v.map(String) : [String(v)]
        const bad = list.filter((x) => !f.getOptions().includes(x))
        if (bad.length) throw new Error(`invalid options: ${bad.join(', ')}`)
        f.select(list)
        texts.push(...list)
      } else throw new Error('unsupported field type')
      applied.push(name)
    } catch (e) {
      errors.push({ name, error: e instanceof Error ? e.message : String(e) })
    }
  }
  return { bytes: applied.length ? await saveFilled(doc, form, texts, fonts) : bytes, applied, errors }
}
