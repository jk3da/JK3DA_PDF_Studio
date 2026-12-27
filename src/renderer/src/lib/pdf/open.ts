import { usePdfStore } from '../state/store'
import { addRecent, removeRecent, type RecentFile } from '../recents'
import { unlockForUse } from './unlock'

/**
 * Der eine Weg, ein PDF in der App zu öffnen (Dialog, Doppelklick, Drag & Drop,
 * Zuletzt verwendet, Claude): prüft auf Schutz, fragt ggf. das Passwort ab und
 * öffnet das Dokument in einem Tab. false = abgebrochen.
 */
export async function openPdfBytes(bytes: Uint8Array, name: string, path: string | null = null): Promise<boolean> {
  const store = usePdfStore.getState()
  // Schon offen? Nur hinwechseln — ohne erneute Passwort-Abfrage.
  const already = path !== null && (store.path === path || store.tabs.some((t) => t.path === path))
  if (already) {
    store.setDocument(bytes, name, path)
    return true
  }
  const opened = await unlockForUse(bytes, name)
  if (!opened) {
    store.setStatus('Öffnen abgebrochen')
    return false
  }
  usePdfStore.getState().setDocument(opened.bytes, name, path, opened.protection)
  if (path) addRecent(path, name)
  return true
}

/** Öffnet einen Eintrag aus "Zuletzt verwendet"; verschwundene Dateien fliegen aus der Liste. */
export async function openRecentFile(r: RecentFile): Promise<void> {
  const res = await window.jk3da.openPdfPath(r.path)
  if (res) await openPdfBytes(res.bytes, res.name, res.path)
  else {
    removeRecent(r.path)
    usePdfStore.getState().setStatus('Datei nicht gefunden — aus dem Verlauf entfernt.')
  }
}
