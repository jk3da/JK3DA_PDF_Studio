import { describe, it, expect } from 'vitest'
import { sanitizeForFont, wrapText } from './textLayout'

// 1 Zeichen = 1 Einheit breit
const m = (s: string): number => s.length

describe('wrapText', () => {
  it('only splits on newlines without width', () => {
    expect(wrapText('a b\nc', undefined, m)).toEqual(['a b', 'c'])
  })
  it('wraps greedily at spaces', () => {
    expect(wrapText('aaa bbb ccc', 7, m)).toEqual(['aaa bbb', 'ccc'])
  })
  it('keeps empty paragraphs', () => {
    expect(wrapText('a\n\nb', 10, m)).toEqual(['a', '', 'b'])
  })
  it('breaks words longer than the line', () => {
    expect(wrapText('abcdefghij', 4, m)).toEqual(['abcd', 'efgh', 'ij'])
  })
  it('trailing spaces do not force a wrap', () => {
    expect(wrapText('abcd   efg', 4, m)).toEqual(['abcd', 'efg'])
  })
})

describe('sanitizeForFont', () => {
  const ascii = new Set(Array.from({ length: 95 }, (_, i) => i + 32))
  it('replaces unsupported characters', () => {
    expect(sanitizeForFont('a→b✓😀', ascii)).toBe('a->bv?')
  })
  it('keeps newlines and expands tabs', () => {
    expect(sanitizeForFont('a\tb\nc', ascii)).toBe('a    b\nc')
  })
})
