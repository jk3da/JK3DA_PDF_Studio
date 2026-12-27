import { describe, it, expect, beforeEach } from 'vitest'
import { PDFDocument } from 'pdf-lib'
import { usePdfStore } from '../state/store'
import { applyToDocument, arrangeDocument, changeDocument, remapToOrder, rotateBox } from './applyOp'
import { pageOps } from './pageOps'
import { applyCropToDoc } from './crop'
import { createBlankPdf } from './sample'
import { rotatePages } from './pages'
import { pageText, richDoc, scan } from './__testkit__/kit'
import type { Annotation, BoxAnnotation } from '../annotations/types'

const st = (): ReturnType<typeof usePdfStore.getState> => usePdfStore.getState()
const rect = (id: string, page: number): Annotation => ({ id, page, type: 'rect', x: 10, y: 20, w: 100, h: 50, color: '#000', strokeWidth: 2 })
const mark = (id: string, page: number, type: 'redact' | 'crop' = 'redact'): BoxAnnotation => ({ id, page, type, x: 10, y: 20, w: 100, h: 50, color: '#000', strokeWidth: 1 })
const pageCount = async (b: Uint8Array): Promise<number> => (await PDFDocument.load(b)).getPageCount()
const angle = async (b: Uint8Array, i = 0): Promise<number> => (await PDFDocument.load(b)).getPage(i).getRotation().angle
const tick = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms))

beforeEach(() => {
  st().closeAllTabs()
})

describe('Annotationen wandern mit ihren Seiten', () => {
  const list = [rect('a', 1), rect('b', 2), rect('c', 3)]

  it('Löschen: Annotationen der Seite verschwinden, die dahinter rücken auf', () => {
    expect(remapToOrder(list, [0, 2]).map((a) => [a.id, a.page])).toEqual([['a', 1], ['c', 2]])
  })

  it('Verschieben: jede Annotation bleibt auf ihrer Seite', () => {
    expect(remapToOrder(list, [2, 0, 1]).map((a) => [a.id, a.page])).toEqual([['a', 2], ['b', 3], ['c', 1]])
  })

  it('Duplizieren: die Kopie der Seite bekommt eigene Annotationen', () => {
    const out = remapToOrder(list, [0, 1, 1, 2])
    expect(out.map((a) => a.page)).toEqual([1, 2, 3, 4])
    expect(new Set(out.map((a) => a.id)).size).toBe(4)
  })

  it('unveränderte Annotationen bleiben dieselben Objekte', () => {
    expect(remapToOrder(list, [0, 1, 2])[1]).toBe(list[1])
  })
})

describe('Marken drehen mit der Seite', () => {
  const b = { x: 10, y: 20, w: 100, h: 50 }

  it('90° im Uhrzeigersinn auf A4', () => {
    expect(rotateBox(b, 90, 595, 842)).toEqual({ x: 842 - 70, y: 10, w: 50, h: 100 })
  })

  it('180° und 270° (= −90°)', () => {
    expect(rotateBox(b, 180, 595, 842)).toEqual({ x: 595 - 110, y: 842 - 70, w: 100, h: 50 })
    expect(rotateBox(b, -90, 595, 842)).toEqual(rotateBox(b, 270, 595, 842))
    expect(rotateBox(b, 270, 595, 842)).toEqual({ x: 20, y: 595 - 110, w: 50, h: 100 })
  })

  it('viermal 90° ergibt wieder die Ausgangslage', () => {
    let r = b
    let [w, h] = [595, 842]
    for (let i = 0; i < 4; i++) {
      r = rotateBox(r, 90, w, h)
      ;[w, h] = [h, w]
    }
    expect(r).toEqual(b)
  })
})

