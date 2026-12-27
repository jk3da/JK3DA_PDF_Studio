import { usePdfStore } from '../state/store'
import { flattenAnnotations } from './flatten'

const fileName = (path: string): string => path.split(/[\\/]/).pop() ?? path

/**
 * Speichert das Dokument: Annotationen werden in eine Kopie eingebrannt.
 *
 * - "Speichern" (Strg+S): beim ersten Mal wird das Ziel abgefragt, danach geht es
 *   direkt in dieselbe Datei.
 * - "Speichern unter" (`as: true`, Strg+Umschalt+S): fragt das Ziel immer ab.
 *
 * Das geöffnete Original wird nie stillschweigend überschrieben (verlustfreies
 * Arbeitsprinzip) — direkt geschrieben wird nur in Dateien, die in dieser
 * Sitzung über den Speichern-Dialog angelegt wurden.
 */
export async function saveCurrentDocument(opts: { as?: boolean } = {}): Promise<void> {
  const { bytes, annotations, name, savePath, protection, activeTabId: tabId, setStatus, markSaved } = usePdfStore.getState()
  if (!bytes || !tabId) return
  // Gespeichert wird genau dieser Stand; wer währenddessen weiterarbeitet, behält "geändert".
  const expect = { bytes, annotations }
  // Redaction ist heilig: nicht angewendete Schwärzungen werden beim normalen
  // Speichern NICHT eingebrannt (Inhalt bliebe lesbar) — davor warnen.
  if (annotations.some((a) => a.type === 'redact')) {
    const ok = window.confirm(
      'Es gibt nicht angewendete Schwärzungen.\n\nBeim normalen Speichern werden sie NICHT angewendet — der Inhalt darunter bliebe lesbar.\n\nTrotzdem ohne Schwärzung speichern?\n(Abbrechen, um zuerst „Schwärzen anwenden" zu nutzen.)'
    )
    if (!ok) {
      setStatus('Abgebrochen — bitte zuerst „Schwärzen anwenden".')
      return
    }
  }
  setStatus('Speichere …')
  try {
    const out = await flattenAnnotations(bytes, annotations)
    const note = protection === 'password' ? ' · ohne Passwortschutz (unter „Sicherheit & Metadaten" neu verschlüsseln)' : ''

    if (!opts.as && savePath) {
      const res = await window.jk3da.writePdfPath(savePath, out)
      if (res.ok) {
        markSaved(tabId, { expect })
        setStatus(`Gespeichert: ${fileName(savePath)}${note}`)
        return
      }
      // Datei gesperrt/verschwunden: über den Dialog neu wählen lassen.
      setStatus(`Direktes Speichern nicht möglich (${res.error}) — bitte Ziel wählen …`)
    }

    const base = (name ?? 'dokument').replace(/\.pdf$/i, '')
    const saved = await window.jk3da.savePdf(out, savePath ?? `${base}-bearbeitet.pdf`)
    if (!saved) {
      setStatus('Speichern abgebrochen')
      return
    }
    markSaved(tabId, { savePath: saved.path, expect })
    setStatus(`Gespeichert: ${saved.name}${note}`)
  } catch (e) {
    setStatus(`Fehler beim Speichern: ${e instanceof Error ? e.message : String(e)}`)
  }
}
