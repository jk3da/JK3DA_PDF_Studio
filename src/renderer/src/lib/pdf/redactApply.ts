import { usePdfStore } from '../state/store'
import { changeDocument } from './applyOp'
import { applyRedaction } from './redact'

/** Wendet alle markierten Schwärzungen dauerhaft an (mit Rückfrage). true = angewendet. */
export async function applyRedactionToDoc(): Promise<boolean> {
  const { bytes, annotations, setStatus } = usePdfStore.getState()
  if (!bytes) return false
  if (!annotations.some((a) => a.type === 'redact')) {
    setStatus('Keine Schwärzungen markiert.')
    return false
  }
  const ok = window.confirm(
    'Schwärzungen jetzt anwenden?\n\n' +
      'Der Inhalt unter den Markierungen wird aus dem Dokument entfernt: Die betroffenen Seiten werden zu Bildern, ' +
      'ihr Text ist danach nicht mehr durchsuchbar. Anmerkungen und Formularfelder auf diesen Seiten werden fest eingebrannt.\n\n' +
      'Solange das Dokument offen ist, kannst du den Schritt mit Strg+Z zurücknehmen. In der gespeicherten Datei ist der Inhalt endgültig weg.'
  )
  if (!ok) return false
  return changeDocument('Schwärzen', async (doc) => {
    const hit = new Set(doc.annotations.filter((a) => a.type === 'redact').map((a) => a.page))
    if (hit.size === 0) return 'Keine Schwärzungen markiert.'
    // Nur was auf geschwärzten Seiten liegt, wird mit eingebrannt; der Rest bleibt editierbar.
    const out = await applyRedaction(doc.bytes, doc.annotations.filter((a) => hit.has(a.page) && a.type !== 'crop'))
    return {
      bytes: out,
      annotations: doc.annotations.filter((a) => !hit.has(a.page) || a.type === 'crop'),
      status: `Schwärzungen angewendet ✓ (${hit.size} Seite${hit.size === 1 ? '' : 'n'})`
    }
  })
}
