import { describe, it, expect } from 'vitest'
import { PDFDocument, PDFName } from 'pdf-lib'
import { createBlankPdf } from './sample'
import {
  deletePages,
  movePage,
  duplicatePage,
  rotatePages,
  insertBlankPage,
  mergePdfs,
  appendPdf,
  splitToSinglePages,
  extractPages
} from './pages'
import { richDoc, scan } from './__testkit__/kit'

const count = async (bytes: Uint8Array): Promise<number> => (await PDFDocument.load(bytes)).getPageCount()

describe('pages', () => {
  it('deletePages removes the given page', async () => {
    expect(await count(await deletePages(await createBlankPdf(3), [1]))).toBe(2)
  })
  it('deletePages refuses to empty the document', async () => {
    await expect(deletePages(await createBlankPdf(1), [0])).rejects.toThrow()
  })
  it('duplicatePage adds one page', async () => {
    expect(await count(await duplicatePage(await createBlankPdf(2), 0))).toBe(3)
  })
  it('insertBlankPage adds one page', async () => {
    expect(await count(await insertBlankPage(await createBlankPdf(2), 1))).toBe(3)
  })
  it('extractPages keeps only the subset', async () => {
    expect(await count(await extractPages(await createBlankPdf(5), [0, 2]))).toBe(2)
  })
  it('mergePdfs concatenates', async () => {
    expect(await count(await mergePdfs([await createBlankPdf(2), await createBlankPdf(3)]))).toBe(5)
  })
  it('splitToSinglePages yields one-page docs', async () => {
    const parts = await splitToSinglePages(await createBlankPdf(4))
    expect(parts).toHaveLength(4)
    expect(await count(parts[0].bytes)).toBe(1)
  })
  it('movePage preserves the page count', async () => {
    expect(await count(await movePage(await createBlankPdf(3), 0, 2))).toBe(3)
  })
  it('rotatePages rotates only the targeted page', async () => {
    const doc = await PDFDocument.load(await rotatePages(await createBlankPdf(2), [0], 90))
    expect(doc.getPage(0).getRotation().angle).toBe(90)
    expect(doc.getPage(1).getRotation().angle).toBe(0)
  })
  it('rotatePages normalizes to 0..360', async () => {
    const doc = await PDFDocument.load(await rotatePages(await createBlankPdf(1), [0], -90))
    expect(doc.getPage(0).getRotation().angle).toBe(270)
  })
})

