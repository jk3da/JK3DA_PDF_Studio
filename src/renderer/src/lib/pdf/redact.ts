import type { Annotation, BoxAnnotation } from '../annotations/types'
import { flattenAnnotations } from './flatten'
import { dataUrlToBytes } from '../bytes'
import { Surgery, collectGarbage, loadPdf, resetPage, stripHiddenText } from './doc'

/** Auflösung der gerasterten Seiten in dpi. Höher = schärfer, aber größer. */
const RASTER_DPI = 200
/** Obergrenze je Seite (Pixel), damit sehr große Formate den Speicher nicht sprengen. */
const MAX_PIXELS = 24_000_000

export interface RasterPage {
  jpg: Uint8Array
  /** Größe der angezeigten Seite in Punkten. */
  width: number
  height: number
}

/**
 * Rastert eine Seite (0-basiert) samt schwarzer Balken. Muss das fertige Bild
 * liefern — oder werfen; eine nicht gerasterte Seite darf nie unbemerkt
 * ungeschwärzt im Ergebnis landen.
 */
export type Rasterizer = (pageIndex: number, marks: BoxAnnotation[]) => Promise<RasterPage>

/** Standard: pdf.js rendert in ein Canvas (nur im Renderer verfügbar). */
async function domRasterizer(bytes: Uint8Array): Promise<{ raster: Rasterizer; close: () => Promise<void> }> {
  const { pdfjs } = await import('./pdfjs')
  const doc = await pdfjs.getDocument({ data: bytes.slice(0), isEvalSupported: false }).promise
  return {
    close: () => doc.destroy(),
    raster: async (pageIndex, marks) => {
      const page = await doc.getPage(pageIndex + 1)
      const vp1 = page.getViewport({ scale: 1 })
      const scale = Math.min(RASTER_DPI / 72, Math.sqrt(MAX_PIXELS / (vp1.width * vp1.height)))
      const vp = page.getViewport({ scale })
      const canvas = document.createElement('canvas')
      canvas.width = Math.ceil(vp.width)
      canvas.height = Math.ceil(vp.height)
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error(`Seite ${pageIndex + 1} konnte nicht gerastert werden.`)
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      // ENABLE: Formularfelder samt Werten mitzeichnen (Default ENABLE_FORMS lässt sie weg).
      await page.render({ canvasContext: ctx, viewport: vp, annotationMode: pdfjs.AnnotationMode.ENABLE }).promise
      ctx.fillStyle = '#000000'
      for (const m of marks) ctx.fillRect(m.x * scale, m.y * scale, m.w * scale, m.h * scale)
      return { jpg: dataUrlToBytes(canvas.toDataURL('image/jpeg', 0.9)), width: vp1.width, height: vp1.height }
    }
  }
}

/**
 * ECHTE Schwärzung: Markierte Seiten werden gerastert, die Boxen dauerhaft schwarz
 * übermalt und der Seiteninhalt durch dieses Bild ersetzt — Text, Vektoren,
 * Anmerkungen und Formularfelder der Seite sind danach nicht mehr im Dokument.
 * Nicht markierte Seiten, Gliederung und Formular der übrigen Seiten bleiben
 * unverändert. Andere Annotationen werden vorher eingebacken.
 *
 * Zusätzlich entfernt: Strukturdaten (Tagging), XFA-Formulardaten und programmeigene
 * Zusatzdaten des Dokuments — sie können Text der geschwärzten Seiten enthalten.
 */
export async function applyRedaction(
  bytes: Uint8Array,
  annotations: Annotation[],
  rasterizer?: Rasterizer
): Promise<Uint8Array> {
  const redactions = annotations.filter((a): a is BoxAnnotation => a.type === 'redact')
  const others = annotations.filter((a) => a.type !== 'redact')

  // Nichts zu schwärzen: nur die restlichen Annotationen einbacken.
  if (redactions.length === 0) return flattenAnnotations(bytes, annotations)

  const flat = others.length ? await flattenAnnotations(bytes, others) : bytes

  const marksByPage = new Map<number, BoxAnnotation[]>()
  for (const r of redactions) {
    const arr = marksByPage.get(r.page) ?? []
    arr.push(r)
    marksByPage.set(r.page, arr)
  }

  const doc = await loadPdf(flat)
  const dom = rasterizer ? null : await domRasterizer(flat)
  const raster = rasterizer ?? dom!.raster
  try {
    const pages = doc.getPages()
    const s = new Surgery(doc)
    for (const [pageNo, marks] of marksByPage) {
      const page = pages[pageNo - 1]
      if (!page) continue
      // Erst rastern (liest die Originalseite), dann den Inhalt ersetzen.
      const img = await raster(pageNo - 1, marks)
      const jpg = await doc.embedJpg(img.jpg)
      resetPage(s, pageNo - 1, img.width, img.height)
      page.drawImage(jpg, { x: 0, y: 0, width: img.width, height: img.height })
    }
    stripHiddenText(s)
    collectGarbage(s)
    return await doc.save()
  } finally {
    await dom?.close()
  }
}