describe('Dokument-Vorgänge', () => {
  it('sind ein Rückgängig-Schritt und markieren das Dokument als geändert', async () => {
    const start = await createBlankPdf(3)
    st().setDocument(start, 'a.pdf', 'C:/a.pdf')
    expect(await pageOps.remove(1)).toBe(true)
    expect(await pageCount(st().bytes!)).toBe(2)
    expect(st().dirty).toBe(true)
    expect(st().status).toBe('Seite löschen ✓')
    st().undo()
    expect(st().bytes).toBe(start)
  })

  it('schnell hintereinander ausgelöst laufen sie nacheinander — keiner überschreibt den anderen', async () => {
    st().setDocument(await createBlankPdf(2), 'a.pdf', 'C:/a.pdf')
    const all = await Promise.all([pageOps.rotate(0, 90), pageOps.rotate(0, 90), pageOps.rotate(0, 90)])
    expect(all).toEqual([true, true, true])
    expect(await angle(st().bytes!)).toBe(270)
    expect(st().past).toHaveLength(3)
  })

  it('rechnen mit der wirklichen Seitenzahl, nicht mit der zuletzt angezeigten', async () => {
    st().setDocument(await createBlankPdf(3), 'a.pdf', 'C:/a.pdf')
    st().setNumPages(3)
    // Die Anzeige hat noch nicht neu geladen (numPages bleibt 3), trotzdem stimmt jede Aktion.
    const res = await Promise.all([pageOps.remove(0), pageOps.remove(0), pageOps.remove(0), pageOps.duplicate(0)])
    expect(res).toEqual([true, true, false, true])
    expect(await pageCount(st().bytes!)).toBe(2)
  })

  it('die letzte Seite lässt sich nicht löschen', async () => {
    st().setDocument(await createBlankPdf(1), 'a.pdf', 'C:/a.pdf')
    expect(await pageOps.remove(0)).toBe(false)
    expect(st().status).toBe('Die letzte Seite kann nicht gelöscht werden.')
    expect(st().past).toHaveLength(0)
    expect(st().dirty).toBe(false)
  })

  it('veraltete Seitenangaben richten nichts an', async () => {
    const start = await createBlankPdf(2)
    st().setDocument(start, 'a.pdf', 'C:/a.pdf')
    expect(await pageOps.remove(7)).toBe(false)
    expect(await pageOps.move(0, 9)).toBe(false)
    expect(await pageOps.reorder([0, 0])).toBe(false)
    expect(st().bytes).toBe(start)
  })

  it('Fehler ändern nichts am Dokument und werden gemeldet', async () => {
    const start = await createBlankPdf(1)
    st().setDocument(start, 'a.pdf', 'C:/a.pdf')
    const ok = await applyToDocument('Test', async () => {
      throw new Error('kaputt')
    })
    expect(ok).toBe(false)
    expect(st().bytes).toBe(start)
    expect(st().status).toBe('Fehler: kaputt')
    // Danach geht es normal weiter.
    expect(await pageOps.rotate(0, 90)).toBe(true)
  })
})

