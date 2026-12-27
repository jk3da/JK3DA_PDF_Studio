import type { OcrLine, OcrWord } from './textLayer'

/** Wörter unter dieser Sicherheit (0–100) sind meist Bildrauschen. */
const MIN_CONFIDENCE = 35

interface RawBox {
  x0: number
  y0: number
  x1: number
  y1: number
}
interface RawWord {
  text?: string
  confidence?: number
  bbox?: RawBox
}
interface RawLine {
  words?: RawWord[]
  bbox?: RawBox
  baseline?: RawBox & { has_baseline?: boolean }
}
export interface RawBlock {
  paragraphs?: { lines?: RawLine[] }[]
}

const hasLetter = (s: string): boolean => /[\p{L}\p{N}]/u.test(s)

/**
 * Rohdaten der Erkennung (Bildpunkte) → Zeilen in Ansichts-Punkten.
 * `scale` = Bildpunkte je Punkt.
 */
export function toLines(blocks: readonly RawBlock[] | null | undefined, scale: number): OcrLine[] {
  const out: OcrLine[] = []
  for (const block of blocks ?? []) {
    for (const para of block.paragraphs ?? []) {
      for (const line of para.lines ?? []) {
        const lb = line.bbox
        if (!lb) continue
        const words: OcrWord[] = []
        for (const w of line.words ?? []) {
          const text = (w.text ?? '').trim()
          const b = w.bbox
          if (!text || !b || !(b.x1 > b.x0) || !(b.y1 > b.y0)) continue
          const conf = typeof w.confidence === 'number' ? w.confidence : 0
          // Einzelne Striche und Punkte ohne Buchstaben sind fast immer Bildrauschen (Linien, Ränder).
          if (conf < MIN_CONFIDENCE || (!hasLetter(text) && conf < 75)) continue
          words.push({ text, x: b.x0 / scale, y: b.y0 / scale, w: (b.x1 - b.x0) / scale, h: (b.y1 - b.y0) / scale })
        }
        if (words.length === 0) continue
        const base = line.baseline
        const usable = base && base.has_baseline !== false && Math.hypot(base.x1 - base.x0, base.y1 - base.y0) > 1
        const baseline = usable
          ? { x0: base.x0 / scale, y0: base.y0 / scale, x1: base.x1 / scale, y1: base.y1 / scale }
          : { x0: lb.x0 / scale, y0: lb.y1 / scale, x1: lb.x1 / scale, y1: lb.y1 / scale }
        const flat = Math.abs(baseline.x1 - baseline.x0) >= Math.abs(baseline.y1 - baseline.y0)
        // Die Zeilenhöhe reicht von der Ober- bis zur Unterlänge — das entspricht etwa der Schriftgröße.
        const size = (flat ? lb.y1 - lb.y0 : lb.x1 - lb.x0) / scale
        out.push({ words, baseline, size: Math.max(2, size) })
      }
    }
  }
  return out
}
