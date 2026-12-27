// Die Erkennungs-Bibliothek (tesseract.js 7.0.0) hat einen Fehler: Werden Sprachdaten
// mitgegeben statt nachgeladen, schreibt sie sie zwar richtig in ihren Arbeitsbereich,
// nennt beim anschließenden Start aber die Daten selbst statt des Sprachkürzels — der
// Start scheitert. Nachladen aus dem Netz kommt für eine Offline-App nicht in Frage,
// also wird genau diese eine Stelle im Hintergrund-Skript der Bibliothek berichtigt.

const FAULTY = 'return"string"==typeof t?t:t.data})).join("+")'
const FIXED = 'return"string"==typeof t?t:t.code})).join("+")'

/**
 * Berichtigt das Hintergrund-Skript der Bibliothek. Passt die Stelle nicht mehr exakt
 * (andere Bibliotheksversion), wird abgebrochen statt etwas Falsches zu verändern.
 */
export function patchWorkerSource(source: string): string {
  const at = source.indexOf(FAULTY)
  if (at < 0 || source.indexOf(FAULTY, at + 1) >= 0) {
    throw new Error('Die Texterkennung passt nicht zur beigelegten Bibliotheksversion.')
  }
  return source.slice(0, at) + FIXED + source.slice(at + FAULTY.length)
}