describe('Seitenoperationen erhalten das Dokument', () => {
  it('Ausgangsdokument ist wie erwartet', async () => {
    const s = await scan(await richDoc())
    expect(s.pages).toBe(3)
    expect(s.pageObjects).toBe(3)
    expect(s.fields.sort()).toEqual(['antrag.feld1', 'antrag.feld2', 'antrag.feld3'])
    expect(s.outlineTitles).toEqual(['Kapitel 1', 'Kapitel 2', 'Kapitel 3'])
    expect(s.contains('INHALT-3')).toBe(true)
  })

  it('Löschen: Formular, Gliederung und Metadaten der übrigen Seiten bleiben', async () => {
    const s = await scan(await deletePages(await richDoc(), [2]))
    expect(s.pages).toBe(2)
    expect(s.fields.sort()).toEqual(['antrag.feld1', 'antrag.feld2'])
    expect(s.outlineTitles).toEqual(['Kapitel 1', 'Kapitel 2'])
    expect(s.title).toBe('Titel')
    expect(s.author).toBe('INFO-AUTOR')
    expect(s.hasXmp).toBe(true)
  })

  it('Löschen: vom Inhalt der gelöschten Seite bleibt nichts in der Datei', async () => {
    const s = await scan(await deletePages(await richDoc(), [2]))
    expect(s.pageObjects).toBe(2)
    expect(s.contains('INHALT-3')).toBe(false)
    expect(s.contains('WERT-3')).toBe(false)
    // Die übrigen Seiten sind unversehrt.
    expect(s.contains('INHALT-1')).toBe(true)
    expect(s.contains('INHALT-2')).toBe(true)
  })

  it('Verschieben: alles bleibt, Reihenfolge ändert sich', async () => {
    const out = await movePage(await richDoc(), 0, 2)
    const s = await scan(out)
    expect(s.pages).toBe(3)
    expect(s.pageObjects).toBe(3)
    expect(s.fields.sort()).toEqual(['antrag.feld1', 'antrag.feld2', 'antrag.feld3'])
    expect(s.outlineTitles).toEqual(['Kapitel 1', 'Kapitel 2', 'Kapitel 3'])
    const { pageText } = await import('./__testkit__/kit')
    expect(await pageText(out, 3)).toContain('INHALT-1')
    expect(await pageText(out, 1)).toContain('INHALT-2')
  })

  it('Duplizieren: eine Seite mehr, Formular bleibt, Datei bläht nicht auf', async () => {
    const before = await scan(await richDoc())
    const out = await duplicatePage(await richDoc(), 1)
    const s = await scan(out)
    expect(s.pages).toBe(4)
    expect(s.pageObjects).toBe(4)
    expect(s.fields.sort()).toEqual(['antrag.feld1', 'antrag.feld2', 'antrag.feld3'])
    // Nur Seite + ein paar Hilfsobjekte neu — keine Zweitkopie des ganzen Dokuments.
    expect(s.objects - before.objects).toBeLessThan(10)
    const { pageText } = await import('./__testkit__/kit')
    expect(await pageText(out, 2)).toContain('INHALT-2')
    expect(await pageText(out, 3)).toContain('INHALT-2')
  })

  it('Extrahieren: nur die gewählte Seite, kein Inhalt und keine Lesezeichen der anderen', async () => {
    const s = await scan(await extractPages(await richDoc(), [0]))
    expect(s.pages).toBe(1)
    expect(s.pageObjects).toBe(1)
    expect(s.fields).toEqual(['antrag.feld1'])
    expect(s.outlineTitles).toEqual(['Kapitel 1'])
    expect(s.contains('INHALT-2')).toBe(false)
    expect(s.contains('INHALT-3')).toBe(false)
    expect(s.contains('WERT-2')).toBe(false)
    expect(s.contains('Kapitel 3')).toBe(false)
  })

  it('Aufteilen: jede Datei enthält nur ihre Seite, das Original-Objekt bleibt benutzbar', async () => {
    const parts = await splitToSinglePages(await richDoc())
    expect(parts).toHaveLength(3)
    for (let i = 0; i < 3; i++) {
      const s = await scan(parts[i].bytes)
      expect(s.pages).toBe(1)
      expect(s.pageObjects).toBe(1)
      expect(s.fields).toEqual([`antrag.feld${i + 1}`])
      expect(s.contains(`INHALT-${i + 1}`)).toBe(true)
      for (let k = 0; k < 3; k++) if (k !== i) expect(s.contains(`INHALT-${k + 1}`)).toBe(false)
    }
  })

  it('Anfügen: Basis bleibt vollständig, angefügte Felder bleiben ausfüllbar, nichts doppelt', async () => {
    const out = await appendPdf(await richDoc(), await richDoc())
    const s = await scan(out)
    expect(s.pages).toBe(6)
    expect(s.pageObjects).toBe(6)
    expect(s.title).toBe('Titel')
    expect(s.outlineTitles).toEqual(['Kapitel 1', 'Kapitel 2', 'Kapitel 3'])
    // Basisfelder + die angefügten unter eindeutigem Namen.
    expect(s.fields.sort()).toEqual(['antrag.feld1', 'antrag.feld2', 'antrag.feld3', 'antrag_2.feld1', 'antrag_2.feld2', 'antrag_2.feld3'])
  })

  it('Anfügen: interne Links der angefügten Seiten zeigen auf die angefügten Seiten', async () => {
    const doc = await PDFDocument.load(await appendPdf(await createBlankPdf(1), await richDoc()))
    const pages = doc.getPages()
    const annots = pages[1].node.Annots()!
    let target: unknown = null
    for (let i = 0; i < annots.size(); i++) {
      const a = annots.lookup(i) as import('pdf-lib').PDFDict
      if (a.get(PDFName.of('Subtype')) === PDFName.of('Link')) target = (a.lookup(PDFName.of('Dest')) as import('pdf-lib').PDFArray).get(0)
    }
    expect(target).toBe(pages[3].ref)
  })

  it('Leerseite: übernimmt die sichtbare Größe der gedrehten Nachbarseite', async () => {
    const rotated = await rotatePages(await createBlankPdf(1), [0], 90)
    const doc = await PDFDocument.load(await insertBlankPage(rotated, 1))
    const p = doc.getPage(1)
    expect(Math.round(p.getWidth())).toBe(842)
    expect(Math.round(p.getHeight())).toBe(595)
  })
})
