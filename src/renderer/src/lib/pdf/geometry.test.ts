import { describe, it, expect } from 'vitest'
import { PDFDocument, StandardFonts, degrees } from 'pdf-lib'
import { flattenAnnotations } from './flatten'
import { addHeaderFooter } from './decorate'
import { cropPages } from './crop'
import { readFieldLayout } from './forms'
import { pageGeometry, userRectToView, viewRectToUser } from './geometry'
import { shownAt } from './__testkit__/kit'
import type { Annotation, BoxAnnotation } from '../annotations/types'

async function page(mut: (d: PDFDocument) => void = () => undefined): Promise<Uint8Array> {
  const d = await PDFDocument.create()
  const f = await d.embedFont(StandardFonts.Helvetica)
  d.addPage([595, 842]).drawText('Inhalt', { x: 60, y: 780, size: 18, font: f })
  mut(d)
  return d.save()
}

const VARIANTS: Record<string, (d: PDFDocument) => void> = {
  'normal': () => undefined,
  'gedreht 90°': (d) => d.getPage(0).setRotation(degrees(90)),
  'gedreht 180°': (d) => d.getPage(0).setRotation(degrees(180)),
  'gedreht 270°': (d) => d.getPage(0).setRotation(degrees(270)),
  'CropBox mit Versatz': (d) => d.getPage(0).setCropBox(50, 100, 400, 600),
  'MediaBox mit Versatz': (d) => d.getPage(0).setMediaBox(30, 40, 595, 842),
  'gedreht 90° + CropBox': (d) => {
    d.getPage(0).setCropBox(50, 100, 400, 600)
    d.getPage(0).setRotation(degrees(90))
  }
}

// Text bei (100, 200) oben links, 20 pt: die Grundlinie liegt 0,9465 em unter der Oberkante.
const text: Annotation = { id: 'a', type: 'text', page: 1, x: 100, y: 200, text: 'MARKE', fontSize: 20, color: '#ff0000' }
const BASELINE_Y = 200 + 0.9465 * 20

describe('Einbrennen landet dort, wo es am Bildschirm steht', () => {
  for (const [name, mut] of Object.entries(VARIANTS)) {
    it(name, async () => {
      const at = await shownAt(await flattenAnnotations(await page(mut), [text]), 1, 'MARKE')
      expect(at).not.toBeNull()
      expect(at!.x).toBeCloseTo(100, 0)
      expect(at!.y).toBeCloseTo(BASELINE_Y, 0)
    })
  }

  it('ohne zeichenbare Annotationen bleiben die Bytes unverändert', async () => {
    const bytes = await page()
    const crop: Annotation = { id: 'c', page: 1, type: 'crop', x: 0, y: 0, w: 10, h: 10, color: '#000', strokeWidth: 1 }
    expect(await flattenAnnotations(bytes, [])).toBe(bytes)
    expect(await flattenAnnotations(bytes, [crop])).toBe(bytes)
  })
})

describe('Kopf-/Fußzeile auf gedrehten Seiten', () => {
  it('steht oben bzw. unten in der Anzeige', async () => {
    const out = await addHeaderFooter(await page(VARIANTS['gedreht 90°']), { header: 'KOPF', footer: 'FUSS' })
    // Angezeigte Seite ist 842 × 595.
    const head = await shownAt(out, 1, 'KOPF')
    const foot = await shownAt(out, 1, 'FUSS')
    expect(head!.y).toBeCloseTo(26, 0)
    expect(foot!.y).toBeCloseTo(595 - 14, 0)
    expect(head!.x).toBeGreaterThan(380)
    expect(head!.x).toBeLessThan(421)
  })
})

describe('Zuschneiden', () => {
  const crop = (over: Partial<BoxAnnotation> = {}): BoxAnnotation => ({ id: 'c', page: 1, type: 'crop', x: 50, y: 60, w: 200, h: 300, color: '#3b82f6', strokeWidth: 1, ...over })

  it('der sichtbare Ausschnitt entspricht dem Rahmen — auch gedreht', async () => {
    for (const name of ['normal', 'gedreht 90°', 'gedreht 180°', 'gedreht 270°', 'CropBox mit Versatz']) {
      // Text genau in die linke obere Ecke des Rahmens setzen …
      const marked = await flattenAnnotations(await page(VARIANTS[name]), [{ ...text, x: 50, y: 60 }])
      const { bytes, offsets } = await cropPages(marked, [crop()])
      const g = pageGeometry((await PDFDocument.load(bytes)).getPage(0))
      expect([Math.round(g.width), Math.round(g.height)], name).toEqual([200, 300])
      expect(offsets.get(1), name).toEqual({ x: 50, y: 60 })
      // … dann steht er nach dem Zuschneiden in der Ecke der neuen Seite.
      const at = await shownAt(bytes, 1, 'MARKE')
      expect(at!.x, name).toBeCloseTo(0, 0)
      expect(at!.y, name).toBeCloseTo(0.9465 * 20, 0)
    }
  })

  it('zweimal zuschneiden rechnet vom bereits beschnittenen Ausschnitt aus', async () => {
    const once = (await cropPages(await page(), [crop()])).bytes
    const twice = (await cropPages(once, [crop({ x: 10, y: 20, w: 100, h: 100 })])).bytes
    const cb = (await PDFDocument.load(twice)).getPage(0).getCropBox()
    expect([Math.round(cb.x), Math.round(cb.y), Math.round(cb.width), Math.round(cb.height)]).toEqual([60, 842 - 60 - 20 - 100, 100, 100])
  })
})

describe('Umrechnung', () => {
  it('Hin- und Rückweg heben sich auf', async () => {
    for (const mut of Object.values(VARIANTS)) {
      const g = pageGeometry((await PDFDocument.load(await page(mut))).getPage(0))
      const r = { x: 37, y: 91, w: 120, h: 45 }
      const back = userRectToView(g, viewRectToUser(g, r))
      expect(back.x).toBeCloseTo(r.x, 6)
      expect(back.y).toBeCloseTo(r.y, 6)
      expect(back.w).toBeCloseTo(r.w, 6)
      expect(back.h).toBeCloseTo(r.h, 6)
    }
  })

  it('Formularfeld-Positionen kommen in Ansichts-Koordinaten (gedrehte Seite)', async () => {
    const d = await PDFDocument.create()
    const p = d.addPage([595, 842])
    d.getForm().createTextField('f').addToPage(p, { x: 60, y: 700, width: 200, height: 22, borderWidth: 0 })
    p.setRotation(degrees(90))
    const [f] = await readFieldLayout(await d.save())
    // Nutzerraum (60, 700, 200×22) → Anzeige 842×595: x = y_user, y = x_user.
    expect(f.widgets[0]).toEqual({ page: 1, x: 700, y: 60, w: 22, h: 200 })
  })
})
