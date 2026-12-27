import { describe, it, expect } from 'vitest'
import { PDFDocument, degrees } from 'pdf-lib'
import { addTextLayer, countWords, dropCovered, type OcrLine } from './textLayer'
import { toLines } from './lines'
import { fsFonts, hasSystemFont, pageText, richDoc, scan, shownAt } from '../pdf/__testkit__/kit'

/** Eine waagerechte Zeile aus Wörtern [Text, x, Breite] mit Grundlinie y. */
function line(y: number, words: [string, number, number][], size = 12): OcrLine {
  const x0 = words[0][1]
  const last = words[words.length - 1]
  return {
    words: words.map(([text, x, w]) => ({ text, x, y: y - size * 0.8, w, h: size })),
    baseline: { x0, y0: y, x1: last[1] + last[2], y1: y },
    size
  }
}

describe('Texterkennung: unsichtbare Textebene', () => {
  it('legt den Text über die Seite, ohne Formular, Lesezeichen und Metadaten anzutasten', async () => {
    const src = await richDoc()
    const before = await scan(src)
    const res = await addTextLayer(src, new Map([[1, [line(212, [['GESCANNTER', 100, 120], ['TEXT', 230, 50]])]]]))
    expect(res.words).toBe(2)
    const after = await scan(res.bytes)
    expect(after.pages).toBe(3)
    expect(after.pageObjects).toBe(before.pageObjects)
    expect(after.fields).toEqual(before.fields)
    expect(after.outlineTitles).toEqual(before.outlineTitles)
    expect(after.title).toBe(before.title)
    expect(after.hasXmp).toBe(true)
    // Die bisherigen Inhalte stehen weiter da — die Seite wurde nicht ersetzt.
    expect(after.contains('INHALT-2')).toBe(true)
    expect(await pageText(res.bytes, 2)).toContain('GESCANNTER TEXT')
    // Andere Seiten sind unberührt.
    expect(await pageText(res.bytes, 1)).not.toContain('GESCANNTER')
  })

  it('der Text ist unsichtbar (Textmodus 3) und sitzt an der erkannten Stelle', async () => {
    const res = await addTextLayer(await richDoc(), new Map([[0, [line(300, [['Rechnung', 72, 80]])]]]))
    expect((await scan(res.bytes)).contains('3 Tr')).toBe(true)
    expect(await shownAt(res.bytes, 1, 'Rechnung')).toEqual({ x: 72, y: 300 })
  })

  it('die Breite wird an das erkannte Wort angepasst', async () => {
    const res = await addTextLayer(await richDoc(), new Map([[0, [line(300, [['Breit', 100, 300]], 10)]]]))
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const doc = await pdfjs.getDocument({ data: res.bytes.slice(0), verbosity: 0 }).promise
    const tc = await (await doc.getPage(1)).getTextContent()
    const item = (tc.items as { str?: string; width?: number }[]).find((i) => i.str?.includes('Breit'))
    await doc.destroy()
    // "Breit" ist in 10 pt von Natur aus etwa 22 pt breit — hier muss es die 300 pt des Bildes überdecken.
    expect(item?.width ?? 0).toBeGreaterThan(295)
  })

  it('gedrehte Seite: der Text landet dort, wo man das Wort sieht', async () => {
    const d = await PDFDocument.create()
    d.addPage([595, 842]).setRotation(degrees(90))
    const res = await addTextLayer(await d.save(), new Map([[0, [line(110, [['Quer', 300, 60]])]]]))
    expect(await shownAt(res.bytes, 1, 'Quer')).toEqual({ x: 300, y: 110 })
  })

  it('beschnittene Seite: Koordinaten gelten für den sichtbaren Ausschnitt', async () => {
    const d = await PDFDocument.create()
    const p = d.addPage([595, 842])
    p.setCropBox(100, 200, 300, 400)
    const res = await addTextLayer(await d.save(), new Map([[0, [line(50, [['Ausschnitt', 20, 90]])]]]))
    expect(await shownAt(res.bytes, 1, 'Ausschnitt')).toEqual({ x: 20, y: 50 })
  })

  it('senkrecht laufende Zeile bekommt gedrehten Text an der richtigen Stelle', async () => {
    // Zeile läuft von oben nach unten (Grundlinie x = 200).
    const down: OcrLine = { words: [{ text: 'Hochkant', x: 200, y: 100, w: 12, h: 90 }], baseline: { x0: 200, y0: 100, x1: 200, y1: 190 }, size: 12 }
    const res = await addTextLayer(await richDoc(), new Map([[2, [down]]]))
    expect(await shownAt(res.bytes, 3, 'Hochkant')).toEqual({ x: 200, y: 100 })
  })

  it.runIf(hasSystemFont('arial.ttf'))('Umlaute und nicht-westliche Zeichen bleiben lesbar', async () => {
    const res = await addTextLayer(await richDoc(), new Map([[0, [line(300, [['Größe', 72, 50], ['Żółć', 130, 40], ['Привет', 180, 60]])]]]), fsFonts)
    expect(res.words).toBe(3)
    const text = await pageText(res.bytes, 1)
    expect(text).toContain('Größe')
    expect(text).toContain('Żółć')
    expect(text).toContain('Привет')
  })

  it('nicht darstellbare Wörter und Steuerzeichen werden ausgelassen statt zu scheitern', async () => {
    const none = async (): Promise<null> => null
    const res = await addTextLayer(await richDoc(), new Map([[0, [line(300, [['gut', 72, 30], ['\u4e2d\u6587', 110, 30], ['\u0007\u0000', 150, 10]])]]]), none)
    expect(res.words).toBe(1)
    expect(await pageText(res.bytes, 1)).toContain('gut')
  })

  it('ohne erkannten Text bleibt das Dokument Byte für Byte, wie es war', async () => {
    const src = await richDoc()
    expect((await addTextLayer(src, new Map())).bytes).toBe(src)
    expect((await addTextLayer(src, new Map([[0, []]]))).bytes).toBe(src)
    // Seite, die es nicht gibt
    expect((await addTextLayer(src, new Map([[9, [line(10, [['x', 1, 5]])]]]))).bytes).toBe(src)
  })

  it('ein zweiter Durchlauf schreibt nichts doppelt (vorhandener Text wird ausgespart)', async () => {
    const lines = [line(212, [['Schon', 100, 40], ['da', 145, 15], ['Neu', 400, 30]])]
    const kept = dropCovered(lines, [{ x0: 95, y0: 198, x1: 165, y1: 216 }])
    expect(kept).toHaveLength(1)
    expect(kept[0].words.map((w) => w.text)).toEqual(['Neu'])
    expect(countWords(kept)).toBe(1)
    // Zeilen, von denen nichts übrig bleibt, verschwinden ganz.
    expect(dropCovered(lines, [{ x0: 0, y0: 0, x1: 600, y1: 800 }])).toEqual([])
    expect(dropCovered(lines, [])).toEqual(lines)
  })
})

