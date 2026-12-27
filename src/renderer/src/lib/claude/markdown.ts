// Markdown für die Antworten im Claude-Fenster: Überschriften, Listen (auch
// verschachtelt), Code-Blöcke, Tabellen, Zitate, Links. Bewusst klein gehalten und
// ohne HTML — was nicht erkannt wird, bleibt einfach Text. Verträgt unfertigen
// Text (Antworten erscheinen Stück für Stück).

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'code'; v: string }
  | { t: 'bold'; c: Inline[] }
  | { t: 'italic'; c: Inline[] }
  | { t: 'strike'; c: Inline[] }
  | { t: 'link'; href: string; c: Inline[] }

export type Block =
  | { t: 'para'; c: Inline[] }
  | { t: 'heading'; level: number; c: Inline[] }
  | { t: 'code'; lang: string; v: string }
  | { t: 'list'; ordered: boolean; start: number; items: Block[][] }
  | { t: 'quote'; c: Block[] }
  | { t: 'table'; head: Inline[][]; rows: Inline[][][] }
  | { t: 'rule' }

const WORD = /[\p{L}\p{N}]/u

export function parseInline(src: string): Inline[] {
  const out: Inline[] = []
  let buf = ''
  const flush = (): void => {
    if (buf) out.push({ t: 'text', v: buf })
    buf = ''
  }
  let i = 0
  while (i < src.length) {
    const ch = src[i]

    if (ch === '\\' && i + 1 < src.length && /[\\`*_~[\]()#>|-]/.test(src[i + 1])) {
      buf += src[i + 1]
      i += 2
      continue
    }

    if (ch === '`') {
      let n = 1
      while (src[i + n] === '`') n++
      const close = src.indexOf('`'.repeat(n), i + n)
      if (close >= 0) {
        flush()
        out.push({ t: 'code', v: src.slice(i + n, close).replace(/^ (.+) $/s, '$1') })
        i = close + n
        continue
      }
    }

    if (ch === '[') {
      const m = /^\[([^\]\n]+)\]\(([^)\s]+)\)/.exec(src.slice(i))
      if (m) {
        flush()
        out.push({ t: 'link', href: m[2], c: parseInline(m[1]) })
        i += m[0].length
        continue
      }
    }

    // Ausgeschriebene Web-Adresse
    if (ch === 'h' && (i === 0 || !WORD.test(src[i - 1])) && /^https?:\/\/\S/.test(src.slice(i, i + 9))) {
      const url = (/^https?:\/\/[^\s<>"']+/.exec(src.slice(i)) as RegExpExecArray)[0].replace(/[.,;:!?)\]»“"']+$/, '')
      flush()
      out.push({ t: 'link', href: url, c: [{ t: 'text', v: url }] })
      i += url.length
      continue
    }

    if (ch === '*' || ch === '_' || ch === '~') {
      const double = src[i + 1] === ch
      const marker = double ? ch + ch : ch
      const start = i + marker.length
      // Einzelne Tilde und Unterstrich mitten im Wort (datei_name) sind normaler Text.
      const literal = (ch === '~' && !double) || (ch === '_' && i > 0 && WORD.test(src[i - 1]))
      if (!literal && start < src.length && !/\s/.test(src[start])) {
        let close = src.indexOf(marker, start)
        while (close >= 0) {
          const spaceBefore = /\s/.test(src[close - 1])
          const partOfDouble = !double && (src[close + 1] === ch || src[close - 1] === ch)
          const midWord = ch === '_' && WORD.test(src[close + marker.length] ?? '')
          if (!spaceBefore && !partOfDouble && !midWord) break
          close = src.indexOf(marker, close + 1)
        }
        // ***fett und kursiv***: die letzten zwei der drei Zeichen schließen.
        if (close >= 0 && double && src[close + 2] === ch && src[start] === ch) close += 1
        if (close > start) {
          flush()
          const c = parseInline(src.slice(start, close))
          out.push(ch === '~' ? { t: 'strike', c } : double ? { t: 'bold', c } : { t: 'italic', c })
          i = close + marker.length
          continue
        }
      }
      buf += marker
      i += marker.length
      continue
    }

    buf += ch
    i++
  }
  flush()
  return out
}

const LIST = /^(\s*)([-*+•]|\d{1,9}[.)])\s+(.*)$/
const leading = (l: string): number => l.length - l.trimStart().length
const isOrdered = (marker: string): boolean => /\d/.test(marker)

