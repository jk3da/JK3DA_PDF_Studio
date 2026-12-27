import { describe, it, expect, beforeEach } from 'vitest'
import { usePdfStore } from './store'
import type { Annotation } from '../annotations/types'

const rect = (id: string): Annotation => ({ id, page: 1, type: 'rect', x: 0, y: 0, w: 10, h: 10, color: '#000', strokeWidth: 2 })

beforeEach(() => {
  usePdfStore.getState().closeAllTabs()
  usePdfStore.setState({ annotations: [], past: [], future: [], selectedId: null })
})

describe('store: annotations', () => {
  it('adds, selects and removes', () => {
    usePdfStore.getState().addAnnotation(rect('a'))
    expect(usePdfStore.getState().annotations).toHaveLength(1)
    expect(usePdfStore.getState().selectedId).toBe('a')
    usePdfStore.getState().removeAnnotation('a')
    expect(usePdfStore.getState().annotations).toHaveLength(0)
    expect(usePdfStore.getState().selectedId).toBeNull()
  })

  it('undo/redo restore counts', () => {
    usePdfStore.getState().addAnnotation(rect('a'))
    usePdfStore.getState().addAnnotation(rect('b'))
    expect(usePdfStore.getState().annotations).toHaveLength(2)
    usePdfStore.getState().undo()
    expect(usePdfStore.getState().annotations).toHaveLength(1)
    usePdfStore.getState().redo()
    expect(usePdfStore.getState().annotations).toHaveLength(2)
  })

  it('duplicate offsets by 12 and selects the copy', () => {
    usePdfStore.getState().addAnnotation(rect('a'))
    usePdfStore.getState().duplicateAnnotation('a')
    const st = usePdfStore.getState()
    expect(st.annotations).toHaveLength(2)
    expect(st.selectedId).not.toBe('a')
    const copy = st.annotations[1]
    expect(copy.type === 'rect' && copy.x).toBe(12)
  })

  it('bringToFront / sendToBack reorder', () => {
    usePdfStore.getState().addAnnotation(rect('a'))
    usePdfStore.getState().addAnnotation(rect('b'))
    usePdfStore.getState().bringToFront('a')
    expect(usePdfStore.getState().annotations.map((a) => a.id)).toEqual(['b', 'a'])
    usePdfStore.getState().sendToBack('a')
    expect(usePdfStore.getState().annotations.map((a) => a.id)).toEqual(['a', 'b'])
  })

  it('updateAnnotation merges a patch', () => {
    usePdfStore.getState().addAnnotation(rect('a'))
    usePdfStore.getState().updateAnnotation('a', { color: '#fff' })
    expect((usePdfStore.getState().annotations[0] as { color: string }).color).toBe('#fff')
  })

  it('addAnnotations adds many with a single history entry', () => {
    usePdfStore.getState().addAnnotations([rect('a'), rect('b'), rect('c')])
    expect(usePdfStore.getState().annotations).toHaveLength(3)
    usePdfStore.getState().undo()
    expect(usePdfStore.getState().annotations).toHaveLength(0)
  })

  it('shallow history snapshots are safe: updates never leak into past states', () => {
    // Bewegungs-Muster wie im Canvas: beginHistory + updateAnnotation.
    usePdfStore.getState().addAnnotation(rect('a'))
    usePdfStore.getState().beginHistory()
    usePdfStore.getState().updateAnnotation('a', { x: 50 })
    expect((usePdfStore.getState().annotations[0] as { x: number }).x).toBe(50)
    usePdfStore.getState().undo()
    expect((usePdfStore.getState().annotations[0] as { x: number }).x).toBe(0)
  })
})

