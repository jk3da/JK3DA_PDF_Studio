import { usePdfStore, type Protection } from '../state/store'

/**
 * Geschützte PDFs. pdf-lib kann verschlüsselte Dateien nicht bearbeiten, also
 * arbeitet die App mit einer entschlüsselten Kopie im Speicher (über das
 * mitgelieferte qpdf). Das Original bleibt unangetastet.
 */

const MARKER = [0x2f, 0x45, 0x6e, 0x63, 0x72, 0x79, 0x70, 0x74] // "/Encrypt"

/** Billiger Vorab-Test: Kommt "/Encrypt" in der Datei vor? (Nur dann lohnt die genaue Prüfung.) */
export function looksEncrypted(bytes: Uint8Array): boolean {
  const first = MARKER[0]
  const end = bytes.length - MARKER.length
  for (let i = bytes.indexOf(first); i !== -1 && i <= end; i = bytes.indexOf(first, i + 1)) {
    let k = 1
    while (k < MARKER.length && bytes[i + k] === MARKER[k]) k++
    if (k === MARKER.length) return true
  }
  return false
}

let resolvePrompt: ((pw: string | null) => void) | null = null

/** Fragt das Öffnen-Passwort ab (Dialog in der App). null = abgebrochen. */
function askPassword(name: string, wrong: boolean): Promise<string | null> {
  return new Promise((resolve) => {
    resolvePrompt?.(null)
    resolvePrompt = resolve
    usePdfStore.getState().setPasswordPrompt({ name, wrong })
  })
}

/** Antwort aus dem Passwort-Dialog. */
export function answerPassword(pw: string | null): void {
  usePdfStore.getState().setPasswordPrompt(null)
  const r = resolvePrompt
  resolvePrompt = null
  r?.(pw)
}

export interface Unlocked {
  bytes: Uint8Array
  protection: Protection
}

/**
 * Macht ein PDF bearbeitbar: ungeschützte Dateien kommen unverändert zurück,
 * geschützte werden entschlüsselt (ggf. nach Passwort-Abfrage). null = abgebrochen.
 */
export async function unlockForUse(bytes: Uint8Array, name: string): Promise<Unlocked | null> {
  if (!looksEncrypted(bytes)) return { bytes, protection: null }
  const store = usePdfStore.getState()
  let password = ''
  let wrong = false
  for (;;) {
    const res = await window.jk3da.unlockPdf({ bytes, password })
    if (res.status === 'plain') return { bytes, protection: null }
    if (res.status === 'ok') return { bytes: res.bytes, protection: res.protection }
    if (res.status === 'no-qpdf') {
      store.setStatus('Geschütztes PDF: Das Hilfsprogramm zum Entsperren fehlt — bitte die App neu installieren. Anzeigen geht evtl., Bearbeiten nicht.')
      return { bytes, protection: null }
    }
    if (res.status === 'error') {
      store.setStatus(`Geschütztes PDF konnte nicht entschlüsselt werden: ${res.error}`)
      return { bytes, protection: null }
    }
    const pw = await askPassword(name, wrong)
    if (pw === null) return null
    password = pw
    wrong = true
  }
}
