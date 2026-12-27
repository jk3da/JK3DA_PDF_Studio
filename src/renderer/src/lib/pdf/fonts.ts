import fontkit from '@pdf-lib/fontkit'
import { StandardFonts, degrees, type PDFDocument, type PDFFont, type PDFPage, type RGB } from 'pdf-lib'
import { sanitizeForFont } from '../annotations/textLayout'
import type { FontFamily } from '../annotations/types'
import { FALLBACK_FONTS, SYSTEM_FONTS } from '../../../../shared/systemFonts'

/**
 * Schriften für alles, was die App ins PDF schreibt.
 *
 * Normalfall: die 14 Standardschriften (keine Einbettung, kleine Dateien). Sie
 * können aber nur westeuropäische Zeichen. Enthält ein Text mehr — Ł, Kyrillisch,
 * Griechisch, ✓, Chinesisch … —, wird die passende Windows-Systemschrift als
 * Teilmenge eingebettet; fehlende Zeichen holt eine Ersatzschrift.
 */

/** Liefert die Bytes einer Schriftdatei (nur Dateiname, z. B. "arial.ttf") oder null. */
export type FontLoader = (file: string) => Promise<Uint8Array | null>

// Reihenfolge: normal, fett, kursiv, fett+kursiv
const STANDARD: Record<FontFamily, [StandardFonts, StandardFonts, StandardFonts, StandardFonts]> = {
  sans: [StandardFonts.Helvetica, StandardFonts.HelveticaBold, StandardFonts.HelveticaOblique, StandardFonts.HelveticaBoldOblique],
  serif: [StandardFonts.TimesRoman, StandardFonts.TimesRomanBold, StandardFonts.TimesRomanItalic, StandardFonts.TimesRomanBoldItalic],
  mono: [StandardFonts.Courier, StandardFonts.CourierBold, StandardFonts.CourierOblique, StandardFonts.CourierBoldOblique]
}

// Metrisch passende Windows-Schriften (Arial ≙ Helvetica, Times New Roman ≙ Times, Courier New ≙ Courier).
const SYSTEM: Record<FontFamily, readonly string[]> = SYSTEM_FONTS
const FALLBACKS: readonly string[] = FALLBACK_FONTS

const loaderCache = new Map<string, Promise<Uint8Array | null>>()

/** Standard-Lader: Windows-Schriftordner über den Main-Prozess. Ohne App (Tests) gibt es keine. */
export const defaultFontLoader: FontLoader = (file) => {
  const api = (globalThis as { jk3da?: { systemFont?: (f: string) => Promise<Uint8Array | null> } }).jk3da
  if (!api?.systemFont) return Promise.resolve(null)
  let p = loaderCache.get(file)
  if (!p) {
    p = api.systemFont(file).catch(() => null)
    loaderCache.set(file, p)
  }
  return p
}

interface Face {
  font: PDFFont
  has: Set<number>
}

/** Systemschrift, deren Zeichenvorrat bekannt ist; eingebettet wird sie erst, wenn sie gebraucht wird. */
interface Candidate {
  has: Set<number>
  embed: () => Promise<Face>
}

type KitFont = ReturnType<typeof fontkit.create>

/** Schriftsammlungen (.ttc) enthalten mehrere Schriften — pdf-lib erwartet eine: die erste nehmen. */
function openFont(data: Uint8Array, name?: string): KitFont {
  const f = fontkit.create(data, name) as unknown as { fonts?: KitFont[] }
  return f.fonts ? f.fonts[0] : (f as unknown as KitFont)
}

const charsets = new Map<string, Set<number>>()

export interface DrawTextOptions {
  x: number
  y: number
  size: number
  color: RGB
  opacity?: number
  /** Drehung in Grad gegen den Uhrzeigersinn um (x, y). */
  rotate?: number
}

/** Eine Schrift samt Ersatzschriften: misst und zeichnet gemischte Texte als wäre es eine. */
export class TextFont {
  private union: Set<number>

  constructor(private faces: Face[]) {
    this.union = faces.length === 1 ? faces[0].has : new Set(faces.flatMap((f) => [...f.has]))
  }

  /** Ersetzt Zeichen, die keine der Schriften darstellen kann. */
  clean(text: string): string {
    return sanitizeForFont(text, this.union)
  }

  private runs(text: string): { font: PDFFont; text: string }[] {
    if (this.faces.length === 1) return text ? [{ font: this.faces[0].font, text }] : []
    const out: { font: PDFFont; text: string }[] = []
    for (const ch of text) {
      const cp = ch.codePointAt(0) ?? 63
      const face = this.faces.find((f) => f.has.has(cp)) ?? this.faces[0]
      const last = out[out.length - 1]
      if (last && last.font === face.font) last.text += ch
      else out.push({ font: face.font, text: ch })
    }
    return out
  }

