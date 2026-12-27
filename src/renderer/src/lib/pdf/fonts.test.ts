import { describe, it, expect } from 'vitest'
import { PDFDocument } from 'pdf-lib'
import { createBlankPdf } from './sample'
import { flattenAnnotations } from './flatten'
import { addWatermark, addHeaderFooter } from './decorate'
import { applyValues, readFields, flattenForm } from './forms'
import { fsFonts, hasSystemFont, pageText, scan } from './__testkit__/kit'
import type { Annotation } from '../annotations/types'

const text = (t: string, over: Partial<Annotation> = {}): Annotation =>
  ({ id: 'a', type: 'text', page: 1, x: 60, y: 80, text: t, fontSize: 14, color: '#000000', ...over }) as Annotation

const arial = hasSystemFont('arial.ttf')
const symbols = hasSystemFont('seguisym.ttf')
const cjk = hasSystemFont('msyh.ttc') || hasSystemFont('msgothic.ttc')
const noFonts = async (): Promise<null> => null

async function form(maxLength?: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const page = doc.addPage([300, 300])
  const f = doc.getForm().createTextField('name')
  if (maxLength) f.setMaxLength(maxLength)
  f.addToPage(page, { x: 10, y: 200, width: 200, height: 20 })
  return doc.save()
}

describe('Text außerhalb von Westeuropa', () => {
  it('westeuropäischer Text braucht keine eingebettete Schrift', async () => {
    const out = await flattenAnnotations(await createBlankPdf(1), [text('Größe: 5 € — „Zitat"')], { fonts: fsFonts })
    expect((await scan(out)).embeddedFonts).toBe(0)
    expect(await pageText(out, 1)).toContain('Größe: 5 €')
  })

  it.skipIf(!arial)('Kyrillisch, Griechisch und Polnisch kommen lesbar ins PDF', async () => {
    const out = await flattenAnnotations(await createBlankPdf(1), [text('Привет Ελλάδα Łódź')], { fonts: fsFonts })
    expect(await pageText(out, 1)).toContain('Привет Ελλάδα Łódź')
    expect((await scan(out)).embeddedFonts).toBe(1)
  })

  it.skipIf(!arial || !symbols)('Häkchen und Pfeile kommen aus der Ersatzschrift — im selben Text', async () => {
    const out = await flattenAnnotations(await createBlankPdf(1), [text('Erledigt ✓ weiter ➜')], { fonts: fsFonts })
    const got = await pageText(out, 1)
    expect(got).toContain('Erledigt')
    expect(got).toContain('✓')
    expect(got).toContain('➜')
  })

  it.skipIf(!arial || !cjk)('Chinesisch/Japanisch aus einer Schriftsammlung (.ttc)', async () => {
    const out = await flattenAnnotations(await createBlankPdf(1), [text('日本語 中文')], { fonts: fsFonts })
    expect((await pageText(out, 1)).replace(/\s/g, '')).toContain('日本語中文')
  })

  it.skipIf(!arial)('eingebettet wird nur eine Teilmenge, nicht die ganze Schrift', async () => {
    const out = await flattenAnnotations(await createBlankPdf(1), [text('Привет')], { fonts: fsFonts })
    expect(out.length).toBeLessThan(60_000)
  })

  it.skipIf(!arial)('fett/kursiv und Notizen, Stempel, Maße gehen denselben Weg', async () => {
    const list: Annotation[] = [
      text('Жирный', { id: 'b', bold: true, italic: true } as Partial<Annotation>),
      { id: 'n', type: 'note', page: 1, x: 300, y: 300, text: 'Заметка', color: '#f59e0b' } as Annotation
    ]
    const got = await pageText(await flattenAnnotations(await createBlankPdf(1), list, { fonts: fsFonts }), 1)
    expect(got).toContain('Жирный')
    expect(got).toContain('Заметка')
  })

  it('ohne Systemschriften bricht nichts ab — unbekannte Zeichen werden ersetzt', async () => {
    const out = await flattenAnnotations(await createBlankPdf(1), [text('Привет ok')], { fonts: noFonts })
    expect(await pageText(out, 1)).toContain('ok')
  })

  it.skipIf(!arial)('Wasserzeichen und Kopfzeile', async () => {
    const wm = await addWatermark(await createBlankPdf(1), { text: 'ЧЕРНОВИК', opacity: 0.2, fontSize: 40 }, fsFonts)
    expect(await pageText(wm, 1)).toContain('ЧЕРНОВИК')
    const hf = await addHeaderFooter(await createBlankPdf(1), { header: 'Łódź', footer: 'Страница' }, fsFonts)
    const got = await pageText(hf, 1)
    expect(got).toContain('Łódź')
    expect(got).toContain('Страница')
  })
})

describe('Formularwerte außerhalb von Westeuropa', () => {
  it.skipIf(!arial)('werden gespeichert und mit eingebetteter Schrift dargestellt', async () => {
    const out = await applyValues(await form(), { name: 'Łukasz Привет' }, fsFonts)
    expect((await readFields(out))[0].value).toBe('Łukasz Привет')
    expect((await scan(out)).embeddedFonts).toBe(1)
    // Auch nach dem Festschreiben ist der Wert zu lesen.
    expect(await pageText(await flattenForm(out), 1)).toContain('Łukasz Привет')
  })

  it('ohne passende Schrift bleibt der Wert erhalten (Darstellung übernimmt das Anzeigeprogramm)', async () => {
    const out = await applyValues(await form(), { name: 'Привет' }, noFonts)
    expect((await readFields(out))[0].value).toBe('Привет')
  })

  it('westeuropäische Werte brauchen keine eingebettete Schrift', async () => {
    const out = await applyValues(await form(), { name: 'Müller €' }, fsFonts)
    expect((await readFields(out))[0].value).toBe('Müller €')
    expect((await scan(out)).embeddedFonts).toBe(0)
  })

  it('zu lange Werte melden das Feld und die erlaubte Länge', async () => {
    await expect(applyValues(await form(6), { name: 'viel zu lang' })).rejects.toThrow('„name" erlaubt höchstens 6 Zeichen')
  })
})