describe('store: zoom + document', () => {
  it('clamps zoom to [0.25, 4]', () => {
    usePdfStore.getState().setZoom(100)
    expect(usePdfStore.getState().zoom).toBe(4)
    usePdfStore.getState().setZoom(0.01)
    expect(usePdfStore.getState().zoom).toBe(0.25)
  })

  it('setDocument clears annotations, history and marks clean', () => {
    usePdfStore.getState().addAnnotation(rect('a'))
    usePdfStore.getState().setDocument(new Uint8Array([1, 2, 3]), 'x.pdf')
    const st = usePdfStore.getState()
    expect(st.annotations).toHaveLength(0)
    expect(st.past).toHaveLength(0)
    expect(st.future).toHaveLength(0)
    expect(st.name).toBe('x.pdf')
    expect(st.dirty).toBe(false)
  })

  it('setStyle clamps opacity to [0,1] and keeps tool kinds separate', () => {
    const st = usePdfStore.getState()
    st.setStyle('shape', { opacity: 5, color: '#123456' })
    expect(usePdfStore.getState().styles.shape.opacity).toBe(1)
    st.setStyle('shape', { opacity: -1 })
    expect(usePdfStore.getState().styles.shape.opacity).toBe(0)
    expect(usePdfStore.getState().styles.text.color).not.toBe('#123456')
  })

  it('patchAnnotation is undoable and coalesces quick changes (slider drag)', () => {
    const st = usePdfStore.getState()
    st.addAnnotation(rect('a'))
    const before = usePdfStore.getState().past.length
    st.patchAnnotation('a', { opacity: 0.8 } as Partial<Annotation>)
    st.patchAnnotation('a', { opacity: 0.5 } as Partial<Annotation>)
    st.patchAnnotation('a', { opacity: 0.3 } as Partial<Annotation>)
    expect(usePdfStore.getState().past.length).toBe(before + 1)
    usePdfStore.getState().undo()
    const a = usePdfStore.getState().annotations.find((x) => x.id === 'a') as { opacity?: number }
    expect(a.opacity).toBeUndefined()
  })

  it('patchAnnotation with undefined removes the field (e.g. fill: none)', () => {
    const st = usePdfStore.getState()
    st.addAnnotation({ ...rect('f'), fill: '#ff0000' } as Annotation)
    st.patchAnnotation('f', { fill: undefined } as Partial<Annotation>)
    expect('fill' in usePdfStore.getState().annotations[0]).toBe(false)
  })

  it('discardAnnotation removes a fresh empty text without leaving an undo step', () => {
    const st = usePdfStore.getState()
    st.addAnnotation(rect('keep'))
    const past = usePdfStore.getState().past.length
    st.addAnnotation({ id: 't', page: 1, type: 'text', x: 0, y: 0, text: '', color: '#000', fontSize: 12 })
    st.setEditingId('t')
    st.discardAnnotation('t')
    const s = usePdfStore.getState()
    expect(s.annotations.map((a) => a.id)).toEqual(['keep'])
    expect(s.past.length).toBe(past)
    expect(s.editingId).toBeNull()
  })

  it('copy/paste and cut work on the current page', () => {
    const st = usePdfStore.getState()
    usePdfStore.setState({ bytes: new Uint8Array([1]), currentPage: 1 })
    st.addAnnotation(rect('c'))
    st.copyAnnotation('c')
    expect(st.pasteAnnotation()).toBe(true)
    const s = usePdfStore.getState()
    expect(s.annotations).toHaveLength(2)
    expect((s.annotations[1] as { x: number }).x).toBe(12)
    usePdfStore.setState({ currentPage: 2 })
    usePdfStore.getState().pasteAnnotation()
    expect(usePdfStore.getState().annotations[2].page).toBe(2)
    usePdfStore.getState().cutAnnotation('c')
    expect(usePdfStore.getState().annotations.some((a) => a.id === 'c')).toBe(false)
  })
})

