import { changeDocument } from './applyOp'
import { flattenAnnotations } from './flatten'
import { loadPdf } from './doc'
import { pageGeometry, viewRectToUser } from './geometry'
import { moveAnnotation, type Annotation, type BoxAnnotation } from '../annotations/types'

/**
 * Setzt die Zuschneide-Rahmen als CropBox der jeweiligen Seite. Der Rahmen kommt
 * in Ansichts-Koordinaten (wie am Bildschirm) und wird in den Nutzerraum der Seite
 * umgerechnet — das stimmt auch bei gedrehten und bereits beschnittenen Seiten.
 * `offsets` nennt je Seite, um wie viel sich der sichtbare Ursprung verschoben hat.
 */
export async function cropPages(
  bytes: Uint8Array,
  crops: BoxAnnotation[]
): Promise<{ bytes: Uint8Array; offsets: Map<number, { x: number; y: number }> }> {
  const offsets = new Map<number, { x: number; y: number }>()
  // Je Seite gilt der zuletzt gesetzte Rahmen.
  const last = new Map<number, BoxAnnotation>()
  for (const c of crops) last.set(c.page, c)
  if (last.size === 0) return { bytes, offsets }

  const doc = await loadPdf(bytes)
  const pages = doc.getPages()
  for (const [pageNo, c] of last) {
    const page = pages[pageNo - 1]
    if (!page) continue
    const g = pageGeometry(page)
    const x = Math.max(0, Math.min(c.x, g.width - 1))
    const y = Math.max(0, Math.min(c.y, g.height - 1))
    const w = Math.max(1, Math.min(c.w, g.width - x))
    const h = Math.max(1, Math.min(c.h, g.height - y))
    const r = viewRectToUser(g, { x, y, w, h })
    page.setCropBox(r.x, r.y, r.width, r.height)
    offsets.set(pageNo, { x, y })
  }
  return { bytes: await doc.save(), offsets }
}

/** Brennt die übrigen Annotationen ein und schneidet zu (für Exporte). */
export async function applyCrop(bytes: Uint8Array, annotations: Annotation[]): Promise<Uint8Array> {
  const crops = annotations.filter((a): a is BoxAnnotation => a.type === 'crop')
  const flat = await flattenAnnotations(bytes, annotations.filter((a) => a.type !== 'crop'))
  return (await cropPages(flat, crops)).bytes
}

/**
 * Controller: schneidet zu und lädt das Ergebnis. Die übrigen Annotationen
 * bleiben editierbar und wandern mit dem neuen Seitenursprung mit.
 */
export function applyCropToDoc(): Promise<boolean> {
  return changeDocument('Zuschneiden', async ({ bytes, annotations }) => {
    const crops = annotations.filter((a): a is BoxAnnotation => a.type === 'crop')
    if (crops.length === 0) return 'Kein Zuschneide-Rahmen gesetzt.'
    const { bytes: out, offsets } = await cropPages(bytes, crops)
    const next = annotations
      .filter((a) => a.type !== 'crop')
      .map((a) => {
        const o = offsets.get(a.page)
        return o && (o.x !== 0 || o.y !== 0) ? moveAnnotation(a, -o.x, -o.y) : a
      })
    return { bytes: out, annotations: next, status: 'Zugeschnitten ✓ — der Rest ist nur ausgeblendet, nicht aus der Datei entfernt.' }
  })
}
