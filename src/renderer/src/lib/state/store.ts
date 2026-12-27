import { create } from 'zustand'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { moveAnnotation, type Annotation, type PendingPlacement } from '../annotations/types'
import { DEFAULT_STYLES, type StyleKind, type ToolStyle } from '../annotations/styles'

export type ModalId =
  | 'signature'
  | 'forms'
  | 'security'
  | 'about'
  | 'licenses'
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

/** Schutz, den das geöffnete Original hatte (die App arbeitet mit einer entschlüsselten Kopie). */
export type Protection = 'password' | 'restricted' | null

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
/**
 * Dokument-Bytes, die zu einem Verlaufs-Schnappschuss gehören. Nur Schritte, die
 * das Dokument selbst ändern (Seiten löschen, Schwärzen, Formular füllen …), haben
 * welche — so lassen sich auch diese mit Strg+Z zurücknehmen.
 */
const snapBytes = new WeakMap<Annotation[], Uint8Array>()
/** Obergrenze für Dokument-Kopien im Verlauf eines Dokuments. */
export const HISTORY_BYTES_BUDGET = 256 * 1024 * 1024
/** Verwirft die ältesten Schritte, wenn die Dokument-Kopien das Budget sprengen (der jüngste bleibt immer). */
function trimHistory(past: Annotation[][]): Annotation[][] {
  let total = 0
  const seen = new Set<Uint8Array>()
  for (let i = past.length - 1; i >= 0; i--) {
    const b = snapBytes.get(past[i])
    if (!b || seen.has(b)) continue
    seen.add(b)
    total += b.byteLength
    if (total > HISTORY_BYTES_BUDGET && i < past.length - 1) return past.slice(i + 1)
  }
  return past
}
/** Stil-Änderungen kurz hintereinander (Regler ziehen) = EIN Rückgängig-Schritt. */
const COALESCE_MS = 800
let lastPatch = { key: '', at: 0 }
const resetCoalesce = (): void => {
  lastPatch = { key: '', at: 0 }
}
/** Interne Zwischenablage für Anmerkungen (Strg+C/X/V). */
let clipboard: Annotation | null = null

const genId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `a-${Date.now()}-${Math.round(Math.random() * 1e6)}`

/** Der bearbeitbare Stand eines Dokuments. */
export interface DocState {
  bytes: Uint8Array
  annotations: Annotation[]
}

/** Ein länger laufender Vorgang mit Fortschritt (z. B. Texterkennung). */
export interface BusyTask {
  label: string
  done: number
  total: number
  /** Bricht den Vorgang ab (null = nicht abbrechbar). */
  cancel: (() => void) | null
}

