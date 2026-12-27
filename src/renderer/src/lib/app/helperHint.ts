import { HELPER_INFO, type HelperProgram } from '../../../../shared/helperPrograms'

/** Der Hinweistext, wenn ein kostenloses Zusatzprogramm fehlt (ohne die Rückfrage). */
export function missingHelperText(which: HelperProgram): string {
  const h = HELPER_INFO[which]
  return (
    `Für ${h.purpose} wird das kostenlose Programm ${h.name} gebraucht. ` +
    `Es ist auf diesem Rechner nicht installiert.\n\n` +
    `Nach der Installation von ${h.name} funktioniert das hier ohne weiteres Zutun.`
  )
}

/**
 * Erklärt, welches Zusatzprogramm fehlt, und bietet an, dessen Download-Seite im
 * Browser zu öffnen. Liefert die Kurzmeldung für die Statuszeile.
 */
export async function explainMissingHelper(which: HelperProgram): Promise<string> {
  const h = HELPER_INFO[which]
  if (window.confirm(`${missingHelperText(which)}\n\nDownload-Seite jetzt im Browser öffnen?\n${h.url}`)) {
    await window.jk3da.openExternal(h.url)
  }
  return `${h.name} ist nicht installiert.`
}
