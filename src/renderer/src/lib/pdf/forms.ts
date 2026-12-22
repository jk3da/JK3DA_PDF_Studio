import {
  PDFDocument,
  PDFTextField,
  PDFCheckBox,
  PDFDropdown,
  PDFRadioGroup,
  PDFOptionList,
  PDFDict
} from 'pdf-lib'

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
  const doc = await PDFDocument.load(bytes)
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

/** Schreibt Werte in die Felder und gibt neue Bytes zurück. */
export async function applyValues(
  bytes: Uint8Array,
  values: Record<string, FieldValue>
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes)
  const form = doc.getForm()
  for (const f of form.getFields()) {
    const name = f.getName()
    if (!(name in values)) continue
    const v = values[name]
    if (f instanceof PDFTextField && typeof v === 'string') f.setText(v)
    else if (f instanceof PDFCheckBox) (v ? f.check() : f.uncheck())
    else if (f instanceof PDFDropdown && typeof v === 'string') {
      if (v) f.select(v)
    } else if (f instanceof PDFRadioGroup && typeof v === 'string') {
      if (v) f.select(v)
    } else if (f instanceof PDFOptionList && Array.isArray(v)) {
      if (v.length) f.select(v)
    }
  }
  return doc.save()
}

/** Brennt das Formular fest (Felder werden zu statischem Inhalt). */
export async function flattenForm(bytes: Uint8Array): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes)
  doc.getForm().flatten()
  return doc.save()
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
  const doc = await PDFDocument.load(bytes)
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
      const r = w.getRectangle()
      const ph = pages[pi].getHeight()
      widgets.push({
        page: pi + 1,
        x: Math.round(r.x),
        y: Math.round(ph - r.y - r.height),
        w: Math.round(r.width),
        h: Math.round(r.height)
      })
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
export async function fillFields(bytes: Uint8Array, values: Record<string, unknown>): Promise<FillReport> {
  const doc = await PDFDocument.load(bytes)
  const form = doc.getForm()
  const byName = new Map(form.getFields().map((f) => [f.getName(), f]))
  const applied: string[] = []
  const errors: { name: string; error: string }[] = []
  for (const [name, v] of Object.entries(values)) {
    const f = byName.get(name)
    if (!f) {
      errors.push({ name, error: 'unknown field' })
      continue
    }
    try {
      if (f instanceof PDFTextField) f.setText(v === null || v === undefined ? '' : String(v))
      else if (f instanceof PDFCheckBox) (truthy(v) ? f.check() : f.uncheck())
      else if (f instanceof PDFDropdown || f instanceof PDFRadioGroup) {
        const s = String(v ?? '')
        const opts = f.getOptions()
        if (!opts.includes(s)) throw new Error(`value must be one of: ${opts.join(', ')}`)
        f.select(s)
      } else if (f instanceof PDFOptionList) {
        const list = Array.isArray(v) ? v.map(String) : [String(v)]
        const bad = list.filter((x) => !f.getOptions().includes(x))
        if (bad.length) throw new Error(`invalid options: ${bad.join(', ')}`)
        f.select(list)
      } else throw new Error('unsupported field type')
      applied.push(name)
    } catch (e) {
      errors.push({ name, error: e instanceof Error ? e.message : String(e) })
    }
  }
  return { bytes: applied.length ? await doc.save() : bytes, applied, errors }
}
