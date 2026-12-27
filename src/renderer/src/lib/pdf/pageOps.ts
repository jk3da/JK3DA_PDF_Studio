import { usePdfStore } from '../state/store'
import { currentFlatBytes, applyToDocument as apply, arrangeDocument as arrange } from './applyOp'
import * as P from './pages'
import { unlockForUse } from './unlock'

// Alle Seitenangaben sind 0-basiert. Die Reihenfolge wird immer aus der wirklichen
// Seitenzahl des Dokuments bestimmt — nie aus dem, was die Anzeige gerade zeigt.
export const pageOps = {
  rotate: (index: number, delta: number): Promise<boolean> =>
    apply(delta < 0 ? 'Links drehen' : 'Rechts drehen', (b) => P.rotatePages(b, [index], delta), { kind: 'rotate', pages: [index], delta }),

  rotateAll: (delta: number): Promise<boolean> =>
    apply('Alle drehen', (b) => P.rotatePages(b, 'all', delta), { kind: 'rotate', pages: 'all', delta }),

  remove: (index: number): Promise<boolean> =>
    arrange('Seite löschen', (n) => {
      if (index < 0 || index >= n) return 'Diese Seite gibt es nicht mehr.'
      return P.deleteOrder(n, [index]) ?? 'Die letzte Seite kann nicht gelöscht werden.'
    }),

  duplicate: (index: number): Promise<boolean> =>
    arrange('Duplizieren', (n) => (index < 0 || index >= n ? 'Diese Seite gibt es nicht mehr.' : P.duplicateOrder(n, index))),

  insertBlankAfter: (index: number): Promise<boolean> =>
    apply('Leerseite einfügen', (b) => P.insertBlankPage(b, index + 1), { kind: 'insert', at: index + 1 }),

  move: (from: number, to: number): Promise<boolean> => {
    if (from === to) return Promise.resolve(false)
    return arrange('Verschieben', (n) => (from < 0 || from >= n || to < 0 || to >= n ? 'Diese Seite gibt es nicht mehr.' : P.moveOrder(n, from, to)))
  },

  /** `order` muss jede Seite genau einmal nennen. */
  reorder: (order: number[]): Promise<boolean> =>
    arrange('Neu anordnen', (n) =>
      order.length === n && new Set(order).size === n && order.every((i) => Number.isInteger(i) && i >= 0 && i < n)
        ? order
        : 'Neu anordnen nicht möglich — die Seitenliste passt nicht mehr zum Dokument.'
    ),

  async mergeFile(): Promise<void> {
    const other = await window.jk3da.openPdf()
    if (!other) return
    const opened = await unlockForUse(other.bytes, other.name)
    if (!opened) return
    await apply(`Anfügen: ${other.name}`, (b) => P.appendPdf(b, opened.bytes), { kind: 'keep' })
  },

  async extract(indices: number[]): Promise<void> {
    const store = usePdfStore.getState()
    const flat = await currentFlatBytes()
    if (!flat) return
    store.setStatus('Extrahiere …')
    try {
      const out = await P.extractPages(flat, indices)
      const saved = await window.jk3da.savePdf(out, 'extrahiert.pdf')
      store.setStatus(saved ? `Extrahiert: ${saved.name}` : 'Abgebrochen')
    } catch (e) {
      store.setStatus(`Fehler: ${e instanceof Error ? e.message : String(e)}`)
    }
  },

  async splitAll(): Promise<void> {
    const store = usePdfStore.getState()
    const flat = await currentFlatBytes()
    if (!flat) return
    store.setStatus('Teile in Einzelseiten …')
    try {
      const parts = await P.splitToSinglePages(flat)
      const base = (store.name ?? 'dokument').replace(/\.pdf$/i, '')
      const files = parts.map((p) => ({
        name: `${base}-Seite-${String(p.index + 1).padStart(3, '0')}.pdf`,
        bytes: p.bytes
      }))
      const res = await window.jk3da.savePdfBatch(files)
      store.setStatus(res ? `${res.count} Seiten in Ordner gespeichert` : 'Abgebrochen')
    } catch (e) {
      store.setStatus(`Fehler: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
}
