import { create } from 'zustand'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { moveAnnotation, type Annotation, type PendingPlacement } from '../annotations/types'

export type ModalId =
  | 'signature'
  | 'forms'
  | 'security'
  | 'about'
  | 'watermark'
  | 'headerFooter'
  | 'shortcuts'
  | 'claude'

export type ToolId =
  | 'select'
  | 'hand'
  | 'text'
  | 'draw'
  | 'highlight'
  | 'line'
  | 'arrow'
  | 'measure'
  | 'measureArea'
  | 'rectangle'
  | 'ellipse'
  | 'redact'
  | 'crop'
  | 'note'
  | 'stamp'

export type LeftTab = 'thumbnails' | 'bookmarks' | 'outline'
export type RightTab = 'properties' | 'comments' | 'claude'
export type LayoutMode = 'single' | 'continuous' | 'spread'

export const MIN_ZOOM = 0.25
export const MAX_ZOOM = 4
export const HISTORY_LIMIT = 60

const clampZoom = (z: number): number => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z))
// Invariante: Annotationen werden nie in-place mutiert (update/move ersetzen
// Objekte). Deshalb genügt für die History ein flacher Array-Snapshot —
// deutlich billiger als ein Deep-Clone pro Aktion (bes. bei Freihand-Punkten).
const clone = (a: Annotation[]): Annotation[] => a.slice()
const genId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `a-${Date.now()}-${Math.round(Math.random() * 1e6)}`

/** Zustand eines Dokument-Tabs (für inaktive Tabs als Schnappschuss gehalten). */
export interface DocTab {
  id: string
  bytes: Uint8Array
  name: string | null
  path: string | null
  numPages: number
  currentPage: number
  zoom: number
  annotations: Annotation[]
  selectedId: string | null
  past: Annotation[][]
  future: Annotation[][]
  dirty: boolean
  pageSize: { w: number; h: number } | null
}

interface PdfState {
  /** Offene Dokument-Tabs. Der aktive Tab lebt in den Feldern unten; sein Eintrag hier ist veraltet. */
  tabs: DocTab[]
  activeTabId: string | null
  /** Nach Tab-Wechsel zu dieser Seite scrollen, sobald das Dokument geladen ist. */
  scrollToPage: number | null
  bytes: Uint8Array | null
  name: string | null
  path: string | null
  /** Geladenes pdf.js-Dokument (von PdfCanvas gesetzt, von Sidebar geteilt). */
  doc: PDFDocumentProxy | null
  numPages: number
  currentPage: number
  zoom: number
  tool: ToolId
  status: string
  dirty: boolean

  annotations: Annotation[]
  selectedId: string | null
  currentColor: string
  currentStrokeWidth: number
  currentOpacity: number
  currentFontSize: number
  /** Text neuer Stempel (Vorlage oder frei). */
  stampLabel: string
  /** Aktuelles Datum an neue Stempel anhängen. */
  stampWithDate: boolean
  past: Annotation[][]
  future: Annotation[][]
  /** Wartet auf Platzierung per Klick (z. B. Signatur/Bild). */
  pending: PendingPlacement | null
  /** Aktuell offener modaler Dialog. */
  modal: ModalId | null
  /** UI-Zustand für Panels/Layout/Suche. */
  leftTab: LeftTab
  rightTab: RightTab
  layoutMode: LayoutMode
  searchQuery: string
  /** Größe der ersten Seite in PDF-Punkten (für Statusleiste/Fit). */
  pageSize: { w: number; h: number } | null
  /** Anforderung an den Canvas, den Zoom einzupassen. */
  fitRequest: 'width' | 'page' | null
  /** Textauswahl-Modus (Text-Layer interaktiv, Annotationen passiv). */
  textSelect: boolean