export interface CommitOptions {
  /** Neue Annotationen; ohne Angabe bleiben die bisherigen stehen. */
  annotations?: Annotation[]
  /** Ziel-Tab (Standard: der aktive). So landet das Ergebnis eines langen Vorgangs im richtigen Dokument. */
  tabId?: string
  /**
   * Nur übernehmen, wenn das Dokument noch genau diesen Stand hat (sonst wird nichts geändert).
   * Ohne `annotations` zählen nur die Bytes — Anmerkungen dürfen sich währenddessen geändert haben.
   */
  expect?: { bytes: Uint8Array; annotations?: Annotation[] }
}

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
  protection: Protection
  /** Datei, in die dieses Dokument zuletzt gespeichert wurde (Ziel für "Speichern"). */
  savePath: string | null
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
  protection: Protection
  savePath: string | null
  /** Offene Passwort-Abfrage beim Öffnen eines geschützten PDFs. */
  passwordPrompt: { name: string; wrong: boolean } | null

  annotations: Annotation[]
  selectedId: string | null
  /** Darstellungs-Vorgaben pro Werkzeugart. */
  styles: Record<StyleKind, ToolStyle>
  /** Text-/Notiz-Annotation, die gerade bearbeitet (getippt) wird. */
  editingId: string | null
  /** Offenes Rechtsklick-Menü (id = Anmerkung oder null = leere Stelle). */
  ctxMenu: { x: number; y: number; id: string | null; page?: number } | null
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
  /** Laufender Vorgang mit Fortschrittsanzeige. */
  task: BusyTask | null

  /** Öffnet ein Dokument in einem NEUEN Tab (oder wechselt zum Tab mit demselben Pfad). */
  setDocument: (bytes: Uint8Array, name: string, path?: string | null, protection?: Protection) => void
  setSavePath: (path: string | null) => void
  setPasswordPrompt: (p: PdfState['passwordPrompt']) => void
  switchTab: (id: string) => void
  /** Schließt einen Tab (ohne Rückfrage — die macht die UI). */
  closeTab: (id: string) => void
  closeAllTabs: () => void
  /** Gibt es in irgendeinem Tab ungespeicherte Änderungen? */
  anyDirty: () => boolean
  setScrollToPage: (n: number | null) => void
  /**
   * Ersetzt den Dokument-Inhalt als EINEN rückgängig machbaren Schritt und markiert
   * das Dokument als geändert. Ohne `annotations` bleiben die Annotationen stehen.
   */
  commitBytes: (bytes: Uint8Array, opts?: CommitOptions) => boolean
  /** Wie commitBytes, verwirft aber die Annotationen (sie wurden ins Dokument eingebrannt). */
  replaceBytes: (bytes: Uint8Array) => void
  /** Wie commitBytes mit unveränderten Annotationen (z. B. Formular, Metadaten). */
  patchBytes: (bytes: Uint8Array) => void
  /** Dokument und Annotationen eines Tabs — egal ob er gerade aktiv ist. */
  tabDoc: (tabId: string) => DocState | null
  /** Vermerkt einen Tab als gespeichert (und merkt sich ggf. die Zieldatei). */
  markSaved: (tabId: string, opts?: { savePath?: string; expect?: DocState }) => void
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

  setStyle: (kind: StyleKind, patch: Partial<ToolStyle>) => void
  setEditingId: (id: string | null) => void
  /** Ändert eine Annotation MIT Rückgängig-Schritt (schnelle Folgeänderungen werden zusammengefasst). */
  patchAnnotation: (id: string, patch: Partial<Annotation>) => void
  /** Entfernt eine gerade erst angelegte, leere Annotation ohne Spur im Verlauf. */
  discardAnnotation: (id: string) => void
  setCtxMenu: (m: PdfState['ctxMenu']) => void
  hasClipboard: () => boolean
  copyAnnotation: (id: string) => void
  cutAnnotation: (id: string) => void
  /** Fügt die kopierte Anmerkung auf der aktuellen Seite ein; false = nichts in der Zwischenablage. */
  pasteAnnotation: () => boolean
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
  setStampLabel: (s: string) => void
  setStampWithDate: (v: boolean) => void
  setLeftTab: (t: LeftTab) => void
  setRightTab: (t: RightTab) => void
  setLayoutMode: (m: LayoutMode) => void
  setSearchQuery: (q: string) => void
  setPageSize: (s: { w: number; h: number } | null) => void
  requestFit: (m: 'width' | 'page' | null) => void
  setTextSelect: (v: boolean) => void
  setTask: (t: BusyTask | null) => void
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
  editingId: null,
  past: [] as Annotation[][],
  future: [] as Annotation[][],
  dirty: false,
  pageSize: null,
  protection: null as Protection,
  savePath: null,
  pending: null,
  scrollToPage: null
}

