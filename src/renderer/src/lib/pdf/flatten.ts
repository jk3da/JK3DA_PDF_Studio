import { LineCapStyle, LineJoinStyle, PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage, type RGB } from 'pdf-lib'
import { TEXT_LINE_HEIGHT, TEXT_PAD, type Annotation, type FontFamily, type TextAnnotation } from '../annotations/types'
import { sanitizeForFont, wrapText } from '../annotations/textLayout'
import { dataUrlToBytes } from '../bytes'

const FONT_FILES: Record<FontFamily, [StandardFonts, StandardFonts, StandardFonts, StandardFonts]> = {
  // normal, fett, kursiv, fett+kursiv
  sans: [StandardFonts.Helvetica, StandardFonts.HelveticaBold, StandardFonts.HelveticaOblique, StandardFonts.HelveticaBoldOblique],
  serif: [StandardFonts.TimesRoman, StandardFonts.TimesRomanBold, StandardFonts.TimesRomanItalic, StandardFonts.TimesRomanBoldItalic],
  mono: [StandardFonts.Courier, StandardFonts.CourierBold, StandardFonts.CourierOblique, StandardFonts.CourierBoldOblique]
}

/** Abstand Zeilenoberkante → Grundlinie (in em) bei line-height 1.2 — entspricht CSS mit Arial/Times/Courier New. */
const BASELINE: Record<FontFamily, number> = { sans: 0.9465, serif: 0.9375, mono: 0.8665 }

/** Textrahmen zeichnen: Hintergrund, Rahmenlinie, umgebrochene und ausgerichtete Zeilen. */
function drawTextBox(page: PDFPage, a: TextAnnotation, font: PDFFont, color: RGB): void {
  const ph = page.getHeight()
  const size = a.fontSize
  const family = a.font ?? 'sans'
  const box = a.w !== undefined
  const pad = box ? TEXT_PAD : 0
  const text = sanitizeForFont(a.text, new Set(font.getCharacterSet()))
  const measure = (s: string): number => font.widthOfTextAtSize(s, size)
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
    page.drawText(line, {
      x: a.x + pad + dx,
      y: ph - (a.y + pad + i * lh + BASELINE[family] * size),
      size,
      font,
      color,
      opacity
    })
  })
}

/** Polylinie als EIN Pfad (sonst addiert sich die Deckkraft an den Gelenken zu dunklen Punkten). */
function strokePath(page: PDFPage, d: string, color: RGB, width: number, opacity: number): void {
  page.drawSvgPath(d, {
    x: 0,
    y: page.getHeight(),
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

/**
 * Backt alle Annotationen dauerhaft in eine Kopie des PDFs.
 * Eingabe-Bytes bleiben unangetastet; gibt neue Bytes zurück.
 */
export async function flattenAnnotations(
  bytes: Uint8Array,
  annotations: Annotation[]
): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(bytes)
  const fontCache = new Map<StandardFonts, PDFFont>()
  const font = async (f: StandardFonts): Promise<PDFFont> => {
    let e = fontCache.get(f)
    if (!e) {
      e = await pdf.embedFont(f)
      fontCache.set(f, e)
    }
    return e
  }
  const helv = await font(StandardFonts.Helvetica)
  const helvBold = await font(StandardFonts.HelveticaBold)
  const safe = (s: string, f: PDFFont): string => sanitizeForFont(s, new Set(f.getCharacterSet()))
  const pages = pdf.getPages()

  for (const a of annotations) {
    const page = pages[a.page - 1]
    if (!page) continue
    const ph = page.getHeight()
    const color = hexToRgb('color' in a ? a.color : '#000000')

    switch (a.type) {
      case 'text': {
        if (!a.text.trim()) break
        const files = FONT_FILES[a.font ?? 'sans']
        const f = await font(files[(a.bold ? 1 : 0) + (a.italic ? 2 : 0)])
        drawTextBox(page, a, f, color)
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
        const tw = helv.widthOfTextAtSize(label, 9)
        page.drawText(label, { x: a.x + a.w / 2 - tw / 2, y: ph - a.y - a.h / 2, size: 9, font: helv, color })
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
        strokePath(page, d, color, a.strokeWidth, op)
        if (a.measure) {
          const label = `${Math.round((Math.hypot(a.x2 - a.x1, a.y2 - a.y1) / 72) * 25.4)} mm`
          const size = 9
          const tw = helv.widthOfTextAtSize(label, size)
          page.drawText(label, { x: (a.x1 + a.x2) / 2 - tw / 2, y: ph - (a.y1 + a.y2) / 2 + 4, size, font: helv, color })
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
        page.drawText('!', {
          x: a.x + 9,
          y: ph - a.y - size + 6,
          size: 14,
          font: helvBold,
          color: rgb(0.106, 0.122, 0.141)
        })
        if (a.text.trim()) {
          page.drawText(safe(a.text.slice(0, 120), helv), {
            x: a.x + size + 4,
            y: ph - a.y - 14,
            size: 9,
            font: helv,
            color: rgb(0.2, 0.2, 0.2),
            maxWidth: 200,
            lineHeight: 11
          })
        }
        break
      }
      case 'draw':
      case 'signature': {
        if (a.points.length < 2) break
        const d = a.points.map((p, i) => `${i ? 'L' : 'M'} ${p.x} ${p.y}`).join(' ')
        strokePath(page, d, color, a.strokeWidth, a.opacity ?? 1)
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
        const label = safe(a.label, helvBold)
        const textWidth = helvBold.widthOfTextAtSize(label, size)
        page.drawText(label, {
          x: a.x + (a.w - textWidth) / 2,
          y: ph - a.y - a.h / 2 - size / 2,
          size,
          font: helvBold,
          color,
          opacity: a.opacity ?? 1
        })
        break
      }
      case 'image': {
        const bin = dataUrlToBytes(a.dataUrl)
        const isPng = a.dataUrl.startsWith('data:image/png')
        const img = isPng ? await pdf.embedPng(bin) : await pdf.embedJpg(bin)
        page.drawImage(img, { x: a.x, y: ph - a.y - a.h, width: a.w, height: a.h, opacity: a.opacity ?? 1 })
        break
      }
    }
  }

  return pdf.save()
}