  /** Öffnet ein Dokument in einem NEUEN Tab (oder wechselt zum Tab mit demselben Pfad). */
  setDocument: (bytes: Uint8Array, name: string, path?: string | null) => void
  switchTab: (id: string) => void
  /** Schließt einen Tab (ohne Rückfrage — die macht die UI). */
  closeTab: (id: string) => void
  closeAllTabs: () => void
  /** Gibt es in irgendeinem Tab ungespeicherte Änderungen? */
  anyDirty: () => boolean
  setScrollToPage: (n: number | null) => void
  replaceBytes: (bytes: Uint8Array, name?: string, path?: string | null) => void
  /** Bytes ersetzen, aber Annotationen/History behalten (z. B. Metadaten). */
  patchBytes: (bytes: Uint8Array) => void
  closeDocument: () => void
  setDoc: (doc: PDFDocumentProxy | null) => void
  setNumPages: (n: number) => void
  setCurrentPage: (n: number) => void
  setZoom: (z: number) => void
  zoomIn: () => void
  zoomOut: () => void
  resetZoom: () => void
  setTool: (t: ToolId) => void
  setStatus: (s: string) => void
  setDirty: (d: boolean) => void

  setCurrentColor: (c: string) => void
  beginHistory: () => void
  addAnnotation: (a: Annotation) => void
  /** Mehrere Annotationen mit EINEM History-Eintrag (z. B. Text-Markierung). */
  addAnnotations: (list: Annotation[]) => void
  updateAnnotation: (id: string, patch: Partial<Annotation>) => void
  removeAnnotation: (id: string) => void
  selectAnnotation: (id: string | null) => void
  duplicateAnnotation: (id: string) => void
  bringToFront: (id: string) => void
  sendToBack: (id: string) => void
  clearAnnotations: () => void
  undo: () => void
  redo: () => void
  setPending: (p: PendingPlacement | null) => void
  setModal: (m: ModalId | null) => void
  setCurrentStrokeWidth: (n: number) => void
  setCurrentOpacity: (n: number) => void
  setCurrentFontSize: (n: number) => void
  setStampLabel: (s: string) => void
  setStampWithDate: (v: boolean) => void
  setLeftTab: (t: LeftTab) => void
  setRightTab: (t: RightTab) => void
  setLayoutMode: (m: LayoutMode) => void
  setSearchQuery: (q: string) => void
  setPageSize: (s: { w: number; h: number } | null) => void
  requestFit: (m: 'width' | 'page' | null) => void
  setTextSelect: (v: boolean) => void
}

// ---- Tab-Helfer

const EMPTY_DOC = {
  bytes: null,
  name: null,
  path: null,
  doc: null,
  numPages: 0,
  currentPage: 1,
  annotations: [] as Annotation[],
  selectedId: null,
  past: [] as Annotation[][],
  future: [] as Annotation[][],
  dirty: false,
  pageSize: null,
  pending: null,
  scrollToPage: null
}

function freshTab(bytes: Uint8Array, name: string | null, path: string | null): DocTab {
  return { id: genId(), bytes, name, path, numPages: 0, currentPage: 1, zoom: 1, annotations: [], selectedId: null, past: [], future: [], dirty: false, pageSize: null }
}

/** Aktiven Tab aus den Live-Feldern einfrieren. */
function snapshot(s: PdfState): DocTab {
  return {
    id: s.activeTabId as string,
    bytes: s.bytes as Uint8Array,
    name: s.name,
    path: s.path,
    numPages: s.numPages,
    currentPage: s.currentPage,
    zoom: s.zoom,
    annotations: s.annotations,
    selectedId: s.selectedId,
    past: s.past,
    future: s.future,
    dirty: s.dirty,
    pageSize: s.pageSize
  }
}

function tabFields(t: DocTab): Partial<PdfState> {
  const { id: _id, ...rest } = t
  void _id
  return rest
}

/** Zu einem Tab wechseln: aktuellen einfrieren, Ziel in die Live-Felder laden. */
function loadTab(s: PdfState, id: string): Partial<PdfState> {
  const target = s.tabs.find((t) => t.id === id)
  if (!target) return {}
  const tabs = s.activeTabId && s.bytes ? s.tabs.map((t) => (t.id === s.activeTabId ? snapshot(s) : t)) : s.tabs
  return {
    ...tabFields(target),
    tabs,
    activeTabId: id,
    doc: null,
    pending: null,
    scrollToPage: target.currentPage > 1 ? target.currentPage : null
  }
}

