import { rgb, type PDFDocument, type PDFPage } from 'pdf-lib'
import { loadPdf } from './doc'
import { FontBook, type FontLoader } from './fonts'
import { beginUpright, endUpright, pageGeometry, type PageGeometry } from './geometry'

/**
 * Stempelt Text auf alle Seiten. Gezeichnet wird im aufrechten Raum der
 * angezeigten Seite — gedrehte oder beschnittene Seiten sehen aus wie erwartet.
 */
function onEachPage(doc: PDFDocument, draw: (page: PDFPage, g: PageGeometry, index: number, total: number) => void): void {
  const pages = doc.getPages()
  pages.forEach((page, i) => {
    const g = pageGeometry(page)
    beginUpright(page, g)
    draw(page, g, i, pages.length)
    endUpright(page, g)
  })
}

/** Diagonales Wasserzeichen auf alle Seiten. */
export async function addWatermark(
  bytes: Uint8Array,
  opts: { text: string; opacity: number; fontSize: number },
  fonts?: FontLoader
): Promise<Uint8Array> {
  const doc = await loadPdf(bytes)
  const font = await new FontBook(doc, fonts).forText(opts.text, 'sans', true)
  const text = font.clean(opts.text)
  const c = Math.cos(Math.PI / 4)
  const s = Math.sin(Math.PI / 4)
  const tw = font.width(text, opts.fontSize)
  onEachPage(doc, (page, g) => {
    font.draw(page, text, {
      x: g.width / 2 - (tw / 2) * c,
      y: g.height / 2 - (tw / 2) * s,
      size: opts.fontSize,
      color: rgb(0.5, 0.5, 0.5),
      opacity: opts.opacity,
      rotate: 45
    })
  })
  return doc.save()
}

/** Kopf-/Fußzeile (mittig) auf alle Seiten. */
export async function addHeaderFooter(
  bytes: Uint8Array,
  opts: { header: string; footer: string },
  fonts?: FontLoader
): Promise<Uint8Array> {
  const doc = await loadPdf(bytes)
  const font = await new FontBook(doc, fonts).forText(opts.header + opts.footer, 'sans')
  const size = 9
  const color = rgb(0.3, 0.3, 0.3)
  const header = font.clean(opts.header).trim()
  const footer = font.clean(opts.footer).trim()
  onEachPage(doc, (page, g) => {
    if (header) font.draw(page, header, { x: g.width / 2 - font.width(header, size) / 2, y: g.height - 26, size, color })
    if (footer) font.draw(page, footer, { x: g.width / 2 - font.width(footer, size) / 2, y: 14, size, color })
  })
  return doc.save()
}

/** Seitenzahlen "n / N" mittig unten. */
export async function addPageNumbers(bytes: Uint8Array): Promise<Uint8Array> {
  const doc = await loadPdf(bytes)
  const font = await new FontBook(doc).forText('', 'sans')
  const size = 10
  onEachPage(doc, (page, g, i, n) => {
    const label = `${i + 1} / ${n}`
    font.draw(page, label, { x: g.width / 2 - font.width(label, size) / 2, y: 22, size, color: rgb(0.3, 0.3, 0.3) })
  })
  return doc.save()
}
