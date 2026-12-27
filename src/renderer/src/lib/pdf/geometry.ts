import { concatTransformationMatrix, popGraphicsState, pushGraphicsState, type PDFPage } from 'pdf-lib'

/**
 * Bildschirm ↔ PDF. Anmerkungen liegen in "Ansichts-Koordinaten": Punkte, Ursprung
 * oben links, so wie pdf.js die Seite zeigt — also NACH Drehung (/Rotate) und
 * Beschnitt (CropBox). Das PDF selbst rechnet im ungedrehten Nutzerraum mit
 * Ursprung unten links. Dieses Modul übersetzt zwischen beiden.
 */
export interface PageGeometry {
  rotation: 0 | 90 | 180 | 270
  /** Sichtbarer Ausschnitt im Nutzerraum (CropBox ∩ MediaBox). */
  view: { x0: number; y0: number; x1: number; y1: number }
  /** Breite/Höhe der Seite, wie sie angezeigt wird. */
  width: number
  height: number
  /**
   * Matrix [a b c d e f]: bildet den "aufrechten" Raum (Ursprung unten links der
   * angezeigten Seite, y nach oben) in den Nutzerraum ab.
   */
  matrix: [number, number, number, number, number, number]
  /** true, wenn aufrechter Raum und Nutzerraum identisch sind. */
  identity: boolean
}

interface Box {
  x: number
  y: number
  width: number
  height: number
}

function normalize(b: Box): { x0: number; y0: number; x1: number; y1: number } {
  return {
    x0: Math.min(b.x, b.x + b.width),
    y0: Math.min(b.y, b.y + b.height),
    x1: Math.max(b.x, b.x + b.width),
    y1: Math.max(b.y, b.y + b.height)
  }
}

export function pageGeometry(page: PDFPage): PageGeometry {
  const media = normalize(page.getMediaBox())
  let view = media
  try {
    const crop = normalize(page.getCropBox())
    const x0 = Math.max(crop.x0, media.x0)
    const y0 = Math.max(crop.y0, media.y0)
    const x1 = Math.min(crop.x1, media.x1)
    const y1 = Math.min(crop.y1, media.y1)
    // Wie pdf.js: leerer Schnitt = CropBox ignorieren.
    if (x1 - x0 > 0 && y1 - y0 > 0) view = { x0, y0, x1, y1 }
  } catch {
    /* defekte CropBox: MediaBox verwenden */
  }
  const raw = page.getRotation().angle
  const rotation = ((((Math.round(raw / 90) * 90) % 360) + 360) % 360) as PageGeometry['rotation']
  const w = view.x1 - view.x0
  const h = view.y1 - view.y0
  const swap = rotation === 90 || rotation === 270
  const matrix: PageGeometry['matrix'] =
    rotation === 90
      ? [0, 1, -1, 0, view.x1, view.y0]
      : rotation === 180
        ? [-1, 0, 0, -1, view.x1, view.y1]
        : rotation === 270
          ? [0, -1, 1, 0, view.x0, view.y1]
          : [1, 0, 0, 1, view.x0, view.y0]
  return {
    rotation,
    view,
    width: swap ? h : w,
    height: swap ? w : h,
    matrix,
    identity: rotation === 0 && view.x0 === 0 && view.y0 === 0
  }
}

/**
 * Zeichnet im aufrechten Raum der angezeigten Seite: innerhalb von `draw` gilt
 * Ursprung unten links, Breite/Höhe = g.width/g.height — egal wie die Seite
 * gedreht oder beschnitten ist.
 */
export function beginUpright(page: PDFPage, g: PageGeometry): void {
  if (g.identity) return
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...g.matrix))
}

export function endUpright(page: PDFPage, g: PageGeometry): void {
  if (g.identity) return
  page.pushOperators(popGraphicsState())
}

/** Punkt aus dem aufrechten Raum in den Nutzerraum. */
function toUser(g: PageGeometry, X: number, Y: number): { x: number; y: number } {
  const [a, b, c, d, e, f] = g.matrix
  return { x: a * X + c * Y + e, y: b * X + d * Y + f }
}

/** Ansichts-Rechteck (oben links, Punkte) → Rechteck im Nutzerraum (unten links). */
export function viewRectToUser(g: PageGeometry, r: { x: number; y: number; w: number; h: number }): Box {
  const p = toUser(g, r.x, g.height - r.y)
  const q = toUser(g, r.x + r.w, g.height - r.y - r.h)
  return { x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), width: Math.abs(q.x - p.x), height: Math.abs(q.y - p.y) }
}

/** Rechteck im Nutzerraum → Ansichts-Rechteck (oben links, Punkte). */
export function userRectToView(g: PageGeometry, r: Box): { x: number; y: number; w: number; h: number } {
  const [a, b, c, d, e, f] = g.matrix
  // Die Matrix ist eine Drehung um Vielfache von 90° plus Verschiebung: Umkehrung = Transponierte.
  const inv = (x: number, y: number): { X: number; Y: number } => {
    const dx = x - e
    const dy = y - f
    return { X: a * dx + b * dy, Y: c * dx + d * dy }
  }
  const p = inv(r.x, r.y)
  const q = inv(r.x + r.width, r.y + r.height)
  const X0 = Math.min(p.X, q.X)
  const Y1 = Math.max(p.Y, q.Y)
  return { x: X0, y: g.height - Y1, w: Math.abs(q.X - p.X), h: Math.abs(q.Y - p.Y) }
}
