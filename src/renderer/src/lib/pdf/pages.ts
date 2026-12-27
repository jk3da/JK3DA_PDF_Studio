import { PDFDict, PDFDocument, PDFName, PDFObjectCopier, degrees } from 'pdf-lib'
import { Surgery, adoptFields, arrangePages, collectGarbage, fixCopiedPages, loadPdf, prepareSourceForCopy } from './doc'
import { pageGeometry } from './geometry'

/**
 * Seitenoperationen. Alle arbeiten AM Dokument (statt die Seiten in ein neues zu
 * kopieren): Formular, Gliederung und Metadaten bleiben erhalten, und von
 * gelöschten Seiten bleibt nichts in der Datei zurück.
 */

/**
 * Ordnet die Seiten nach einer Liste von Quell-Seitenindizes (0-basiert).
 * Deckt Reorder, Löschen (Indizes weglassen), Duplizieren (Index wiederholen)
 * und Extrahieren (Teilmenge) in einem ab.
 */
export async function buildFromOrder(bytes: Uint8Array, order: number[]): Promise<Uint8Array> {
  const doc = await loadPdf(bytes)
  arrangePages(new Surgery(doc), order)
  return doc.save()
}

/**
 * Wie buildFromOrder, aber die Reihenfolge wird aus der tatsächlichen Seitenzahl
 * bestimmt (das Dokument wird nur einmal gelesen). `plan` darf null liefern: nichts tun.
 */
export async function arrangeBy(bytes: Uint8Array, plan: (pageCount: number) => number[] | null): Promise<Uint8Array | null> {
  const doc = await loadPdf(bytes)
  const order = plan(doc.getPageCount())
  if (order === null) return null
  arrangePages(new Surgery(doc), order)
  return doc.save()
}

const must = (out: Uint8Array | null): Uint8Array => {
  if (!out) throw new Error('Mindestens eine Seite muss übrig bleiben.')
  return out
}

const range = (n: number): number[] => Array.from({ length: n }, (_, i) => i)

/** Reihenfolge nach dem Löschen von Seiten; null, wenn keine übrig bliebe. */
export function deleteOrder(n: number, indices: number[]): number[] | null {
  const drop = new Set(indices)
  const order = range(n).filter((i) => !drop.has(i))
  return order.length > 0 ? order : null
}

/** Löscht die angegebenen Seiten (0-basiert). */
export async function deletePages(bytes: Uint8Array, indices: number[]): Promise<Uint8Array> {
  return must(await arrangeBy(bytes, (n) => deleteOrder(n, indices)))
}

/** Reihenfolge nach dem Verschieben einer Seite von from nach to (0-basiert). */
export function moveOrder(n: number, from: number, to: number): number[] {
  const order = range(n)
  if (from < 0 || from >= n) return order
  const [moved] = order.splice(from, 1)
  order.splice(Math.min(Math.max(to, 0), n - 1), 0, moved)
  return order
}

/** Verschiebt eine Seite von from nach to (0-basiert). */
export async function movePage(bytes: Uint8Array, from: number, to: number): Promise<Uint8Array> {
  return must(await arrangeBy(bytes, (n) => moveOrder(n, from, to)))
}

/** Setzt eine komplett neue Reihenfolge (Permutation der Indizes). */
export async function reorderPages(bytes: Uint8Array, order: number[]): Promise<Uint8Array> {
  return buildFromOrder(bytes, order)
}

/** Reihenfolge nach dem Duplizieren einer Seite (die Kopie folgt direkt dahinter). */
export function duplicateOrder(n: number, index: number): number[] {
  const order: number[] = []
  for (let i = 0; i < n; i++) {
    order.push(i)
    if (i === index) order.push(i)
  }
  return order
}

/** Dupliziert eine Seite (die Kopie folgt direkt dahinter). */
export async function duplicatePage(bytes: Uint8Array, index: number): Promise<Uint8Array> {
  return must(await arrangeBy(bytes, (n) => duplicateOrder(n, index)))
}

