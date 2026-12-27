/**
 * Suchindex einer Seite. Der Seitentext kommt von pdf.js als Liste von Textstücken;
 * hier wird daraus EIN durchsuchbarer Text — und für jedes Zeichen bleibt bekannt,
 * aus welchem Stück es stammt. So lassen sich Treffer exakt auf der Seite markieren,
 * auch wenn ein Wort über mehrere Stücke oder einen Zeilenumbruch läuft.
 */
export interface PageIndex {
  /** Vereinheitlicht: Kleinbuchstaben, Leerraum zu einem Leerzeichen zusammengefasst. */
  text: string
  /** Wie `text`, aber in Original-Schreibweise (für Vorschau-Schnipsel). */
  display: string
  /** Je Zeichen von `text`: Nummer des Textstücks … */
  item: Uint32Array
  /** … und Position darin. */
  offset: Uint32Array
}

export interface MatchRange {
  /** Beginn: Stück und Position darin. */
  begin: { item: number; offset: number }
  /** Ende (ausschließend): Stück und Position darin. */
  end: { item: number; offset: number }
  /** Position im vereinheitlichten Text. */
  at: number
}

const isSpace = (c: string): boolean => c === ' ' || c === '\n' || c === '\t' || c === '\r' || c === '\u00a0' || c === '\f'

/** Ein Zeichen vereinheitlichen, ohne die Länge zu ändern (wichtig für die Zuordnung). */
function fold(c: string): string {
  const l = c.toLowerCase()
  return l.length === 1 ? l : c
}

export function buildIndex(strings: readonly string[], eol: readonly boolean[]): PageIndex {
  let text = ''
  let display = ''
  const item: number[] = []
  const offset: number[] = []
  const push = (folded: string, shown: string, i: number, o: number): void => {
    text += folded
    display += shown
    item.push(i)
    offset.push(o)
  }
  for (let i = 0; i < strings.length; i++) {
    const s = strings[i]
    for (let o = 0; o < s.length; o++) {
      const c = s[o]
      if (c === '\u00ad') continue // weiches Trennzeichen
      if (isSpace(c)) {
        if (text.length > 0 && text[text.length - 1] !== ' ') push(' ', ' ', i, o)
      } else push(fold(c), c, i, o)
    }
    // Zeilenende trennt Wörter, auch wenn dort kein Leerzeichen steht.
    if (eol[i] && text.length > 0 && text[text.length - 1] !== ' ') push(' ', ' ', i, s.length)
  }
  return { text, display, item: Uint32Array.from(item), offset: Uint32Array.from(offset) }
}

/** Suchtext genauso vereinheitlichen wie den Seitentext. */
export function foldQuery(q: string): string {
  let out = ''
  for (const c of q.trim()) {
    if (c === '\u00ad') continue
    if (isSpace(c)) {
      if (out.length > 0 && out[out.length - 1] !== ' ') out += ' '
    } else out += c.length === 1 ? fold(c) : c
  }
  return out
}

/** Alle Fundstellen (ohne Überlappung) im vereinheitlichten Text. */
export function findAll(text: string, query: string, limit = Infinity): number[] {
  const out: number[] = []
  if (!query) return out
  let i = text.indexOf(query)
  while (i !== -1 && out.length < limit) {
    out.push(i)
    i = text.indexOf(query, i + query.length)
  }
  return out
}

export function matchRanges(idx: PageIndex, query: string, limit = Infinity): MatchRange[] {
  return findAll(idx.text, query, limit).map((at) => {
    const last = at + query.length - 1
    return {
      at,
      begin: { item: idx.item[at], offset: idx.offset[at] },
      end: { item: idx.item[last], offset: idx.offset[last] + 1 }
    }
  })
}

/** Kurzer Textausschnitt um eine Fundstelle. */
export function snippet(idx: PageIndex, at: number, length: number): { before: string; hit: string; after: string } {
  const from = Math.max(0, at - 32)
  const to = Math.min(idx.display.length, at + length + 48)
  return {
    before: (from > 0 ? '…' : '') + idx.display.slice(from, at),
    hit: idx.display.slice(at, at + length),
    after: idx.display.slice(at + length, to) + (to < idx.display.length ? '…' : '')
  }
}

/**
 * Welche Teile welches Textstücks zu markieren sind: je Stück eine sortierte Liste
 * [von, bis, Treffernummer]. Ein Treffer über mehrere Stücke ergibt mehrere Einträge.
 */
export function segmentsByItem(ranges: readonly MatchRange[], strings: readonly string[]): Map<number, [number, number, number][]> {
  const out = new Map<number, [number, number, number][]>()
  const add = (i: number, from: number, to: number, n: number): void => {
    if (to <= from) return
    const list = out.get(i) ?? []
    list.push([from, to, n])
    out.set(i, list)
  }
  ranges.forEach((r, n) => {
    if (r.begin.item === r.end.item) {
      add(r.begin.item, r.begin.offset, r.end.offset, n)
      return
    }
    add(r.begin.item, r.begin.offset, strings[r.begin.item]?.length ?? 0, n)
    for (let i = r.begin.item + 1; i < r.end.item; i++) add(i, 0, strings[i]?.length ?? 0, n)
    add(r.end.item, 0, r.end.offset, n)
  })
  return out
}