describe('store: tabs', () => {
  const b = (n: number): Uint8Array => new Uint8Array([n])

  it('opens each document in its own tab and keeps annotations per tab', () => {
    const st = usePdfStore.getState
    st().setDocument(b(1), 'a.pdf', 'C:/a.pdf')
    st().addAnnotation(rect('in-a'))
    const tabA = st().activeTabId!
    st().setDocument(b(2), 'b.pdf', 'C:/b.pdf')
    expect(st().tabs).toHaveLength(2)
    expect(st().name).toBe('b.pdf')
    expect(st().annotations).toHaveLength(0)
    st().switchTab(tabA)
    expect(st().name).toBe('a.pdf')
    expect(st().annotations.map((a) => a.id)).toEqual(['in-a'])
    expect(st().dirty).toBe(true)
    // Undo-Verlauf reist mit
    st().undo()
    expect(st().annotations).toHaveLength(0)
  })

  it('switches to an already open file instead of opening it twice', () => {
    const st = usePdfStore.getState
    st().setDocument(b(1), 'a.pdf', 'C:/a.pdf')
    const tabA = st().activeTabId
    st().setDocument(b(2), 'b.pdf', 'C:/b.pdf')
    st().setDocument(b(1), 'a.pdf', 'C:/a.pdf')
    expect(st().tabs).toHaveLength(2)
    expect(st().activeTabId).toBe(tabA)
  })

  it('replaces an untouched welcome tab', () => {
    const st = usePdfStore.getState
    st().setDocument(b(0), 'Willkommen.pdf')
    st().setDocument(b(1), 'a.pdf', 'C:/a.pdf')
    expect(st().tabs).toHaveLength(1)
    expect(st().name).toBe('a.pdf')
  })

  it('closing the active tab activates a neighbour; last close empties', () => {
    const st = usePdfStore.getState
    st().setDocument(b(1), 'a.pdf', 'C:/a.pdf')
    st().setDocument(b(2), 'b.pdf', 'C:/b.pdf')
    st().setDocument(b(3), 'c.pdf', 'C:/c.pdf')
    const tabB = st().tabs[1].id
    st().switchTab(tabB)
    st().closeTab(tabB)
    expect(st().name).toBe('c.pdf')
    st().closeDocument()
    expect(st().name).toBe('a.pdf')
    st().closeDocument()
    expect(st().bytes).toBeNull()
    expect(st().tabs).toHaveLength(0)
  })

  it('anyDirty sees unsaved changes in background tabs', () => {
    const st = usePdfStore.getState
    st().setDocument(b(1), 'a.pdf', 'C:/a.pdf')
    st().addAnnotation(rect('x'))
    st().setDocument(b(2), 'b.pdf', 'C:/b.pdf')
    expect(st().dirty).toBe(false)
    expect(st().anyDirty()).toBe(true)
  })
})

