import { usePdfStore } from '../state/store'
import { explainMissingHelper } from '../app/helperHint'

/** Öffnet eine Office-Datei und lädt sie als PDF (über ein installiertes LibreOffice). */
export async function importOfficeAsPdf(): Promise<void> {
  const store = usePdfStore.getState()
  try {
    if (!(await window.jk3da.toolAvailable('soffice'))) {
      store.setStatus(await explainMissingHelper('soffice'))
      return
    }
    store.setStatus('Office-Datei wird umgewandelt …')
    const res = await window.jk3da.convertOfficeToPdf()
    if (!res.ok) {
      if (res.error === 'canceled') store.setStatus('Bereit')
      else if (res.error === 'soffice-missing') store.setStatus(await explainMissingHelper('soffice'))
      else store.setStatus(`Umwandlung fehlgeschlagen: ${res.error}`)
      return
    }
    store.setDocument(res.bytes, res.name)
    store.setStatus(`Importiert: ${res.name}`)
  } catch (e) {
    store.setStatus(`Fehler: ${e instanceof Error ? e.message : String(e)}`)
  }
}
