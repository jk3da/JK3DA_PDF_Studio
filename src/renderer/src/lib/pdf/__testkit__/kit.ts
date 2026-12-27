// Hilfen NUR für Tests (laufen in Node): Beispieldokumente bauen und Ergebnisse untersuchen.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PDFDict, PDFDocument, PDFName, PDFRawStream, PDFString, StandardFonts, decodePDFRawStream } from 'pdf-lib'
import type { FontLoader } from '../fonts'

const FONT_DIR = join(process.env['WINDIR'] ?? 'C:\\Windows', 'Fonts')

/** Liest Schriften direkt aus dem Windows-Schriftordner. */
export const fsFonts: FontLoader = async (file) => {
  const p = join(FONT_DIR, file)
  return existsSync(p) ? new Uint8Array(readFileSync(p)) : null
}

export const hasSystemFont = (file: string): boolean => existsSync(join(FONT_DIR, file))

/** Hex-Schreibweise eines Textes, wie pdf-lib ihn mit Standardschrift in den Seiteninhalt schreibt. */
const hex = (s: string): string => Buffer.from(s, 'latin1').toString('hex').toUpperCase()
/** Hex-Schreibweise als UTF-16 — so stehen Titel, Autor und Lesezeichen in der Datei. */
const hex16 = (s: string): string => [...s].map((c) => c.charCodeAt(0).toString(16).padStart(4, '0')).join('').toUpperCase()

export interface Scan {
  /** Seiten im Seitenbaum (das, was man sieht). */
  pages: number
  /** Seitenobjekte in der Datei (mehr als `pages` = versteckte Seiten). */
  pageObjects: number
  fields: string[]
  hasOutline: boolean
  outlineTitles: string[]
  hasXmp: boolean
  title: string | null
  author: string | null
  /** Anzahl Objekte in der Datei (für "bläht nicht auf"). */
  objects: number
  /** Eingebettete Schriftdateien. */
  embeddedFonts: number
  /** Kommt der Text irgendwo in der Datei vor (Seiteninhalt oder Rohdaten)? */
  contains: (text: string) => boolean
}

export async function scan(bytes: Uint8Array): Promise<Scan> {
  const d = await PDFDocument.load(bytes, { updateMetadata: false })
  let pageObjects = 0
  let objects = 0
  let embeddedFonts = 0
  const texts: string[] = [Buffer.from(bytes).toString('latin1')]
  for (const [, obj] of d.context.enumerateIndirectObjects()) {
    objects++
    if (obj instanceof PDFDict) {
      if (obj.get(PDFName.of('Type')) === PDFName.of('Page')) pageObjects++
      if (['FontFile', 'FontFile2', 'FontFile3'].some((k) => obj.has(PDFName.of(k)))) embeddedFonts++
      // Verzeichnisse liegen in der Datei meist komprimiert — hier im Klartext mit durchsuchen.
      texts.push(obj.toString())
    }
    if (obj instanceof PDFRawStream) {
      try {
        texts.push(Buffer.from(decodePDFRawStream(obj).decode()).toString('latin1'))
      } catch {
        texts.push(Buffer.from(obj.contents).toString('latin1'))
      }
    }
  }
  const titles: string[] = []
  const outlines = d.catalog.lookup(PDFName.of('Outlines'))
  const walk = (node: unknown, depth = 0): void => {
    if (!(node instanceof PDFDict) || depth > 50) return
    let cur = node.lookup(PDFName.of('First'))
    for (let i = 0; cur instanceof PDFDict && i < 1000; i++) {
      const t = cur.lookup(PDFName.of('Title'))
      if (t instanceof PDFString) titles.push(t.decodeText())
      walk(cur, depth + 1)
      cur = cur.lookup(PDFName.of('Next'))
    }
  }
  walk(outlines)
  const hasForm = d.catalog.has(PDFName.of('AcroForm'))
  return {
    pages: d.getPageCount(),
    pageObjects,
    objects,
    embeddedFonts,
    fields: hasForm ? d.getForm().getFields().map((f) => f.getName()) : [],
    hasOutline: outlines instanceof PDFDict,
    outlineTitles: titles,
    hasXmp: d.catalog.has(PDFName.of('Metadata')),
    title: d.getTitle() ?? null,
    author: d.getAuthor() ?? null,
    contains: (text) => texts.some((t) => t.includes(text) || t.includes(hex(text)) || t.toUpperCase().includes(hex16(text)))
  }
}