describe('Vorgänge gehören ihrem Tab', () => {
  it('das Ergebnis landet im Ausgangs-Tab, auch wenn inzwischen ein anderer offen ist', async () => {
    const a = await createBlankPdf(3)
    const b = await createBlankPdf(5)
    st().setDocument(a, 'a.pdf', 'C:/a.pdf')
    const tabA = st().activeTabId as string
    let release: () => void = () => undefined
    const gate = new Promise<void>((r) => (release = r))
    const running = applyToDocument('Lang', async (bytes) => {
      await gate
      return rotatePages(bytes, 'all', 90)
    })
    await tick()
    st().setDocument(b, 'b.pdf', 'C:/b.pdf') // Nutzer wechselt den Tab
    release()
    expect(await running).toBe(true)
    expect(st().bytes).toBe(b) // sichtbarer Tab unberührt
    expect(st().dirty).toBe(false)
    expect(await angle(st().tabDoc(tabA)!.bytes)).toBe(90)
  })

  it('wird das Dokument währenddessen geändert, verfällt das Ergebnis — nichts geht verloren', async () => {
    st().setDocument(await createBlankPdf(1), 'a.pdf', 'C:/a.pdf')
    let release: () => void = () => undefined
    const gate = new Promise<void>((r) => (release = r))
    const running = changeDocument('Lang', async ({ bytes }) => {
      await gate
      return { bytes: await rotatePages(bytes, 'all', 90), annotations: [] }
    })
    await tick()
    st().addAnnotation(rect('neu', 1))
    release()
    expect(await running).toBe(false)
    expect(st().annotations.map((x) => x.id)).toEqual(['neu'])
    expect(await angle(st().bytes!)).toBe(0)
    expect(st().status).toContain('verworfen')
  })

  it('lässt der Vorgang die Anmerkungen stehen, darf man währenddessen weiter anmerken', async () => {
    st().setDocument(await createBlankPdf(1), 'a.pdf', 'C:/a.pdf')
    let release: () => void = () => undefined
    const gate = new Promise<void>((r) => (release = r))
    // Wie die Texterkennung: ändert nur das Dokument, liefert keine Anmerkungen zurück.
    const running = changeDocument('Lang', async ({ bytes }) => {
      await gate
      return { bytes: await rotatePages(bytes, 'all', 90) }
    })
    await tick()
    st().addAnnotation(rect('neu', 1))
    release()
    expect(await running).toBe(true)
    expect(st().annotations.map((x) => x.id)).toEqual(['neu'])
    expect(await angle(st().bytes!)).toBe(90)
    // Ein Schritt zurück nimmt nur den Vorgang zurück, die Anmerkung bleibt.
    st().undo()
    expect(await angle(st().bytes!)).toBe(0)
    expect(st().annotations.map((x) => x.id)).toEqual(['neu'])
  })

  it('wird aber das Dokument selbst währenddessen geändert, verfällt auch so ein Ergebnis', async () => {
    st().setDocument(await createBlankPdf(2), 'a.pdf', 'C:/a.pdf')
    let release: () => void = () => undefined
    const gate = new Promise<void>((r) => (release = r))
    const running = changeDocument('Lang', async ({ bytes }) => {
      await gate
      return { bytes: await rotatePages(bytes, 'all', 90) }
    })
    await tick()
    const other = await createBlankPdf(5)
    st().commitBytes(other)
    release()
    expect(await running).toBe(false)
    expect(st().bytes).toBe(other)
    expect(st().status).toContain('verworfen')
  })

  it('ein abgebrochener Vorgang lässt keine "läuft"-Meldung stehen', async () => {
    const start = await createBlankPdf(1)
    st().setDocument(start, 'a.pdf', 'C:/a.pdf')
    expect(await changeDocument('Lang', async () => null)).toBe(false)
    expect(st().status).toBe('Bereit')
    expect(st().bytes).toBe(start)
    expect(st().past).toHaveLength(0)
  })

  it('verschiedene Tabs warten nicht aufeinander', async () => {
    st().setDocument(await createBlankPdf(1), 'a.pdf', 'C:/a.pdf')
    let release: () => void = () => undefined
    const gate = new Promise<void>((r) => (release = r))
    const slow = applyToDocument('Lang', async (bytes) => {
      await gate
      return bytes
    })
    await tick()
    st().setDocument(await createBlankPdf(2), 'b.pdf', 'C:/b.pdf')
    expect(await pageOps.rotate(0, 90)).toBe(true) // läuft sofort, obwohl Tab A noch arbeitet
    expect(await angle(st().bytes!)).toBe(90)
    release()
    await slow
  })
})