/** Extrahiert die angegebenen Seiten in ein neues PDF. */
export async function extractPages(bytes: Uint8Array, indices: number[]): Promise<Uint8Array> {
  if (indices.length === 0) throw new Error('Keine Seiten ausgewählt.')
  return buildFromOrder(bytes, indices)
}

/** Dreht Seiten in-place um delta Grad (90er-Schritte), 0..360 normalisiert. */
export async function rotatePages(
  bytes: Uint8Array,
  indices: number[] | 'all',
  delta: number
): Promise<Uint8Array> {
  const doc = await loadPdf(bytes)
  const pages = doc.getPages()
  for (const i of indices === 'all' ? range(pages.length) : indices) {
    const p = pages[i]
    if (!p) continue
    const next = (((p.getRotation().angle + delta) % 360) + 360) % 360
    p.setRotation(degrees(next))
  }
  return doc.save()
}

/** Fügt an Position atIndex eine leere Seite ein (Größe = sichtbare Größe der Referenzseite oder A4). */
export async function insertBlankPage(
  bytes: Uint8Array,
  atIndex: number,
  size?: { width: number; height: number }
): Promise<Uint8Array> {
  const doc = await loadPdf(bytes)
  const count = doc.getPageCount()
  const ref = count > 0 ? doc.getPage(Math.min(Math.max(atIndex - 1, 0), count - 1)) : null
  const g = ref ? pageGeometry(ref) : null
  const dim = size ?? (g ? { width: g.width, height: g.height } : { width: 595.28, height: 841.89 })
  const clamped = Math.min(Math.max(atIndex, 0), count)
  const page = doc.insertPage(clamped, [dim.width, dim.height])
  // Nicht von der Drehung eines übergeordneten Knotens erben.
  page.setRotation(degrees(0))
  page.setCropBox(0, 0, dim.width, dim.height)
  return doc.save()
}

/** Hängt die Seiten von `other` hinten an `doc` an (Formularfelder und interne Links bleiben benutzbar). */
async function appendInto(doc: PDFDocument, other: Uint8Array): Promise<void> {
  const src = await loadPdf(other)
  prepareSourceForCopy(src)
  const indices = src.getPageIndices()
  const copied = await doc.copyPages(src, indices)
  copied.forEach((p) => doc.addPage(p))
  const s = new Surgery(doc)
  const refs = copied.map((p) => p.ref)
  fixCopiedPages(s, refs, indices)
  const srcForm = src.catalog.lookup(PDFName.of('AcroForm'))
  const copier = PDFObjectCopier.for(src.context, doc.context)
  adoptFields(s, refs, srcForm instanceof PDFDict ? srcForm : undefined, (o) => copier.copy(o))
}

/** Hängt ein weiteres PDF hinten an. Das erste Dokument bleibt vollständig erhalten. */
export async function appendPdf(bytes: Uint8Array, other: Uint8Array): Promise<Uint8Array> {
  return mergePdfs([bytes, other])
}

/** Führt mehrere PDFs in der angegebenen Reihenfolge zusammen; das erste ist die Basis. */
export async function mergePdfs(list: Uint8Array[]): Promise<Uint8Array> {
  if (list.length === 0) throw new Error('Keine Dokumente zum Zusammenführen.')
  const doc = await loadPdf(list[0])
  for (const b of list.slice(1)) await appendInto(doc, b)
  collectGarbage(new Surgery(doc))
  return doc.save()
}

/** Teilt das PDF in einzelne Ein-Seiten-PDFs. */
export async function splitToSinglePages(
  bytes: Uint8Array
): Promise<Array<{ index: number; bytes: Uint8Array }>> {
  const doc = await loadPdf(bytes)
  const n = doc.getPageCount()
  const out: Array<{ index: number; bytes: Uint8Array }> = []
  for (let i = 0; i < n; i++) {
    // Dasselbe geladene Dokument je Seite kurz umbauen, speichern, zurücksetzen.
    const s = new Surgery(doc)
    try {
      arrangePages(s, [i])
      out.push({ index: i, bytes: await doc.save() })
    } finally {
      s.rollback()
    }
  }
  return out
}
