import {
  beginText,
  endText,
  popGraphicsState,
  pushGraphicsState,
  setCharacterSqueeze,
  setFontAndSize,
  setTextMatrix,
  setTextRenderingMode,
  showText,
  TextRenderingMode,
  type PDFFont,
  type PDFName,
  type PDFOperator
} from 'pdf-lib'
import { loadPdf } from '../pdf/doc'
import { beginUpright, endUpright, pageGeometry } from '../pdf/geometry'
import { FontBook, defaultFontLoader, type FontLoader } from '../pdf/fonts'

/**
 * Erkannter Text einer Seite — in Ansichts-Koordinaten: Punkte, Ursprung oben
 * links, so wie die Seite angezeigt wird (nach Drehung und Beschnitt).
 */
export interface OcrWord {
  text: string
  x: number
  y: number
  w: number
  h: number
}

export interface OcrLine {
  words: OcrWord[]
  /** Grundlinie der Zeile (zwei Punkte, in Leserichtung). */
  baseline: { x0: number; y0: number; x1: number; y1: number }
  /** Schriftgröße in Punkt. */
  size: number
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

/** Steuerzeichen entfernen — sie haben in einer Textebene nichts verloren. */
function cleanWord(text: string): string {
  let out = ''
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0
    if (cp >= 0x20 && cp !== 0x7f && !(cp >= 0x80 && cp < 0xa0)) out += ch
  }
  return out.trim()
}

/**
 * Legt erkannten Text UNSICHTBAR über die vorhandenen Seiten (Textmodus 3).
 * Die Seiten selbst bleiben unangetastet: Bildqualität, Formularfelder,
 * Lesezeichen, Links und Metadaten bleiben erhalten — das Dokument wird nur
 * durchsuchbar und sein Text markier- und kopierbar.
 *
 * `pages`: Seitenindex (0-basiert) → Zeilen. Liefert die neuen Bytes und die Zahl
 * der geschriebenen Wörter.
 */
export async function addTextLayer(
  bytes: Uint8Array,
  pages: ReadonlyMap<number, readonly OcrLine[]>,
  loader: FontLoader = defaultFontLoader
): Promise<{ bytes: Uint8Array; words: number }> {
  const pdf = await loadPdf(bytes)
  const book = new FontBook(pdf, loader)
  const all = pdf.getPages()
  let written = 0

  for (const [index, lines] of pages) {
    const page = all[index]
    if (!page || lines.length === 0) continue
    const g = pageGeometry(page)
    const keys = new Map<PDFFont, PDFName>()
    const ops: PDFOperator[] = []

    for (const line of lines) {
      const size = clamp(line.size, 2, 300)
      // Leserichtung der Zeile (Ansicht: y nach unten). Ohne brauchbare Grundlinie: waagerecht.
      let dx = line.baseline.x1 - line.baseline.x0
      let dy = line.baseline.y1 - line.baseline.y0
      const len = Math.hypot(dx, dy)
      if (len < 0.5) {
        dx = 1
        dy = 0
      } else {
        dx /= len
        dy /= len
      }
      const flat = Math.abs(dx) >= Math.abs(dy)

      for (const word of line.words) {
        const text = cleanWord(word.text)
        if (!text || !(word.w > 0) || !(word.h > 0)) continue
        const font = await book.plain(text)
        if (!font) continue
        const natural = font.widthOfTextAtSize(text, size)
        if (!(natural > 0)) continue

        // Startpunkt auf der Grundlinie und Länge des Worts entlang der Zeile.
        let sx: number
        let sy: number
        let along: number
        if (flat) {
          sx = dx >= 0 ? word.x : word.x + word.w
          sy = len < 0.5 ? word.y + word.h : line.baseline.y0 + ((sx - line.baseline.x0) * dy) / dx
          along = word.w / Math.abs(dx)
        } else {
          sy = dy >= 0 ? word.y : word.y + word.h
          sx = line.baseline.x0 + ((sy - line.baseline.y0) * dx) / dy
          along = word.h / Math.abs(dy)
        }

        let key = keys.get(font)
        if (!key) {
          key = page.node.newFontDictionary(font.name, font.ref)
          keys.set(font, key)
        }
        ops.push(
          setFontAndSize(key, size),
          // Breite exakt an das erkannte Wort anpassen: so sitzt die Markierung auf dem Bild.
          setCharacterSqueeze(clamp((along / natural) * 100, 5, 2000)),
          // Aufrechter Raum: y nach oben — die Richtung (dx, dy) der Ansicht wird zu (dx, -dy).
          setTextMatrix(dx, -dy, dy, dx, sx, g.height - sy),
          // Leerzeichen am Ende: Wörter bleiben beim Kopieren in jedem Programm getrennt.
          showText(font.encodeText(`${text} `))
        )
        written++
      }
    }

    if (ops.length === 0) continue
    beginUpright(page, g)
    page.pushOperators(pushGraphicsState(), beginText(), setTextRenderingMode(TextRenderingMode.Invisible), ...ops, endText(), popGraphicsState())
    endUpright(page, g)
  }

  if (written === 0) return { bytes, words: 0 }
  return { bytes: await pdf.save(), words: written }
}

// ------------------------------------------------- Vorhandenen Text aussparen

export interface Box {
  x0: number
  y0: number
  x1: number
  y1: number
}

/**
 * Wörter, die dort liegen, wo die Seite schon echten Text hat, werden nicht noch
 * einmal geschrieben (sonst fände die Suche alles doppelt — auch nach einem
 * zweiten Durchlauf der Texterkennung).
 */
export function dropCovered(lines: readonly OcrLine[], existing: readonly Box[]): OcrLine[] {
  if (existing.length === 0) return lines.slice()
  const out: OcrLine[] = []
  for (const line of lines) {
    const words = line.words.filter((w) => {
      const cx = w.x + w.w / 2
      const cy = w.y + w.h / 2
      return !existing.some((b) => cx >= b.x0 && cx <= b.x1 && cy >= b.y0 && cy <= b.y1)
    })
    if (words.length > 0) out.push({ ...line, words })
  }
  return out
}

export const countWords = (lines: readonly OcrLine[]): number => lines.reduce((n, l) => n + l.words.length, 0)