describe('store: Dokument-Änderungen sind rückgängig machbar', () => {
  const B0 = new Uint8Array([0])
  const B1 = new Uint8Array([1])
  const B2 = new Uint8Array([2])
  const st = (): ReturnType<typeof usePdfStore.getState> => usePdfStore.getState()

  it('commitBytes ersetzt das Dokument, behält Annotationen und markiert als geändert', () => {
    st().setDocument(B0, 'a.pdf', 'C:/a.pdf')
    st().addAnnotation(rect('a'))
    st().setDirty(false)
    expect(st().commitBytes(B1)).toBe(true)
    expect(st().bytes).toBe(B1)
    expect(st().annotations.map((a) => a.id)).toEqual(['a'])
    expect(st().dirty).toBe(true)
  })

  it('Strg+Z holt das vorige Dokument samt Annotationen zurück, Strg+Y stellt wieder her', () => {
    st().setDocument(B0, 'a.pdf', 'C:/a.pdf')
    st().addAnnotation(rect('a'))
    st().commitBytes(B1, { annotations: [] })
    expect(st().annotations).toHaveLength(0)
    st().undo()
    expect(st().bytes).toBe(B0)
    expect(st().annotations.map((a) => a.id)).toEqual(['a'])
    st().redo()
    expect(st().bytes).toBe(B1)
    expect(st().annotations).toHaveLength(0)
    st().undo()
    expect(st().bytes).toBe(B0)
  })

  it('gemischte Schritte laufen in der richtigen Reihenfolge zurück', () => {
    st().setDocument(B0, 'a.pdf', 'C:/a.pdf')
    st().commitBytes(B1)
    st().addAnnotation(rect('a'))
    st().commitBytes(B2)
    st().undo() // B2 → B1
    expect(st().bytes).toBe(B1)
    expect(st().annotations).toHaveLength(1)
    st().undo() // Annotation weg, Dokument bleibt
    expect(st().bytes).toBe(B1)
    expect(st().annotations).toHaveLength(0)
    st().undo() // B1 → B0
    expect(st().bytes).toBe(B0)
    st().redo()
    st().redo()
    st().redo()
    expect(st().bytes).toBe(B2)
    expect(st().annotations).toHaveLength(1)
  })

  it('reine Annotations-Schritte fassen das Dokument nicht an', () => {
    st().setDocument(B0, 'a.pdf', 'C:/a.pdf')
    st().addAnnotation(rect('a'))
    st().undo()
    expect(st().bytes).toBe(B0)
    expect(st().doc).toBeNull()
  })

  it('expect: ein überholtes Ergebnis wird nicht übernommen', () => {
    st().setDocument(B0, 'a.pdf', 'C:/a.pdf')
    const seen = { bytes: B0, annotations: st().annotations }
    st().addAnnotation(rect('a'))
    expect(st().commitBytes(B1, { expect: seen })).toBe(false)
    expect(st().bytes).toBe(B0)
    expect(st().annotations).toHaveLength(1)
  })

  it('tabId: das Ergebnis landet im Tab, in dem der Vorgang begann — auch wenn ein anderer offen ist', () => {
    st().setDocument(B0, 'a.pdf', 'C:/a.pdf')
    const tabA = st().activeTabId as string
    st().addAnnotation(rect('a'))
    st().setDocument(B2, 'b.pdf', 'C:/b.pdf')
    expect(st().commitBytes(B1, { tabId: tabA, annotations: [] })).toBe(true)
    // Der sichtbare Tab ist unberührt …
    expect(st().bytes).toBe(B2)
    expect(st().dirty).toBe(false)
    // … Tab A hat das Ergebnis und lässt es sich zurücknehmen.
    expect(st().tabDoc(tabA)).toEqual({ bytes: B1, annotations: [] })
    st().switchTab(tabA)
    expect(st().bytes).toBe(B1)
    expect(st().dirty).toBe(true)
    st().undo()
    expect(st().bytes).toBe(B0)
    expect(st().annotations.map((a) => a.id)).toEqual(['a'])
  })

  it('ein geschlossener Tab nimmt nichts mehr an', () => {
    st().setDocument(B0, 'a.pdf', 'C:/a.pdf')
    const tabA = st().activeTabId as string
    st().setDocument(B2, 'b.pdf', 'C:/b.pdf')
    st().closeTab(tabA)
    expect(st().commitBytes(B1, { tabId: tabA })).toBe(false)
    expect(st().bytes).toBe(B2)
  })

  it('markSaved: gespeichert heißt nur dann sauber, wenn seitdem nichts geändert wurde', () => {
    st().setDocument(B0, 'a.pdf', 'C:/a.pdf')
    const tab = st().activeTabId as string
    st().addAnnotation(rect('a'))
    const saved = { bytes: B0, annotations: st().annotations }
    st().markSaved(tab, { savePath: 'C:/out.pdf', expect: saved })
    expect(st().dirty).toBe(false)
    expect(st().savePath).toBe('C:/out.pdf')
    st().addAnnotation(rect('b'))
    st().markSaved(tab, { expect: saved })
    expect(st().dirty).toBe(true)
  })

  it('markSaved wirkt auch auf einen Tab im Hintergrund', () => {
    st().setDocument(B0, 'a.pdf', 'C:/a.pdf')
    const tabA = st().activeTabId as string
    st().addAnnotation(rect('a'))
    st().setDocument(B2, 'b.pdf', 'C:/b.pdf')
    st().addAnnotation(rect('b'))
    st().markSaved(tabA, { savePath: 'C:/a-neu.pdf' })
    expect(st().dirty).toBe(true)
    expect(st().savePath).toBeNull()
    st().switchTab(tabA)
    expect(st().dirty).toBe(false)
    expect(st().savePath).toBe('C:/a-neu.pdf')
  })

  it('der Verlauf hält Dokument-Kopien nur bis zur Speichergrenze', async () => {
    const { HISTORY_BYTES_BUDGET } = await import('./store')
    const big = (): Uint8Array => new Uint8Array(Math.floor(HISTORY_BYTES_BUDGET * 0.4))
    st().setDocument(big(), 'a.pdf', 'C:/a.pdf')
    st().commitBytes(big())
    st().commitBytes(big())
    expect(st().past).toHaveLength(2)
    st().commitBytes(big()) // drei Kopien wären 120 % — die älteste fällt weg
    expect(st().past).toHaveLength(2)
    st().undo()
    st().undo()
    expect(st().past).toHaveLength(0)
  })
})
