import { describe, it, expect } from 'vitest'
import { createBlankPdf } from './sample'
import { readMetadata, writeMetadata, scrubMetadata } from './metadata'
import { richDoc, scan } from './__testkit__/kit'

describe('metadata', () => {
  it('writes then reads back', async () => {
    const out = await writeMetadata(await createBlankPdf(1), { title: 'Titel', author: 'Erika', keywords: 'a, b' })
    const m = await readMetadata(out)
    expect(m.title).toBe('Titel')
    expect(m.author).toBe('Erika')
  })

  it('scrub clears title and author', async () => {
    const filled = await writeMetadata(await createBlankPdf(1), { title: 'X', author: 'Y' })
    const m = await readMetadata(await scrubMetadata(filled))
    expect(m.title).toBe('')
    expect(m.author).toBe('')
  })
})

describe('Metadaten entfernen', () => {
  it('das Beispieldokument trägt den Autor an zwei Stellen (Info und XMP)', async () => {
    const s = await scan(await richDoc())
    expect(s.hasXmp).toBe(true)
    expect(s.contains('XMP-AUTOR')).toBe(true)
    expect(s.contains('INFO-AUTOR')).toBe(true)
  })

  it('entfernt Info UND XMP — vom Autor bleibt nichts in der Datei', async () => {
    const out = await scrubMetadata(await richDoc())
    const s = await scan(out)
    expect(s.hasXmp).toBe(false)
    expect(s.title).toBeNull()
    expect(s.author).toBeNull()
    expect(s.contains('XMP-AUTOR')).toBe(false)
    expect(s.contains('INFO-AUTOR')).toBe(false)
  })

  it('schreibt dabei keine neuen Angaben hinein (Programm, Datum)', async () => {
    const m = await readMetadata(await scrubMetadata(await richDoc()))
    expect(m.producer).toBe('')
    expect(m.creator).toBe('')
    expect(m.modDate).toBe('')
    expect(m.creationDate).toBe('')
  })

  it('lässt Seiten, Formular und Gliederung unberührt', async () => {
    const s = await scan(await scrubMetadata(await richDoc()))
    expect(s.pages).toBe(3)
    expect(s.fields.sort()).toEqual(['antrag.feld1', 'antrag.feld2', 'antrag.feld3'])
    expect(s.outlineTitles).toEqual(['Kapitel 1', 'Kapitel 2', 'Kapitel 3'])
    expect(s.contains('INHALT-2')).toBe(true)
  })

  it('Ändern der Angaben wirft den alten XMP-Block weg (sonst widersprächen sich beide)', async () => {
    const out = await writeMetadata(await richDoc(), { author: 'Neu' })
    const s = await scan(out)
    expect(s.author).toBe('Neu')
    expect(s.contains('XMP-AUTOR')).toBe(false)
    expect(s.contains('INFO-AUTOR')).toBe(false)
    expect(s.title).toBe('Titel')
  })

  it('bloßes Lesen und Speichern stempelt kein Programm in fremde Dateien', async () => {
    const before = await readMetadata(await richDoc())
    const after = await readMetadata(await writeMetadata(await richDoc(), {}))
    expect(after.producer).toBe(before.producer)
    expect(after.modDate).toBe(before.modDate)
  })
})