/**
 * Dreiseitiges Dokument mit allem, was Seitenoperationen kaputt machen können:
 * Formular mit verschachtelten Feldnamen (ein Feld je Seite), Gliederung mit einem
 * Eintrag je Seite, ein Link von Seite 1 auf Seite 3, Titel/Autor und XMP.
 * Jede Seite trägt einen eindeutigen Text ("INHALT-1" …).
 */
export async function richDoc(): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const pages = [0, 1, 2].map((i) => {
    const p = doc.addPage([595, 842])
    p.drawText(`INHALT-${i + 1}`, { x: 60, y: 780, size: 18, font })
    return p
  })
  const form = doc.getForm()
  pages.forEach((p, i) => {
    const f = form.createTextField(`antrag.feld${i + 1}`)
    f.addToPage(p, { x: 60, y: 700, width: 200, height: 22 })
    f.setText(`WERT-${i + 1}`)
  })
  const ctx = doc.context
  // Gliederung
  const outlineRef = ctx.nextRef()
  const items = pages.map(() => ctx.nextRef())
  pages.forEach((p, i) => {
    ctx.assign(
      items[i],
      ctx.obj({
        Title: PDFString.of(`Kapitel ${i + 1}`),
        Parent: outlineRef,
        ...(i > 0 ? { Prev: items[i - 1] } : {}),
        ...(i < pages.length - 1 ? { Next: items[i + 1] } : {}),
        Dest: [p.ref, PDFName.of('Fit')]
      })
    )
  })
  ctx.assign(outlineRef, ctx.obj({ Type: 'Outlines', First: items[0], Last: items[2], Count: 3 }))
  doc.catalog.set(PDFName.of('Outlines'), outlineRef)
  // Link Seite 1 → Seite 3
  const link = ctx.register(
    ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [60, 600, 200, 620], Border: [0, 0, 0], P: pages[0].ref, Dest: [pages[2].ref, PDFName.of('Fit')] })
  )
  pages[0].node.addAnnot(link)
  // XMP
  const xmp =
    '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator><rdf:Seq><rdf:li>XMP-AUTOR</rdf:li></rdf:Seq></dc:creator></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>'
  doc.catalog.set(PDFName.of('Metadata'), ctx.register(ctx.stream(xmp, { Type: 'Metadata', Subtype: 'XML' })))
  doc.setTitle('Titel')
  doc.setAuthor('INFO-AUTOR')
  return doc.save()
}

/** Wo ein Text nach dem Speichern in der ANZEIGE landet (Ansichts-Koordinaten, Grundlinie links). */
export async function shownAt(bytes: Uint8Array, pageNo: number, needle: string): Promise<{ x: number; y: number } | null> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const doc = await pdfjs.getDocument({ data: bytes.slice(0), useSystemFonts: true, verbosity: 0 }).promise
  try {
    const page = await doc.getPage(pageNo)
    const vp = page.getViewport({ scale: 1 })
    const tc = await page.getTextContent()
    for (const it of tc.items as { str?: string; transform?: number[] }[]) {
      if (it.str && it.transform && it.str.includes(needle)) {
        const t = pdfjs.Util.transform(vp.transform, it.transform)
        return { x: Math.round(t[4] * 10) / 10, y: Math.round(t[5] * 10) / 10 }
      }
    }
    return null
  } finally {
    await doc.destroy()
  }
}

/** Gesamter Text einer Seite, wie ein Anzeigeprogramm ihn ausliest. */
export async function pageText(bytes: Uint8Array, pageNo: number): Promise<string> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const doc = await pdfjs.getDocument({ data: bytes.slice(0), useSystemFonts: true, verbosity: 0 }).promise
  try {
    const tc = await (await doc.getPage(pageNo)).getTextContent()
    return (tc.items as { str?: string }[]).map((i) => i.str ?? '').join('')
  } finally {
    await doc.destroy()
  }
}