function parseList(lines: string[], from: number): [Block, number] {
  const first = LIST.exec(lines[from]) as RegExpExecArray
  const indent = first[1].length
  const ordered = isOrdered(first[2])
  const items: Block[][] = []
  let i = from
  while (i < lines.length) {
    const m = LIST.exec(lines[i])
    if (!m || m[1].length !== indent || isOrdered(m[2]) !== ordered) break
    const contentIndent = indent + m[2].length + 1
    const body = [m[3]]
    i++
    while (i < lines.length) {
      const l = lines[i]
      if (!l.trim()) {
        // Leerzeile: der Punkt geht nur weiter, wenn danach tiefer eingerückt weitergeschrieben wird.
        let k = i + 1
        while (k < lines.length && !lines[k].trim()) k++
        if (k < lines.length && leading(lines[k]) > indent) {
          body.push('')
          i++
          continue
        }
        break
      }
      if (leading(l) <= indent) break
      body.push(l.slice(Math.min(leading(l), contentIndent)))
      i++
    }
    items.push(parseBlocks(body))
    // Leerzeilen zwischen den Punkten derselben Liste überspringen.
    let k = i
    while (k < lines.length && !lines[k].trim()) k++
    const next = k < lines.length ? LIST.exec(lines[k]) : null
    if (k > i && next && next[1].length === indent && isOrdered(next[2]) === ordered) i = k
  }
  return [{ t: 'list', ordered, start: ordered ? parseInt(first[2], 10) : 1, items }, i]
}

const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/
const cells = (line: string): Inline[][] =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split(/(?<!\\)\|/)
    .map((c) => parseInline(c.trim().replace(/\\\|/g, '|')))

function parseBlocks(lines: string[]): Block[] {
  const out: Block[] = []
  let para: string[] = []
  const flush = (): void => {
    if (para.length) out.push({ t: 'para', c: parseInline(para.join('\n')) })
    para = []
  }
  let i = 0
  while (i < lines.length) {
    const line = lines[i]

    const fence = /^\s{0,3}(`{3,}|~{3,})\s*([\w+#.-]*)\s*$/.exec(line)
    if (fence) {
      flush()
      const close = new RegExp(`^\\s{0,3}\\${fence[1][0]}{${fence[1].length},}\\s*$`)
      const body: string[] = []
      i++
      // Ohne schließende Zeile (Antwort noch unterwegs) reicht der Block bis zum Ende.
      while (i < lines.length && !close.test(lines[i])) body.push(lines[i++])
      i++
      out.push({ t: 'code', lang: fence[2], v: body.join('\n') })
      continue
    }

    if (!line.trim()) {
      flush()
      i++
      continue
    }

    const h = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line)
    if (h) {
      flush()
      out.push({ t: 'heading', level: h[1].length, c: parseInline(h[2]) })
      i++
      continue
    }

    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flush()
      out.push({ t: 'rule' })
      i++
      continue
    }

    if (/^\s{0,3}>/.test(line)) {
      flush()
      const body: string[] = []
      while (i < lines.length && /^\s{0,3}>/.test(lines[i])) body.push(lines[i++].replace(/^\s{0,3}>\s?/, ''))
      out.push({ t: 'quote', c: parseBlocks(body) })
      continue
    }

    if (line.includes('|') && i + 1 < lines.length && lines[i + 1].includes('-') && TABLE_RULE.test(lines[i + 1])) {
      flush()
      const head = cells(line)
      i += 2
      const rows: Inline[][][] = []
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) rows.push(cells(lines[i++]))
      out.push({ t: 'table', head, rows })
      continue
    }

    if (LIST.test(line)) {
      flush()
      const [block, next] = parseList(lines, i)
      out.push(block)
      i = next
      continue
    }

    para.push(line.trim())
    i++
  }
  flush()
  return out
}

export function parseMarkdown(src: string): Block[] {
  return parseBlocks(src.replace(/\r\n?/g, '\n').split('\n'))
}

/** Reiner Text eines Abschnitts (für „Kopieren“ und Titel). */
export function inlineText(c: Inline[]): string {
  return c.map((x) => (x.t === 'text' || x.t === 'code' ? x.v : inlineText(x.c))).join('')
}
