import { describe, it, expect } from 'vitest'
import { applyRedaction, type Rasterizer } from './redact'
import { richDoc, scan, pageText } from './__testkit__/kit'
import type { Annotation } from '../annotations/types'

// Kleinstes gültiges JPEG (1×1 px) als Stellvertreter für die gerasterte Seite.
const JPG = Uint8Array.from(
  Buffer.from(
    '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=',
    'base64'
  )
)

const mark: Annotation = { id: 'r', page: 2, type: 'redact', x: 50, y: 50, w: 200, h: 40, color: '#000000', strokeWidth: 1 }

describe('Schwärzen', () => {
  it('ersetzt den Inhalt der Seite: Text, Feldwert und versteckte Kopien sind weg', async () => {
    const seen: number[] = []
    const raster: Rasterizer = async (i) => {
      seen.push(i)
      return { jpg: JPG, width: 595, height: 842 }
    }
    const out = await applyRedaction(await richDoc(), [mark], raster)
    const s = await scan(out)
    expect(seen).toEqual([1])
    expect(s.pages).toBe(3)
    expect(s.pageObjects).toBe(3)
    expect(s.contains('INHALT-2')).toBe(false)
    expect(s.contains('WERT-2')).toBe(false)
    expect(await pageText(out, 2)).toBe('')
  })

  it('lässt die anderen Seiten samt Formular und Gliederung in Ruhe', async () => {
    const out = await applyRedaction(await richDoc(), [mark], async () => ({ jpg: JPG, width: 595, height: 842 }))
    const s = await scan(out)
    expect(s.fields.sort()).toEqual(['antrag.feld1', 'antrag.feld3'])
    expect(s.outlineTitles).toEqual(['Kapitel 1', 'Kapitel 2', 'Kapitel 3'])
    expect(await pageText(out, 1)).toContain('INHALT-1')
    expect(await pageText(out, 3)).toContain('INHALT-3')
  })

  it('bricht ab, statt eine Seite ungeschwärzt durchzulassen, wenn das Rastern scheitert', async () => {
    const failing: Rasterizer = async () => {
      throw new Error('kein Canvas')
    }
    await expect(applyRedaction(await richDoc(), [mark], failing)).rejects.toThrow('kein Canvas')
  })
})