function freshTab(bytes: Uint8Array, name: string | null, path: string | null, protection: Protection = null): DocTab {
  return { id: genId(), bytes, name, path, numPages: 0, currentPage: 1, zoom: 1, annotations: [], selectedId: null, past: [], future: [], dirty: false, pageSize: null, protection, savePath: null }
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
    pageSize: s.pageSize,
    protection: s.protection,
    savePath: s.savePath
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
    editingId: null,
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
  protection: null,
  savePath: null,
  passwordPrompt: null,

  annotations: [],
  selectedId: null,
  styles: structuredClone(DEFAULT_STYLES),
  editingId: null,
  ctxMenu: null,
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
  task: null,

  setSavePath: (path) => set({ savePath: path }),
  setPasswordPrompt: (p) => set({ passwordPrompt: p }),
  setDocument: (bytes, name, path = null, protection = null) =>
    set((s) => {
      // Gleiche Datei schon offen? Dann nur dorthin wechseln.
      if (path) {
        if (s.activeTabId && s.path === path) return s
        const hit = s.tabs.find((t) => t.path === path && t.id !== s.activeTabId)
        if (hit) return loadTab(s, hit.id)
      }
      const tab = freshTab(bytes, name, path, protection)
      // Unberührter Willkommens-Tab wird ersetzt statt daneben stehen zu bleiben.
      const replaceWelcome =
        s.activeTabId !== null && s.path === null && s.name === 'Willkommen.pdf' && !s.dirty && s.annotations.length === 0
      const kept = s.activeTabId && s.bytes ? s.tabs.map((t) => (t.id === s.activeTabId ? snapshot(s) : t)) : s.tabs
      const tabs = replaceWelcome ? kept.map((t) => (t.id === s.activeTabId ? tab : t)) : [...kept, tab]
      return { ...tabFields(tab), tabs, activeTabId: tab.id, doc: null, pending: null, editingId: null, scrollToPage: null }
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
      return { ...tabFields(next), tabs, activeTabId: next.id, doc: null, pending: null, editingId: null, scrollToPage: next.currentPage > 1 ? next.currentPage : null }
    }),
  closeAllTabs: () => set({ ...EMPTY_DOC, tabs: [], activeTabId: null, status: 'Bereit' }),
  anyDirty: () => {
    const s = get()
    return s.dirty || s.tabs.some((t) => t.id !== s.activeTabId && t.dirty)
  },
  setScrollToPage: (n) => set({ scrollToPage: n }),
  commitBytes: (bytes, opts) => {
    const s = get()
    const tabId = opts?.tabId ?? s.activeTabId
    const unchanged = (d: DocState): boolean =>
      !opts?.expect || (d.bytes === opts.expect.bytes && (opts.expect.annotations === undefined || d.annotations === opts.expect.annotations))
    const pushed = (past: Annotation[][], d: DocState): Annotation[][] => {
      const snap = clone(d.annotations)
      snapBytes.set(snap, d.bytes)
      return trimHistory([...past.slice(-(HISTORY_LIMIT - 1)), snap])
    }
    // Hintergrund-Tab: nur dessen Schnappschuss ändern, die Anzeige bleibt wie sie ist.
    if (tabId !== null && tabId !== s.activeTabId) {
      const t = s.tabs.find((x) => x.id === tabId)
      if (!t || !unchanged(t)) return false
      const next: DocTab = {
        ...t,
        bytes,
        annotations: opts?.annotations ?? t.annotations,
        past: pushed(t.past, t),
        future: [],
        selectedId: null,
        dirty: true
      }
      set({ tabs: s.tabs.map((x) => (x.id === tabId ? next : x)) })
      return true
    }
    if (!s.bytes) return false
    const now: DocState = { bytes: s.bytes, annotations: s.annotations }
    if (!unchanged(now)) return false
    resetCoalesce()
    set({
      bytes,
      // `doc` bleibt stehen: die Anzeige zeigt den alten Stand, bis der neue geladen ist.
      annotations: opts?.annotations ?? s.annotations,
      past: pushed(s.past, now),
      future: [],
      selectedId: null,
      editingId: null,
      // Ansicht nach dem Neuladen an derselben Stelle halten.
      scrollToPage: s.currentPage,
      dirty: true
    })
    return true
  },
  replaceBytes: (bytes) => void get().commitBytes(bytes, { annotations: [] }),
  patchBytes: (bytes) => void get().commitBytes(bytes),
  tabDoc: (tabId) => {
    const s = get()
    if (tabId === s.activeTabId) return s.bytes ? { bytes: s.bytes, annotations: s.annotations } : null
    const t = s.tabs.find((x) => x.id === tabId)
    return t ? { bytes: t.bytes, annotations: t.annotations } : null
  },
  markSaved: (tabId, opts) =>
    set((s) => {
      // Wurde seit Beginn des Speicherns weitergearbeitet, bleibt das Dokument "geändert".
      const patch = (d: DocState): { savePath?: string; dirty?: boolean } => ({
        ...(opts?.savePath ? { savePath: opts.savePath } : {}),
        ...(!opts?.expect || (d.bytes === opts.expect.bytes && d.annotations === opts.expect.annotations) ? { dirty: false } : {})
      })
      if (tabId === s.activeTabId) return s.bytes ? patch({ bytes: s.bytes, annotations: s.annotations }) : s
      return { tabs: s.tabs.map((t) => (t.id === tabId ? { ...t, ...patch(t) } : t)) }
    }),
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
  setTool: (t) => set({ tool: t, selectedId: null, editingId: null }),
  setStatus: (s) => set({ status: s }),
  setDirty: (d) => set({ dirty: d }),

  setStyle: (kind, patch) =>
    set((s) => {
      const next = { ...s.styles[kind], ...patch }
      if (patch.opacity !== undefined) next.opacity = Math.min(1, Math.max(0, patch.opacity))
      return { styles: { ...s.styles, [kind]: next } }
    }),

  setEditingId: (id) => set({ editingId: id }),

  patchAnnotation: (id, patch) =>
    set((s) => {
      if (!s.annotations.some((a) => a.id === id)) return s
      // Nur gleiche Felder am gleichen Objekt zusammenfassen (Regler ziehen),
      // nicht Farbe → Fett → Größe hintereinander.
      const key = `${id}:${Object.keys(patch).sort().join(',')}`
      const now = Date.now()
      const fresh = lastPatch.key !== key || now - lastPatch.at > COALESCE_MS
      lastPatch = { key, at: now }
      return {
        ...(fresh ? { past: [...s.past.slice(-(HISTORY_LIMIT - 1)), clone(s.annotations)], future: [] } : {}),
        annotations: s.annotations.map((a) => {
          if (a.id !== id) return a
          const merged = { ...a, ...patch } as Record<string, unknown>
          for (const k of Object.keys(patch)) if (merged[k] === undefined) delete merged[k]
          return merged as unknown as Annotation
        }),
        dirty: true
      }
    }),

  discardAnnotation: (id) =>
    set((s) => {
      if (!s.annotations.some((a) => a.id === id)) return s
      const top = s.past[s.past.length - 1]
      // Letzter Verlaufsschritt war das Anlegen? Dann auch den zurücknehmen.
      const dropTop = top !== undefined && !top.some((a) => a.id === id)
      return {
        annotations: s.annotations.filter((a) => a.id !== id),
        past: dropTop ? s.past.slice(0, -1) : s.past,
        selectedId: s.selectedId === id ? null : s.selectedId,
        editingId: s.editingId === id ? null : s.editingId
      }
    }),

  setCtxMenu: (m) => set({ ctxMenu: m }),
  hasClipboard: () => clipboard !== null,

  copyAnnotation: (id) => {
    const a = get().annotations.find((x) => x.id === id)
    if (a) clipboard = a
  },

  cutAnnotation: (id) => {
    get().copyAnnotation(id)
    get().removeAnnotation(id)
  },

  pasteAnnotation: () => {
    const src = clipboard
    const s = get()
    if (!src || !s.bytes) return false
    // Gleiche Seite: versetzt einfügen; andere Seite: an gleicher Stelle.
    const samePage = src.page === s.currentPage
    const moved = samePage ? moveAnnotation(src, 12, 12) : src
    const copy = { ...moved, page: s.currentPage, id: genId() } as Annotation
    clipboard = copy
    s.addAnnotation(copy)
    return true
  },

  beginHistory: () =>
    set((s) => (resetCoalesce(), {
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
      editingId: s.editingId === id ? null : s.editingId,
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
      resetCoalesce()
      if (s.past.length === 0) return s
      const previous = s.past[s.past.length - 1]
      // Schritt mit Dokument-Kopie: auch die Bytes zurückholen (und die jetzigen fürs Wiederholen merken).
      const bytes = snapBytes.get(previous)
      const now = clone(s.annotations)
      if (bytes && s.bytes) snapBytes.set(now, s.bytes)
      return {
        annotations: previous,
        ...(bytes ? { bytes, scrollToPage: s.currentPage } : {}),
        past: s.past.slice(0, -1),
        future: [now, ...s.future],
        selectedId: null,
        editingId: null,
        dirty: true
      }
    }),

  redo: () =>
    set((s) => {
      resetCoalesce()
      if (s.future.length === 0) return s
      const next = s.future[0]
      const bytes = snapBytes.get(next)
      const now = clone(s.annotations)
      if (bytes && s.bytes) snapBytes.set(now, s.bytes)
      return {
        annotations: next,
        ...(bytes ? { bytes, scrollToPage: s.currentPage } : {}),
        past: [...s.past, now],
        future: s.future.slice(1),
        selectedId: null,
        editingId: null,
        dirty: true
      }
    }),

  setPending: (p) => set({ pending: p }),
  setModal: (m) => set({ modal: m }),
  setStampLabel: (s) => set({ stampLabel: s }),
  setStampWithDate: (v) => set({ stampWithDate: v }),
  setLeftTab: (t) => set({ leftTab: t }),
  setRightTab: (t) => set({ rightTab: t }),
  setLayoutMode: (m) => set({ layoutMode: m }),
  setSearchQuery: (q) => set({ searchQuery: q }),
  setPageSize: (s) => set({ pageSize: s }),
  requestFit: (m) => set({ fitRequest: m }),
  setTextSelect: (v) => set({ textSelect: v }),
  setTask: (t) => set({ task: t })
}))