describe('was mit Annotationen geschieht', () => {
  it('Löschen/Verschieben: sie bleiben editierbar und folgen ihrer Seite', async () => {
    st().setDocument(await createBlankPdf(3), 'a.pdf', 'C:/a.pdf')
    st().addAnnotations([rect('a', 1), rect('b', 2), rect('c', 3)])
    await pageOps.remove(1)
    expect(st().annotations.map((a) => [a.id, a.page])).toEqual([['a', 1], ['c', 2]])
    await pageOps.move(0, 1)
    expect(st().annotations.map((a) => [a.id, a.page])).toEqual([['a', 2], ['c', 1]])
    st().undo()
    st().undo()
    expect(st().annotations.map((a) => [a.id, a.page])).toEqual([['a', 1], ['b', 2], ['c', 3]])
    expect(await pageCount(st().bytes!)).toBe(3)
  })

  it('Leerseite: Annotationen dahinter rücken eine Seite weiter', async () => {
    st().setDocument(await createBlankPdf(2), 'a.pdf', 'C:/a.pdf')
    st().addAnnotations([rect('a', 1), rect('b', 2)])
    await pageOps.insertBlankAfter(0)
    expect(st().annotations.map((a) => [a.id, a.page])).toEqual([['a', 1], ['b', 3]])
  })

  it('Drehen: Zeichnungen der Seite werden eingebrannt, Schwärzmarken drehen mit, andere Seiten bleiben', async () => {
    st().setDocument(await createBlankPdf(2), 'a.pdf', 'C:/a.pdf')
    const text: Annotation = { id: 't', type: 'text', page: 1, x: 60, y: 80, text: 'FEST', fontSize: 14, color: '#000000' }
    st().addAnnotations([text, mark('m', 1), rect('andere', 2)])
    await pageOps.rotate(0, 90)
    expect(st().annotations.map((a) => a.id).sort()).toEqual(['andere', 'm'])
    const m = st().annotations.find((a) => a.id === 'm') as BoxAnnotation
    // A4 hochkant (595,28 × 841,89) → Marke (10,20,100×50) liegt nach 90° bei x = 841,89 − 70.
    expect(Math.round(m.x)).toBe(772)
    expect([m.y, m.w, m.h]).toEqual([10, 50, 100])
    expect(await pageText(st().bytes!, 1)).toContain('FEST')
  })

  it('Wasserzeichen & Co.: nichts wird eingebrannt', async () => {
    st().setDocument(await createBlankPdf(1), 'a.pdf', 'C:/a.pdf')
    st().addAnnotation(rect('a', 1))
    const before = st().annotations
    await applyToDocument('Wasserzeichen', async (b) => rotatePages(b, 'all', 0), { kind: 'keep' })
    expect(st().annotations).toBe(before)
  })

  it('Standard (OCR, Komprimieren): alles wird eingebrannt, nur Schwärz- und Schnittmarken bleiben', async () => {
    st().setDocument(await createBlankPdf(1), 'a.pdf', 'C:/a.pdf')
    st().addAnnotations([rect('a', 1), mark('m', 1), mark('c', 1, 'crop')])
    await applyToDocument('Neu erzeugen', async (b) => b)
    expect(st().annotations.map((a) => a.id)).toEqual(['m', 'c'])
  })

  it('Zuschneiden: der Rahmen verschwindet, andere Annotationen rücken an den neuen Ursprung', async () => {
    st().setDocument(await createBlankPdf(1), 'a.pdf', 'C:/a.pdf')
    st().addAnnotations([rect('a', 1), { ...mark('c', 1, 'crop'), x: 5, y: 8, w: 300, h: 400 }])
    expect(await applyCropToDoc()).toBe(true)
    const a = st().annotations[0] as BoxAnnotation
    expect(st().annotations).toHaveLength(1)
    expect([a.x, a.y]).toEqual([5, 12])
    st().undo()
    expect(st().annotations).toHaveLength(2)
  })

  it('Zuschneiden ohne Rahmen ändert nichts', async () => {
    st().setDocument(await createBlankPdf(1), 'a.pdf', 'C:/a.pdf')
    expect(await applyCropToDoc()).toBe(false)
    expect(st().past).toHaveLength(0)
  })
})

describe('Seitenaktionen am echten Dokument', () => {
  it('Löschen über die Oberfläche lässt Formular und Gliederung der übrigen Seiten stehen', async () => {
    st().setDocument(await richDoc(), 'a.pdf', 'C:/a.pdf')
    await arrangeDocument('Seite löschen', (n) => Array.from({ length: n }, (_, i) => i).filter((i) => i !== 1))
    const s = await scan(st().bytes!)
    expect(s.pages).toBe(2)
    expect(s.fields.sort()).toEqual(['antrag.feld1', 'antrag.feld3'])
    expect(s.outlineTitles).toEqual(['Kapitel 1', 'Kapitel 3'])
    expect(s.contains('INHALT-2')).toBe(false)
  })
})
