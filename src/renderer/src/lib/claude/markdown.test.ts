import { describe, expect, it } from 'vitest'
import { inlineText, parseInline, parseMarkdown, type Block } from './markdown'

const kinds = (b: Block[]): string[] => b.map((x) => x.t)

describe('Markdown im Claude-Fenster: Text im Fluss', () => {
  it('erkennt fett, kursiv, durchgestrichen und Code', () => {
    expect(parseInline('a **b** *c* ~~d~~ `e`')).toEqual([
      { t: 'text', v: 'a ' },
      { t: 'bold', c: [{ t: 'text', v: 'b' }] },
      { t: 'text', v: ' ' },
      { t: 'italic', c: [{ t: 'text', v: 'c' }] },
      { t: 'text', v: ' ' },
      { t: 'strike', c: [{ t: 'text', v: 'd' }] },
      { t: 'text', v: ' ' },
      { t: 'code', v: 'e' }
    ])
  })

  it('verschachtelt: kursiv mit fett darin, und ***beides***', () => {
    expect(parseInline('*a **b** c*')).toEqual([{ t: 'italic', c: [{ t: 'text', v: 'a ' }, { t: 'bold', c: [{ t: 'text', v: 'b' }] }, { t: 'text', v: ' c' }] }])
    expect(parseInline('***x***')).toEqual([{ t: 'bold', c: [{ t: 'italic', c: [{ t: 'text', v: 'x' }] }] }])
  })

  it('lässt Dateinamen, Rechenzeichen und offene Zeichen in Ruhe', () => {
    expect(inlineText(parseInline('mein_datei_name.pdf'))).toBe('mein_datei_name.pdf')
    expect(parseInline('mein_datei_name.pdf')).toHaveLength(1)
    expect(parseInline('3 * 4 = 12')).toEqual([{ t: 'text', v: '3 * 4 = 12' }])
    expect(parseInline('noch **offen')).toEqual([{ t: 'text', v: 'noch **offen' }])
    expect(parseInline('ca. ~5 Seiten')).toEqual([{ t: 'text', v: 'ca. ~5 Seiten' }])
    expect(parseInline('\\*kein Kursiv\\*')).toEqual([{ t: 'text', v: '*kein Kursiv*' }])
  })

  it('Code schützt seinen Inhalt', () => {
    expect(parseInline('`a **b** _c_`')).toEqual([{ t: 'code', v: 'a **b** _c_' }])
    expect(parseInline('``mit ` darin``')).toEqual([{ t: 'code', v: 'mit ` darin' }])
  })

  it('erkennt Links — beschriftet und ausgeschrieben, ohne Satzzeichen am Ende', () => {
    expect(parseInline('[Seite](https://example.org/a_b)')).toEqual([{ t: 'link', href: 'https://example.org/a_b', c: [{ t: 'text', v: 'Seite' }] }])
    expect(parseInline('siehe https://example.org/x.')).toEqual([
      { t: 'text', v: 'siehe ' },
      { t: 'link', href: 'https://example.org/x', c: [{ t: 'text', v: 'https://example.org/x' }] },
      { t: 'text', v: '.' }
    ])
  })
})

describe('Markdown im Claude-Fenster: Aufbau', () => {
  it('Überschriften, Absätze, Trennlinie', () => {
    const b = parseMarkdown('# Titel\n\nErster Absatz\nzweite Zeile\n\n---\n\n### Klein')
    expect(kinds(b)).toEqual(['heading', 'para', 'rule', 'heading'])
    expect(b[0]).toMatchObject({ level: 1 })
    expect(b[3]).toMatchObject({ level: 3 })
    // Zeilenumbrüche im Absatz bleiben erhalten (Adressen, Wertelisten).
    expect(inlineText((b[1] as Extract<Block, { t: 'para' }>).c)).toBe('Erster Absatz\nzweite Zeile')
  })

  it('Listen: ungeordnet, nummeriert mit Startwert, verschachtelt', () => {
    const b = parseMarkdown('- eins\n- zwei\n  - zwei a\n  - zwei b\n    1. tief\n- drei\n\n3. c\n4. d')
    expect(kinds(b)).toEqual(['list', 'list'])
    const ul = b[0] as Extract<Block, { t: 'list' }>
    expect(ul.ordered).toBe(false)
    expect(ul.items).toHaveLength(3)
    const inner = ul.items[1][1] as Extract<Block, { t: 'list' }>
    expect(inner.t).toBe('list')
    expect(inner.items).toHaveLength(2)
    expect((inner.items[1][1] as Extract<Block, { t: 'list' }>).ordered).toBe(true)
    const ol = b[1] as Extract<Block, { t: 'list' }>
    expect(ol).toMatchObject({ ordered: true, start: 3 })
  })

  it('Listen mit Leerzeilen zwischen den Punkten bleiben eine Liste', () => {
    const b = parseMarkdown('1. a\n\n2. b\n\n3. c\n\nDanach Text')
    expect(kinds(b)).toEqual(['list', 'para'])
    expect((b[0] as Extract<Block, { t: 'list' }>).items).toHaveLength(3)
  })

  it('Code-Block mit Sprache — Inhalt bleibt wörtlich', () => {
    const b = parseMarkdown('Text\n```js\nconst a = "**x**"\n\n# kein Titel\n```\nweiter')
    expect(kinds(b)).toEqual(['para', 'code', 'para'])
    expect(b[1]).toEqual({ t: 'code', lang: 'js', v: 'const a = "**x**"\n\n# kein Titel' })
  })

  it('unfertiger Code-Block (Antwort noch unterwegs) reicht bis zum Ende', () => {
    const b = parseMarkdown('```\nzeile 1\nzeile 2')
    expect(b).toEqual([{ t: 'code', lang: '', v: 'zeile 1\nzeile 2' }])
  })

  it('Tabelle mit Kopfzeile', () => {
    const b = parseMarkdown('| Feld | Wert |\n|---|:--:|\n| Name | **Max** |\n| IBAN | DE00 |\n\nEnde')
    expect(kinds(b)).toEqual(['table', 'para'])
    const t = b[0] as Extract<Block, { t: 'table' }>
    expect(t.head.map(inlineText)).toEqual(['Feld', 'Wert'])
    expect(t.rows).toHaveLength(2)
    expect(t.rows[0][1]).toEqual([{ t: 'bold', c: [{ t: 'text', v: 'Max' }] }])
  })

  it('Zitat mit Inhalt', () => {
    const b = parseMarkdown('> **Hinweis**\n> - a\n> - b\n\ndanach')
    expect(kinds(b)).toEqual(['quote', 'para'])
    expect(kinds((b[0] as Extract<Block, { t: 'quote' }>).c)).toEqual(['para', 'list'])
  })

  it('Windows-Zeilenenden und leerer Text', () => {
    expect(parseMarkdown('a\r\n\r\nb')).toHaveLength(2)
    expect(parseMarkdown('')).toEqual([])
  })
})