export const usePdfStore = create<PdfState>((set, get) => ({
  tabs: [],
  activeTabId: null,
  scrollToPage: null,
  bytes: null,
  name: null,
  path: null,
  doc: null,
  numPages: 0,
  currentPage: 1,
  zoom: 1,
  tool: 'select',
  status: 'Bereit',
  dirty: false,

  annotations: [],
  selectedId: null,
  currentColor: '#e11d2a',
  currentStrokeWidth: 2,
  currentOpacity: 1,
  currentFontSize: 16,
  stampLabel: 'GENEHMIGT',
  stampWithDate: false,
  past: [],
  future: [],
  pending: null,
  modal: null,
  leftTab: 'thumbnails',
  rightTab: 'properties',
  layoutMode: 'continuous',
  searchQuery: '',
  pageSize: null,
  fitRequest: null,
  textSelect: false,

  setDocument: (bytes, name, path = null) =>
    set((s) => {
      // Gleiche Datei schon offen? Dann nur dorthin wechseln.
      if (path) {
        if (s.activeTabId && s.path === path) return s
        const hit = s.tabs.find((t) => t.path === path && t.id !== s.activeTabId)
        if (hit) return loadTab(s, hit.id)
      }
      const tab = freshTab(bytes, name, path)
      // Unberührter Willkommens-Tab wird ersetzt statt daneben stehen zu bleiben.
      const replaceWelcome =
        s.activeTabId !== null && s.path === null && s.name === 'Willkommen.pdf' && !s.dirty && s.annotations.length === 0
      const kept = s.activeTabId && s.bytes ? s.tabs.map((t) => (t.id === s.activeTabId ? snapshot(s) : t)) : s.tabs
      const tabs = replaceWelcome ? kept.map((t) => (t.id === s.activeTabId ? tab : t)) : [...kept, tab]
      return { ...tabFields(tab), tabs, activeTabId: tab.id, doc: null, pending: null, scrollToPage: null }
    }),
  switchTab: (id) => set((s) => (id === s.activeTabId ? s : loadTab(s, id))),
  closeTab: (id) =>
    set((s) => {
      const idx = s.tabs.findIndex((t) => t.id === id)
      if (idx < 0) return s
      const tabs = s.tabs.filter((t) => t.id !== id)
      if (id !== s.activeTabId) return { tabs }
      const next = tabs[idx] ?? tabs[idx - 1]
      if (!next) return { ...EMPTY_DOC, tabs: [], activeTabId: null, status: 'Bereit' }
      return { ...tabFields(next), tabs, activeTabId: next.id, doc: null, pending: null, scrollToPage: next.currentPage > 1 ? next.currentPage : null }
    }),
  closeAllTabs: () => set({ ...EMPTY_DOC, tabs: [], activeTabId: null, status: 'Bereit' }),
  anyDirty: () => {
    const s = get()
    return s.dirty || s.tabs.some((t) => t.id !== s.activeTabId && t.dirty)
  },
  setScrollToPage: (n) => set({ scrollToPage: n }),
  // Ersetzt nur die Bytes (z. B. nach einer Seiten-Operation), behält den Kontext.
  replaceBytes: (bytes, name, path) =>
    set((s) => ({
      bytes,
      name: name ?? s.name,
      path: path !== undefined ? path : s.path,
      doc: null,
      annotations: [],
      selectedId: null,
      past: [],
      future: [],
      dirty: false
    })),
  patchBytes: (bytes) => set({ bytes, doc: null, dirty: true }),
  closeDocument: () => {
    const id = get().activeTabId
    if (id) get().closeTab(id)
    else set({ ...EMPTY_DOC, status: 'Bereit' })
  },
  setDoc: (doc) => set({ doc }),
  setNumPages: (n) => set({ numPages: n }),
  setCurrentPage: (n) => set({ currentPage: n }),
  setZoom: (z) => set({ zoom: clampZoom(z) }),
  zoomIn: () => set({ zoom: clampZoom(get().zoom + 0.1) }),
  zoomOut: () => set({ zoom: clampZoom(get().zoom - 0.1) }),
  resetZoom: () => set({ zoom: 1 }),
  setTool: (t) => set({ tool: t, selectedId: null }),
  setStatus: (s) => set({ status: s }),
  setDirty: (d) => set({ dirty: d }),

  setCurrentColor: (c) => set({ currentColor: c }),

  beginHistory: () =>
    set((s) => ({
      past: [...s.past.slice(-(HISTORY_LIMIT - 1)), clone(s.annotations)],
      future: []
    })),

  addAnnotation: (a) =>
    set((s) => ({
      past: [...s.past.slice(-(HISTORY_LIMIT - 1)), clone(s.annotations)],
      future: [],
      annotations: [...s.annotations, a],
      selectedId: a.id,
      dirty: true
    })),

  addAnnotations: (list) =>
    set((s) => {
      if (list.length === 0) return s
      return {
        past: [...s.past.slice(-(HISTORY_LIMIT - 1)), clone(s.annotations)],
        future: [],
        annotations: [...s.annotations, ...list],
        dirty: true
      }
    }),

  updateAnnotation: (id, patch) =>
    set((s) => ({
      annotations: s.annotations.map((a) => (a.id === id ? ({ ...a, ...patch } as Annotation) : a)),
      dirty: true
    })),

  removeAnnotation: (id) =>
    set((s) => ({
      past: [...s.past.slice(-(HISTORY_LIMIT - 1)), clone(s.annotations)],
      future: [],
      annotations: s.annotations.filter((a) => a.id !== id),
      selectedId: s.selectedId === id ? null : s.selectedId,
      dirty: true
    })),

  selectAnnotation: (id) => set({ selectedId: id }),

  duplicateAnnotation: (id) =>
    set((s) => {
      const orig = s.annotations.find((a) => a.id === id)
      if (!orig) return s
      const copy = { ...moveAnnotation(orig, 12, 12), id: genId() } as Annotation
      return {
        past: [...s.past.slice(-(HISTORY_LIMIT - 1)), clone(s.annotations)],
        future: [],
        annotations: [...s.annotations, copy],
        selectedId: copy.id,
        dirty: true
      }
    }),

  bringToFront: (id) =>
    set((s) => {
      const a = s.annotations.find((x) => x.id === id)
      if (!a) return s
      return {
        past: [...s.past.slice(-(HISTORY_LIMIT - 1)), clone(s.annotations)],
        future: [],
        annotations: [...s.annotations.filter((x) => x.id !== id), a],
        dirty: true
      }
    }),

  sendToBack: (id) =>
    set((s) => {
      const a = s.annotations.find((x) => x.id === id)
      if (!a) return s
      return {
        past: [...s.past.slice(-(HISTORY_LIMIT - 1)), clone(s.annotations)],
        future: [],
        annotations: [a, ...s.annotations.filter((x) => x.id !== id)],
        dirty: true
      }
    }),

  clearAnnotations: () =>
    set((s) => ({
      past: [...s.past.slice(-(HISTORY_LIMIT - 1)), clone(s.annotations)],
      future: [],
      annotations: [],
      selectedId: null,
      dirty: true
    })),

  undo: () =>
    set((s) => {
      if (s.past.length === 0) return s
      const previous = s.past[s.past.length - 1]
      return {
        annotations: previous,
        past: s.past.slice(0, -1),
        future: [clone(s.annotations), ...s.future],
        selectedId: null,
        dirty: true
      }
    }),

  redo: () =>
    set((s) => {
      if (s.future.length === 0) return s
      const next = s.future[0]
      return {
        annotations: next,
        past: [...s.past, clone(s.annotations)],
        future: s.future.slice(1),
        selectedId: null,
        dirty: true
      }
    }),

  setPending: (p) => set({ pending: p }),
  setModal: (m) => set({ modal: m }),
  setCurrentStrokeWidth: (n) => set({ currentStrokeWidth: n }),
  setCurrentOpacity: (n) => set({ currentOpacity: Math.min(1, Math.max(0, n)) }),
  setCurrentFontSize: (n) => set({ currentFontSize: n }),
  setStampLabel: (s) => set({ stampLabel: s }),
  setStampWithDate: (v) => set({ stampWithDate: v }),
  setLeftTab: (t) => set({ leftTab: t }),
  setRightTab: (t) => set({ rightTab: t }),
  setLayoutMode: (m) => set({ layoutMode: m }),
  setSearchQuery: (q) => set({ searchQuery: q }),
  setPageSize: (s) => set({ pageSize: s }),
  requestFit: (m) => set({ fitRequest: m }),
  setTextSelect: (v) => set({ textSelect: v })
}))
