import { describe, it, expect } from 'vitest'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { linkTitle, resolveDest, safeExternalUrl } from './navigate'

describe('Links aus dem PDF', () => {
  it('nach außen gehen nur Web- und Mail-Adressen', () => {
    expect(safeExternalUrl('https://example.org/a?b=1')).toBe('https://example.org/a?b=1')
    expect(safeExternalUrl('http://example.org')).toBe('http://example.org/')
    expect(safeExternalUrl('mailto:info@example.org')).toBe('mailto:info@example.org')
    for (const bad of ['file:///C:/Windows/System32/calc.exe', 'javascript:alert(1)', 'C:\\Windows\\notepad.exe', 'ms-settings:privacy', 'smb://server/share', '', 'kein link', null, 42]) {
      expect(safeExternalUrl(bad)).toBeNull()
    }
  })

  it('der Tooltip nennt die echte Adresse', () => {
    expect(linkTitle({ x: 0, y: 0, w: 1, h: 1, url: 'https://example.org/' })).toBe('https://example.org/')
    expect(linkTitle({ x: 0, y: 0, w: 1, h: 1, blocked: true })).toContain('wird nicht geöffnet')
    expect(linkTitle({ x: 0, y: 0, w: 1, h: 1, dest: 'kap1' })).toContain('springen')
  })
})

/** Dokument mit 3 Seiten (A4, ungedreht) und einem benannten Ziel. */
function fakePdf(): PDFDocumentProxy {
  const refs = [{ num: 10, gen: 0 }, { num: 11, gen: 0 }, { num: 12, gen: 0 }]
  return {
    numPages: 3,
    getDestination: async (name: string) => (name === 'kap2' ? [refs[1], { name: 'XYZ' }, 72, 700, null] : null),
    getPageIndex: async (ref: { num: number }) => {
      const i = refs.findIndex((r) => r.num === ref.num)
      if (i < 0) throw new Error('unbekannt')
      return i
    },
    getPage: async () => ({
      getViewport: () => ({ height: 842, convertToViewportPoint: (x: number, y: number) => [x, 842 - y] })
    })
  } as unknown as PDFDocumentProxy
}

describe('Sprungziele', () => {
  it('benanntes Ziel: Seite und Stelle (von oben gemessen)', async () => {
    expect(await resolveDest(fakePdf(), 'kap2')).toEqual({ page: 2, top: 142 })
  })

  it('ausgeschriebenes Ziel ohne Stelle: nur die Seite', async () => {
    expect(await resolveDest(fakePdf(), [{ num: 12, gen: 0 }, { name: 'Fit' }])).toEqual({ page: 3, top: null })
  })

  it('Seitennummer statt Verweis wird verstanden', async () => {
    expect(await resolveDest(fakePdf(), [0, { name: 'FitH' }, 842])).toEqual({ page: 1, top: 0 })
  })

  it('unbekannte oder kaputte Ziele ergeben null statt eines Fehlers', async () => {
    const pdf = fakePdf()
    expect(await resolveDest(pdf, 'gibtsnicht')).toBeNull()
    expect(await resolveDest(pdf, [{ num: 99, gen: 0 }, { name: 'Fit' }])).toBeNull()
    expect(await resolveDest(pdf, [7, { name: 'Fit' }])).toBeNull()
    expect(await resolveDest(pdf, null)).toBeNull()
    expect(await resolveDest(pdf, [])).toBeNull()
  })
})
