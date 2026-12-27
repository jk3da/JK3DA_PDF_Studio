import { LineCapStyle, LineJoinStyle, rgb, type PDFPage, type RGB } from 'pdf-lib'
import { TEXT_LINE_HEIGHT, TEXT_PAD, type Annotation, type FontFamily, type TextAnnotation } from '../annotations/types'
import { wrapText } from '../annotations/textLayout'
import { dataUrlToBytes } from '../bytes'
import { loadPdf } from './doc'
import { FontBook, type FontLoader, type TextFont } from './fonts'
import { beginUpright, endUpright, pageGeometry, type PageGeometry } from './geometry'

/** Abstand Zeilenoberkante → Grundlinie (in em) bei line-height 1.2 — entspricht CSS mit Arial/Times/Courier New. */
const BASELINE: Record<FontFamily, number> = { sans: 0.9465, serif: 0.9375, mono: 0.8665 }

/** Textrahmen zeichnen: Hintergrund, Rahmenlinie, umgebrochene und ausgerichtete Zeilen. */
function drawTextBox(page: PDFPage, ph: number, a: TextAnnotation, font: TextFont, color: RGB): void {
  const size = a.fontSize
  const family = a.font ?? 'sans'
  const box = a.w !== undefined
  const pad = box ? TEXT_PAD : 0
  const text = font.clean(a.text)
  const measure = (s: string): number => font.width(s, size)
  const lines = wrapText(text, box ? Math.max(1, a.w! - 2 * pad) : undefined, measure)
  const lh = size * TEXT_LINE_HEIGHT
  const contentW = Math.max(0, ...lines.map(measure))
  const boxW = box ? a.w! : contentW
  const boxH = Math.max(box ? (a.h ?? 0) : 0, lines.length * lh + 2 * pad)
  const opacity = a.opacity ?? 1

  if (a.fill || (a.borderColor && (a.borderWidth ?? 1) > 0)) {
    page.drawRectangle({
      x: a.x,
      y: ph - a.y - boxH,
      width: boxW,
      height: boxH,
      ...(a.fill ? { color: hexToRgb(a.fill), opacity } : {}),
      ...(a.borderColor ? { borderColor: hexToRgb(a.borderColor), borderWidth: a.borderWidth ?? 1, borderOpacity: opacity } : {})
    })
  }
  const innerW = boxW - 2 * pad
  lines.forEach((line, i) => {
    if (!line) return
    const w = measure(line)
    const dx = a.align === 'center' ? (innerW - w) / 2 : a.align === 'right' ? innerW - w : 0
    font.draw(page, line, { x: a.x + pad + dx, y: ph - (a.y + pad + i * lh + BASELINE[family] * size), size, color, opacity })
  })
}

/** Polylinie als EIN Pfad (sonst addiert sich die Deckkraft an den Gelenken zu dunklen Punkten). */
function strokePath(page: PDFPage, ph: number, d: string, color: RGB, width: number, opacity: number): void {
  page.drawSvgPath(d, {
    x: 0,
    y: ph,
    borderColor: color,
    borderWidth: width,
    borderOpacity: opacity,
    borderLineCap: LineCapStyle.Round,
    borderLineJoin: LineJoinStyle.Round
  } as Parameters<PDFPage['drawSvgPath']>[1])
}

function hexToRgb(hex: string): RGB {
  const m = hex.replace('#', '')
  const r = parseInt(m.slice(0, 2), 16) / 255
  const g = parseInt(m.slice(2, 4), 16) / 255
  const b = parseInt(m.slice(4, 6), 16) / 255
  return rgb(
    Number.isFinite(r) ? r : 0,
    Number.isFinite(g) ? g : 0,
    Number.isFinite(b) ? b : 0
  )
}

/** Arten, die beim Einbrennen nichts zeichnen (sie werden eigens angewendet). */
const NOT_DRAWN = new Set<Annotation['type']>(['redact', 'crop'])

