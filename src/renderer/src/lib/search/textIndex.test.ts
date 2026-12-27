import { describe, it, expect } from 'vitest'
import { buildIndex, findAll, foldQuery, matchRanges, segmentsByItem, snippet } from './textIndex'

const idx = (strings: string[], eol: boolean[] = []): ReturnType<typeof buildIndex> => buildIndex(strings, strings.map((_, i) => eol[i] === true))

describe('Suchindex einer Seite', () => {
  it('findet unabhängig von Groß-/Kleinschreibung', () => {
    const i = idx(['Rechnung Nr. 4711'])
    expect(matchRanges(i, foldQuery('RECHNUNG'))).toEqual([{ at: 0, begin: { item: 0, offset: 0 }, end: { item: 0, offset: 8 } }])
  })

  it('findet ein Wort, das über mehrere Textstücke verteilt ist', () => {
    const strings = ['Rech', 'nun', 'g vom Mai']
    const r = matchRanges(idx(strings), foldQuery('rechnung'))
    expect(r).toHaveLength(1)
    expect(r[0].begin).toEqual({ item: 0, offset: 0 })
    expect(r[0].end).toEqual({ item: 2, offset: 1 })
    // Markiert werden alle drei Stücke, jedes nur im passenden Teil.
    expect([...segmentsByItem(r, strings)]).toEqual([
      [0, [[0, 4, 0]]],
      [1, [[0, 3, 0]]],
      [2, [[0, 1, 0]]]
    ])
  })

  it('ein Zeilenumbruch trennt Wörter wie ein Leerzeichen', () => {
    const strings = ['sehr geehrte', 'Damen und Herren']
    const i = idx(strings, [true, false])
    expect(i.text).toBe('sehr geehrte damen und herren')
    const r = matchRanges(i, foldQuery('geehrte  Damen'))
    expect(r).toHaveLength(1)
    expect(r[0].begin).toEqual({ item: 0, offset: 5 })
    expect(r[0].end).toEqual({ item: 1, offset: 5 })
  })

  it('ohne Zeilenende werden Stücke nicht getrennt (kein falsches Leerzeichen im Wort)', () => {
    expect(idx(['Wor', 'ld']).text).toBe('world')
  })

  it('mehrfacher Leerraum zählt wie einer — im Text und in der Suche', () => {
    const i = idx(['a  \t b', ' ', ' c'])
    expect(i.text).toBe('a b c')
    expect(foldQuery('  A \n b  ')).toBe('a b')
    expect(findAll(i.text, foldQuery('b   c'))).toEqual([2])
  })

  it('mehrere Treffer in einem Stück bleiben getrennt und sortiert', () => {
    const strings = ['abc abc abc']
    const r = matchRanges(idx(strings), 'abc')
    expect(r.map((m) => m.begin.offset)).toEqual([0, 4, 8])
    expect(segmentsByItem(r, strings).get(0)).toEqual([
      [0, 3, 0],
      [4, 7, 1],
      [8, 11, 2]
    ])
  })

  it('Treffer überlappen nicht und die Obergrenze gilt', () => {
    expect(findAll('aaaa', 'aa')).toEqual([0, 2])
    expect(findAll('aaaa', 'a', 3)).toEqual([0, 1, 2])
    expect(findAll('abc', '')).toEqual([])
  })

  it('weiche Trennzeichen stören nicht, Positionen bleiben richtig', () => {
    const strings = ['Donau\u00addampf', 'schiff']
    const r = matchRanges(idx(strings), foldQuery('dampfschiff'))
    expect(r).toHaveLength(1)
    expect(r[0].begin).toEqual({ item: 0, offset: 6 })
    expect(r[0].end).toEqual({ item: 1, offset: 6 })
  })

  it('Zeichen, deren Kleinschreibung länger wäre, verschieben nichts', () => {
    const strings = ['İstanbul ist groß']
    const r = matchRanges(idx(strings), foldQuery('groß'))
    expect(strings[0].slice(r[0].begin.offset, r[0].end.offset)).toBe('groß')
  })

  it('der Schnipsel zeigt die Original-Schreibweise mit Umfeld', () => {
    const i = idx(['Die Rechnung Nr. 4711 ist bezahlt.'])
    const at = findAll(i.text, 'rechnung')[0]
    expect(snippet(i, at, 8)).toEqual({ before: 'Die ', hit: 'Rechnung', after: ' Nr. 4711 ist bezahlt.' })
  })
})
