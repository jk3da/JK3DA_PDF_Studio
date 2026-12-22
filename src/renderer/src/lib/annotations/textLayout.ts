// Zeilenumbruch für Textrahmen — so nah wie möglich an CSS
// (white-space: pre-wrap; overflow-wrap: break-word), damit gespeicherte PDF
// und Bildschirm gleich umbrechen.

/**
 * Bricht Text in Zeilen um. `maxWidth` undefined = nur an \n umbrechen.
 * `measure` liefert die Breite eines Strings in derselben Einheit wie maxWidth.
 */
export function wrapText(text: string, maxWidth: number | undefined, measure: (s: string) => number): string[] {
  const paras = text.replace(/\r\n?/g, '\n').split('\n')
  if (maxWidth === undefined) return paras
  const out: string[] = []
  for (const para of paras) {
    if (para === '') {
      out.push('')
      continue
    }
    // Wörter samt folgendem Leerraum: "Hallo " "Welt"
    const tokens = para.match(/\S+\s*|\s+/g) ?? [para]
    let line = ''
    for (const tok of tokens) {
      const cand = line + tok
      // Leerzeichen am Zeilenende "hängen" in CSS über den Rand — nicht mitmessen.
      if (measure(cand.trimEnd()) <= maxWidth) {
        line = cand
        continue
      }
      if (line.trim() !== '') {
        out.push(line.trimEnd())
        line = ''
      }
      // Wort passt allein nicht: zeichenweise brechen.
      let word = tok
      while (measure(word.trimEnd()) > maxWidth && word.trimEnd().length > 1) {
        let cut = 1
        while (cut < word.length && measure(word.slice(0, cut + 1)) <= maxWidth) cut++
        out.push(word.slice(0, cut))
        word = word.slice(cut)
      }
      line = word
    }
    out.push(line.trimEnd())
  }
  return out
}

/** Ersetzt Zeichen, die eine PDF-Standardschrift nicht kann (WinAnsi), statt beim Speichern abzustürzen. */
export function sanitizeForFont(text: string, supported: Set<number>): string {
  let out = ''
  for (const ch of text.replace(/\t/g, '    ')) {
    const cp = ch.codePointAt(0) ?? 63
    if (ch === '\n' || supported.has(cp)) out += ch
    else out += FALLBACK[ch] ?? '?'
  }
  return out
}

const FALLBACK: Record<string, string> = {
  '→': '->',
  '←': '<-',
  '⇒': '=>',
  '≤': '<=',
  '≥': '>=',
  '≠': '!=',
  '✓': 'v',
  '✔': 'v',
  '✗': 'x',
  '✘': 'x',
  '\u00a0': ' ',
  '\u2009': ' ',
  '\u202f': ' '
}