  width(text: string, size: number): number {
    let w = 0
    for (const r of this.runs(text)) w += r.font.widthOfTextAtSize(r.text, size)
    return w
  }

  draw(page: PDFPage, text: string, o: DrawTextOptions): void {
    const rad = ((o.rotate ?? 0) * Math.PI) / 180
    const cos = Math.cos(rad)
    const sin = Math.sin(rad)
    let advance = 0
    for (const r of this.runs(text)) {
      page.drawText(r.text, {
        x: o.x + advance * cos,
        y: o.y + advance * sin,
        size: o.size,
        font: r.font,
        color: o.color,
        ...(o.opacity !== undefined ? { opacity: o.opacity } : {}),
        ...(o.rotate ? { rotate: degrees(o.rotate) } : {})
      })
      advance += r.font.widthOfTextAtSize(r.text, o.size)
    }
  }
}

/** Schriftverwaltung für EIN Dokument (bettet jede Schrift höchstens einmal ein). */
export class FontBook {
  private std = new Map<StandardFonts, Promise<Face>>()
  private sys = new Map<string, Promise<Candidate | null>>()
  private kitRegistered = false

  constructor(
    private pdf: PDFDocument,
    private load: FontLoader = defaultFontLoader
  ) {}

  private standard(f: StandardFonts): Promise<Face> {
    let p = this.std.get(f)
    if (!p) {
      p = this.pdf.embedFont(f).then((font) => ({ font, has: new Set(font.getCharacterSet()) }))
      this.std.set(f, p)
    }
    return p
  }

  private system(file: string): Promise<Candidate | null> {
    let p = this.sys.get(file)
    if (!p) {
      p = (async (): Promise<Candidate | null> => {
        const bytes = await this.load(file)
        if (!bytes) return null
        try {
          let has = charsets.get(file)
          if (!has) {
            has = new Set((openFont(bytes) as unknown as { characterSet: number[] }).characterSet)
            charsets.set(file, has)
          }
          const charset = has
          let face: Promise<Face> | null = null
          return {
            has: charset,
            embed: () => {
              if (!face) {
                if (!this.kitRegistered) {
                  this.pdf.registerFontkit({ create: openFont })
                  this.kitRegistered = true
                }
                face = this.pdf.embedFont(bytes, { subset: true }).then((font) => ({ font, has: charset }))
              }
              return face
            }
          }
        } catch {
          return null
        }
      })()
      this.sys.set(file, p)
    }
    return p
  }

  /** Schrift für einen konkreten Text: Standardschrift, wenn sie reicht — sonst Systemschrift mit Ersatz. */
  async forText(text: string, family: FontFamily = 'sans', bold = false, italic = false): Promise<TextFont> {
    const idx = (bold ? 1 : 0) + (italic ? 2 : 0)
    const std = await this.standard(STANDARD[family][idx])
    const missing = new Set<number>()
    for (const ch of text) {
      const cp = ch.codePointAt(0) ?? 63
      if (ch !== '\n' && ch !== '\r' && ch !== '\t' && !std.has.has(cp)) missing.add(cp)
    }
    if (missing.size === 0) return new TextFont([std])

    const primary = await this.system(SYSTEM[family][idx])
    if (!primary) return new TextFont([std])
    const faces = [await primary.embed()]
    const open = new Set([...missing].filter((cp) => !primary.has.has(cp)))
    for (const file of FALLBACKS) {
      if (open.size === 0) break
      const cand = await this.system(file)
      if (!cand) continue
      const covered = [...open].filter((cp) => cand.has.has(cp))
      if (covered.length === 0) continue
      faces.push(await cand.embed())
      covered.forEach((cp) => open.delete(cp))
    }
    return new TextFont(faces)
  }

  /**
   * EINE Schrift für den ganzen Text: die Standardschrift (nichts wird eingebettet),
   * wenn sie alle Zeichen kennt — sonst eine Systemschrift. Null = nicht darstellbar.
   */
  async plain(text: string): Promise<PDFFont | null> {
    const std = await this.standard(StandardFonts.Helvetica)
    let covered = true
    for (const ch of text) {
      if (!std.has.has(ch.codePointAt(0) ?? 63)) {
        covered = false
        break
      }
    }
    return covered ? std.font : this.singleFor(text)
  }

  /** Eine einzelne einbettbare Schrift, die den Text vollständig darstellen kann (für Formularfelder), sonst null. */
  async singleFor(text: string): Promise<PDFFont | null> {
    const cps = new Set<number>()
    for (const ch of text) {
      const cp = ch.codePointAt(0) ?? 63
      if (ch !== '\n' && ch !== '\r' && ch !== '\t') cps.add(cp)
    }
    for (const file of [SYSTEM.sans[0], ...FALLBACKS]) {
      const cand = await this.system(file)
      if (cand && [...cps].every((cp) => cand.has.has(cp))) return (await cand.embed()).font
    }
    return null
  }
}