describe('Rohdaten der Erkennung', () => {
  const word = (text: string, x0: number, y0: number, x1: number, y1: number, confidence = 90): object => ({ text, confidence, bbox: { x0, y0, x1, y1 } })
  const block = (lines: object[]): object[] => [{ paragraphs: [{ lines }] }]

  it('rechnet Bildpunkte in Punkte um und übernimmt die Grundlinie', () => {
    const raw = block([
      { bbox: { x0: 300, y0: 600, x1: 900, y1: 660 }, baseline: { x0: 300, y0: 648, x1: 900, y1: 651, has_baseline: true }, words: [word('Hallo', 300, 600, 560, 660), word('Welt', 600, 604, 900, 652)] }
    ])
    const [l] = toLines(raw, 3)
    expect(l.words).toEqual([
      { text: 'Hallo', x: 100, y: 200, w: 260 / 3, h: 20 },
      { text: 'Welt', x: 200, y: 604 / 3, w: 100, h: 16 }
    ])
    expect(l.baseline).toEqual({ x0: 100, y0: 216, x1: 300, y1: 217 })
    expect(l.size).toBe(20)
  })

  it('verwirft Rauschen: unsichere Wörter und einzelne Striche', () => {
    const raw = block([
      {
        bbox: { x0: 0, y0: 0, x1: 500, y1: 40 },
        baseline: { x0: 0, y0: 36, x1: 500, y1: 36 },
        words: [word('sicher', 0, 0, 100, 40, 92), word('vielleicht', 110, 0, 200, 40, 20), word('|', 210, 0, 214, 40, 60), word('—', 220, 0, 260, 40, 95), word('  ', 270, 0, 280, 40, 99)]
      },
      { bbox: { x0: 0, y0: 50, x1: 500, y1: 90 }, baseline: { x0: 0, y0: 86, x1: 500, y1: 86 }, words: [word('~', 0, 50, 20, 90, 10)] }
    ])
    const out = toLines(raw, 1)
    expect(out).toHaveLength(1)
    expect(out[0].words.map((w) => w.text)).toEqual(['sicher', '—'])
  })

  it('ohne Grundlinie dient die Unterkante der Zeile', () => {
    const raw = block([{ bbox: { x0: 10, y0: 10, x1: 110, y1: 30 }, baseline: { x0: 0, y0: 0, x1: 0, y1: 0, has_baseline: false }, words: [word('abc', 10, 10, 60, 30)] }])
    expect(toLines(raw, 1)[0].baseline).toEqual({ x0: 10, y0: 30, x1: 110, y1: 30 })
  })

  it('leere oder fehlende Ergebnisse ergeben keine Zeilen', () => {
    expect(toLines(null, 2)).toEqual([])
    expect(toLines([], 2)).toEqual([])
    expect(toLines([{}], 2)).toEqual([])
  })
})
