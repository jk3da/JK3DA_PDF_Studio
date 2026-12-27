import { describe, expect, it } from 'vitest'
import { PDFDocument } from 'pdf-lib'
import { createWelcomePdf } from './sample'
import { pageText } from './__testkit__/kit'

describe('Willkommens-Dokument', () => {
  it('entsteht ohne Fehler, eine Seite A4', async () => {
    const doc = await PDFDocument.load(await createWelcomePdf())
    expect(doc.getPageCount()).toBe(1)
    const { width, height } = doc.getPage(0).getSize()
    expect(Math.round(width)).toBe(595)
    expect(Math.round(height)).toBe(842)
  })

  it('richtige Umlaute und Anführungszeichen statt Umschreibungen', async () => {
    const text = await pageText(await createWelcomePdf(), 1)
    for (const word of ['öffnen', 'Tastenkürzel', 'Menü', 'gedrückt', 'Spaß', '„Claude“', 'Texterkennung']) expect(text).toContain(word)
    expect(text).not.toMatch(/oeffn|Menue|kuerzel|Spass\b|gedrueckt/)
  })

  it('verspricht nichts Falsches über Netzverbindungen', async () => {
    const text = await pageText(await createWelcomePdf(), 1)
    expect(text).not.toContain('keinerlei Netzwerkverbindungen')
    expect(text).toContain('Claude')
  })
})
