import { describe, expect, it } from 'vitest'
import { composeOutgoing, dateGroup, groupByDate, matchesQuery, modelLabel, tokensLabel, usagePercent } from './format'

describe('composeOutgoing', () => {
  it('lässt eine einfache Frage unverändert', () => {
    expect(composeOutgoing('  Was steht hier?  ', null)).toBe('Was steht hier?')
  })
  it('stellt die markierte Stelle mit Seitenzahl voran', () => {
    const out = composeOutgoing('Erklär das.', { text: 'Zahlbar binnen 14 Tagen', page: 3 })
    expect(out).toContain('auf Seite 3')
    expect(out).toContain('"""\nZahlbar binnen 14 Tagen\n"""')
    expect(out.endsWith('Erklär das.')).toBe(true)
  })
  it('fragt von selbst, wenn nur eine Stelle oder nur ein Bild mitgeht', () => {
    expect(composeOutgoing('', { text: 'x', page: 1 })).toContain('Was bedeutet die markierte Stelle?')
    expect(composeOutgoing('', null, 1)).toBe('Sieh dir das angehängte Bild an.')
  })
  it('kürzt sehr lange Stellen', () => {
    const out = composeOutgoing('?', { text: 'a'.repeat(10_000), page: 1 })
    expect(out.length).toBeLessThan(4300)
  })
})

describe('modelLabel', () => {
  it('macht aus der technischen Kennung einen lesbaren Namen', () => {
    expect(modelLabel('claude-sonnet-5-6')).toBe('Sonnet 5.6')
    expect(modelLabel('claude-fable-5-2')).toBe('Fable 5.2')
    expect(modelLabel('claude-3-5-haiku-20241022')).toBe('Haiku 3.5')
    expect(modelLabel('claude-opus-5-6[1m]')).toBe('Opus 5.6')
  })
  it('kommt mit Unbekanntem zurecht', () => {
    expect(modelLabel(null)).toBe('')
    expect(modelLabel('opus')).toBe('Opus')
    expect(modelLabel('123')).toBe('123')
  })
})

describe('Belegung', () => {
  it('schreibt Token-Mengen kurz', () => {
    expect(tokensLabel(950)).toBe('950')
    expect(tokensLabel(18_400)).toBe('18 Tsd.')
    expect(tokensLabel(1_250_000)).toBe('1,3 Mio.')
  })
  it('rechnet den Anteil nur mit bekannter Größe aus', () => {
    expect(usagePercent(50_000, 200_000)).toBe(25)
    expect(usagePercent(500_000, 200_000)).toBe(100)
    expect(usagePercent(50_000, null)).toBeNull()
  })
})

describe('Verlauf', () => {
  const now = new Date(2026, 11, 27, 15, 0).getTime()
  const at = (y: number, m: number, d: number, h = 12): number => new Date(y, m, d, h).getTime()

  it('ordnet nach Kalendertagen, nicht nach 24 Stunden', () => {
    expect(dateGroup(at(2026, 11, 27, 0), now)).toBe('Heute')
    expect(dateGroup(at(2026, 11, 26, 23), now)).toBe('Gestern')
    expect(dateGroup(at(2026, 11, 22), now)).toBe('Letzte 7 Tage')
    expect(dateGroup(at(2026, 11, 2), now)).toBe('Letzte 30 Tage')
    expect(dateGroup(at(2026, 9, 1), now)).toBe('Älter')
  })
  it('bildet Gruppen in der Reihenfolge der Liste', () => {
    const g = groupByDate([{ updated: at(2026, 11, 27) }, { updated: at(2026, 11, 27, 9) }, { updated: at(2026, 11, 26) }, { updated: at(2025, 0, 1) }], now)
    expect(g.map((x) => [x.label, x.items.length])).toEqual([['Heute', 2], ['Gestern', 1], ['Älter', 1]])
  })
  it('sucht in Titel und Dokumentname nach allen Wörtern', () => {
    const e = { title: 'Formular ausfüllen', doc: 'Antrag-2026.pdf' }
    expect(matchesQuery(e, '')).toBe(true)
    expect(matchesQuery(e, 'antrag formular')).toBe(true)
    expect(matchesQuery(e, 'rechnung')).toBe(false)
    expect(matchesQuery({ title: 'x', doc: null }, 'x')).toBe(true)
  })
})