/**
 * Backt alle Annotationen dauerhaft in eine Kopie des PDFs.
 * Eingabe-Bytes bleiben unangetastet; gibt neue Bytes zurück. Ohne zeichenbare
 * Annotationen kommen die Eingabe-Bytes unverändert zurück (verlustfrei).
 *
 * Koordinaten sind Ansichts-Koordinaten (wie am Bildschirm): Drehung und
 * Beschnitt der Seite werden über pageGeometry berücksichtigt.
 */
export async function flattenAnnotations(
  bytes: Uint8Array,
  annotations: Annotation[],
  opts: { fonts?: FontLoader } = {}
): Promise<Uint8Array> {
  if (!annotations.some((a) => !NOT_DRAWN.has(a.type))) return bytes
  const pdf = await loadPdf(bytes)
  const book = new FontBook(pdf, opts.fonts)
  const pages = pdf.getPages()
  const geoms = new Map<PDFPage, PageGeometry>()

  for (const a of annotations) {
    const page = pages[a.page - 1]
    if (!page || NOT_DRAWN.has(a.type)) continue
    let g = geoms.get(page)
    if (!g) {
      g = pageGeometry(page)
      geoms.set(page, g)
    }
    const ph = g.height
    const color = hexToRgb('color' in a ? a.color : '#000000')

    // Schriften und Bilder vorab laden: zwischen begin/endUpright darf nichts fehlschlagen.
    const helv = a.type === 'measure-area' || (a.type === 'line' && a.measure) ? await book.forText('', 'sans') : null
    const helvBold = a.type === 'note' ? await book.forText('', 'sans', true) : null
    const textFont = a.type === 'text' ? await book.forText(a.text, a.font ?? 'sans', a.bold, a.italic) : null
    const noteFont = a.type === 'note' ? await book.forText(a.text.slice(0, 120), 'sans') : null
    const stampFont = a.type === 'stamp' ? await book.forText(a.label, 'sans', true) : null
    const image =
      a.type === 'image'
        ? a.dataUrl.startsWith('data:image/png')
          ? await pdf.embedPng(dataUrlToBytes(a.dataUrl))
          : await pdf.embedJpg(dataUrlToBytes(a.dataUrl))
        : null

    beginUpright(page, g)
    switch (a.type) {
      case 'text': {
        if (!a.text.trim() || !textFont) break
        drawTextBox(page, ph, a, textFont, color)
        break
      }
      case 'highlight': {
        page.drawRectangle({
          x: a.x,
          y: ph - a.y - a.h,
          width: a.w,
          height: a.h,
          color,
          opacity: a.opacity ?? 0.35
        })
        break
      }
      case 'rect': {
        page.drawRectangle({
          x: a.x,
          y: ph - a.y - a.h,
          width: a.w,
          height: a.h,
          borderColor: color,
          borderWidth: a.strokeWidth,
          borderOpacity: a.opacity ?? 1,
          ...(a.fill ? { color: hexToRgb(a.fill), opacity: a.opacity ?? 1 } : {})
        })
        break
      }
      case 'ellipse': {
        page.drawEllipse({
          x: a.x + a.w / 2,
          y: ph - a.y - a.h / 2,
          xScale: a.w / 2,
          yScale: a.h / 2,
          borderColor: color,
          borderWidth: a.strokeWidth,
          borderOpacity: a.opacity ?? 1,
          ...(a.fill ? { color: hexToRgb(a.fill), opacity: a.opacity ?? 1 } : {})
        })
        break
      }
      case 'measure-area': {
        page.drawRectangle({
          x: a.x,
          y: ph - a.y - a.h,
          width: a.w,
          height: a.h,
          borderColor: color,
          borderWidth: a.strokeWidth,
          borderOpacity: a.opacity ?? 1,
          borderDashArray: [4, 3]
        })
        const areaMm = Math.round((a.w / 72) * 25.4 * ((a.h / 72) * 25.4))
        const periMm = Math.round(2 * (((a.w + a.h) / 72) * 25.4))
        const label = `${areaMm} mm2 - ${periMm} mm`
        if (helv) helv.draw(page, label, { x: a.x + a.w / 2 - helv.width(label, 9) / 2, y: ph - a.y - a.h / 2, size: 9, color })
        break
      }
      case 'line': {
        const op = a.opacity ?? 1
        // Linie + Pfeilspitze als ein Pfad (Bildschirm-Koordinaten, y nach unten).
        let d = `M ${a.x1} ${a.y1} L ${a.x2} ${a.y2}`
        if (a.arrow) {
          const ang = Math.atan2(a.y2 - a.y1, a.x2 - a.x1)
          const len = 10 + a.strokeWidth * 2
          const h1 = ang - Math.PI / 6
          const h2 = ang + Math.PI / 6
          d += ` M ${a.x2 - len * Math.cos(h1)} ${a.y2 - len * Math.sin(h1)} L ${a.x2} ${a.y2} L ${a.x2 - len * Math.cos(h2)} ${a.y2 - len * Math.sin(h2)}`
        }
        strokePath(page, ph, d, color, a.strokeWidth, op)
        if (a.measure && helv) {
          const label = `${Math.round((Math.hypot(a.x2 - a.x1, a.y2 - a.y1) / 72) * 25.4)} mm`
          const size = 9
          const tw = helv.width(label, size)
          helv.draw(page, label, { x: (a.x1 + a.x2) / 2 - tw / 2, y: ph - (a.y1 + a.y2) / 2 + 4, size, color })
        }
        break
      }
      case 'note': {
        const size = 24
        page.drawRectangle({
          x: a.x,
          y: ph - a.y - size,
          width: size,
          height: size,
          color: hexToRgb('#f59e0b'),
          borderColor: rgb(0.6, 0.4, 0),
          borderWidth: 1
        })
        helvBold?.draw(page, '!', { x: a.x + 9, y: ph - a.y - size + 6, size: 14, color: rgb(0.106, 0.122, 0.141) })
        if (a.text.trim() && noteFont) {
          // Notiztext neben dem Symbol, auf 200 pt Breite umbrochen.
          const lines = wrapText(noteFont.clean(a.text.slice(0, 120)), 200, (s) => noteFont.width(s, 9))
          lines.forEach((line, i) => {
            if (line) noteFont.draw(page, line, { x: a.x + size + 4, y: ph - a.y - 14 - i * 11, size: 9, color: rgb(0.2, 0.2, 0.2) })
          })
        }
        break
      }
      case 'draw':
      case 'signature': {
        if (a.points.length < 2) break
        const d = a.points.map((p, i) => `${i ? 'L' : 'M'} ${p.x} ${p.y}`).join(' ')
        strokePath(page, ph, d, color, a.strokeWidth, a.opacity ?? 1)
        break
      }
      case 'stamp': {
        page.drawRectangle({
          x: a.x,
          y: ph - a.y - a.h,
          width: a.w,
          height: a.h,
          borderColor: color,
          borderWidth: 2,
          borderOpacity: a.opacity ?? 1,
          color,
          opacity: 0.08 * (a.opacity ?? 1)
        })
        const size = Math.min(a.h * 0.5, 20)
        const sf = stampFont
        if (!sf) break
        const label = sf.clean(a.label)
        const textWidth = sf.width(label, size)
        sf.draw(page, label, { x: a.x + (a.w - textWidth) / 2, y: ph - a.y - a.h / 2 - size / 2, size, color, opacity: a.opacity ?? 1 })
        break
      }
      case 'image': {
        if (image) page.drawImage(image, { x: a.x, y: ph - a.y - a.h, width: a.w, height: a.h, opacity: a.opacity ?? 1 })
        break
      }
    }
    endUpright(page, g)
  }

  return pdf.save()
}
