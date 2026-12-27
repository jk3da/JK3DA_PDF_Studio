import { useCallback, useEffect, useRef, type DragEvent as ReactDragEvent } from 'react'
import { Icon } from './components/ui/icons'
import TitleBar from './components/shell/TitleBar'
import TopToolbar from './components/shell/TopToolbar'
import FormatBar from './components/shell/FormatBar'
import ToolRail from './components/shell/ToolRail'
import Sidebar from './components/Sidebar/Sidebar'
import PdfCanvas from './components/PdfCanvas/PdfCanvas'
import PropertiesPanel from './components/shell/PropertiesPanel'
import TabBar, { requestCloseTab } from './components/shell/TabBar'
import StatusBar from './components/StatusBar/StatusBar'
import { usePdfStore, type ToolId } from './lib/state/store'
import { moveAnnotation } from './lib/annotations/types'
import { createWelcomePdf } from './lib/pdf/sample'
import { saveCurrentDocument } from './lib/pdf/save'
import { printDocument } from './lib/pdf/print'
import { createFromImages } from './lib/pdf/fromImages'
import { applyRedactionToDoc } from './lib/pdf/redactApply'
import { applyCropToDoc } from './lib/pdf/crop'
import { loadRecents } from './lib/recents'
import { openPdfBytes, openRecentFile } from './lib/pdf/open'
import PasswordModal from './components/modals/PasswordModal'
import SignatureModal from './components/modals/SignatureModal'
import FormsModal from './components/modals/FormsModal'
import SecurityModal from './components/modals/SecurityModal'
import ClaudeModal from './components/modals/ClaudeModal'
import { connectClaudeBridge } from './lib/claude/tools'
import { connectClaudeChat } from './lib/claude/chat'
import { showPage } from './lib/view/navigate'
import { stepHit } from './lib/search/search'

// Werkzeug-Schnelltasten (Acrobat-Stil, an deutsche Labels angelehnt).
const TOOL_KEYS: Record<string, ToolId> = {
  v: 'select',
  h: 'hand',
  t: 'text',
  n: 'note',
  f: 'draw',
  m: 'highlight',
  l: 'line',
  p: 'arrow',
  r: 'rectangle',
  e: 'ellipse',
  s: 'stamp',
  x: 'redact'
}

/** Seiten-Navigation, layout-bewusst (Einzelseite blättert, sonst Scroll-Sprung). */
const goPage = (n: number): void => showPage(n)
import AboutModal from './components/modals/AboutModal'
import LicensesModal from './components/modals/LicensesModal'
import ShortcutsModal from './components/modals/ShortcutsModal'
import WatermarkModal from './components/modals/WatermarkModal'
import HeaderFooterModal from './components/modals/HeaderFooterModal'
import PlacementGhost from './components/shell/PlacementGhost'
import TextSelectionPopover from './components/shell/TextSelectionPopover'
import AnnoContextMenu from './components/shell/AnnoContextMenu'
import { editAnnotation, runAnnoAction } from './lib/annotations/actions'

/** Ob die Willkommens-PDF in diesem Programmlauf schon gezeigt wurde. */
let welcomeShown = false

export default function App(): JSX.Element {
  const setDocument = usePdfStore((s) => s.setDocument)
  const setStatus = usePdfStore((s) => s.setStatus)
  const hasDoc = usePdfStore((s) => s.bytes !== null)
  const modal = usePdfStore((s) => s.modal)
  const pending = usePdfStore((s) => s.pending)
  const currentPage = usePdfStore((s) => s.currentPage)
  const numPages = usePdfStore((s) => s.numPages)
  const hasRedactMarks = usePdfStore((s) => s.annotations.some((a) => a.type === 'redact'))
  const hasCropMarks = usePdfStore((s) => s.annotations.some((a) => a.type === 'crop'))
  const task = usePdfStore((s) => s.task)

  const handleOpen = useCallback(async () => {
    setStatus('Öffne Datei …')
    const result = await window.jk3da.openPdf()
    if (result) await openPdfBytes(result.bytes, result.name, result.path)
    else setStatus('Bereit')
  }, [setStatus])

  // Von außen geöffnete Dateien (Doppelklick / zweite Instanz).
  useEffect(() => {
    return window.jk3da.onOpenFile((f) => void openPdfBytes(f.bytes, f.name, f.path))
  }, [])

  // Claude-Steuerung: Tool-Aufrufe aus dem lokalen MCP-Server annehmen.
  useEffect(() => connectClaudeBridge(), [])
  useEffect(() => connectClaudeChat(), [])

  // Dirty-Zustand an den Main-Prozess melden (Schließen-Schutz).
  // Schließen-Schutz: ungespeichert in IRGENDEINEM Tab zählt.
  const anyDirty = usePdfStore((s) => s.dirty || s.tabs.some((t) => t.id !== s.activeTabId && t.dirty))
  useEffect(() => {
    window.jk3da.setDirtyFlag(anyDirty)
  }, [anyDirty])

  // Drag & Drop: PDF öffnet, Bilder werden zu einem neuen PDF.
  const handleDrop = useCallback(async (e: ReactDragEvent<HTMLDivElement>) => {
    e.preventDefault()
    const files = Array.from(e.dataTransfer.files)
    const pdf = files.find((f) => f.name.toLowerCase().endsWith('.pdf'))
    const store = usePdfStore.getState()
    if (pdf) {
      // Mit Pfad öffnen: so landet die Datei in "Zuletzt verwendet" und wird nicht doppelt geöffnet.
      const path = window.jk3da.pathForFile(pdf) || null
      await openPdfBytes(new Uint8Array(await pdf.arrayBuffer()), pdf.name, path)
      return
    }
    const imgs = files.filter((f) => /\.(png|jpe?g)$/i.test(f.name))
    if (imgs.length > 0) {
      store.setStatus('Erzeuge PDF aus Bildern …')
      const list = await Promise.all(
        imgs.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }))
      )
      store.setDocument(await createFromImages(list), 'Aus Bildern.pdf')
      store.setStatus(`PDF aus ${list.length} Bild(ern) erstellt`)
    }
  }, [])

  // Willkommens-PDF: genau einmal je Programmstart — und nur, solange noch nichts geöffnet ist
  // (nicht erneut, wenn die Anzeige nach einem Fehler neu aufgebaut wird).
  useEffect(() => {
    if (welcomeShown) return
    let cancelled = false
    createWelcomePdf()
      .then((bytes) => {
        if (cancelled || welcomeShown) return
        welcomeShown = true
        if (usePdfStore.getState().tabs.length === 0) setDocument(bytes, 'Willkommen.pdf')
      })
      .catch(() => {
        if (!cancelled) setStatus('Konnte Willkommens-PDF nicht erzeugen.')
      })
    return () => {
      cancelled = true
    }
  }, [setDocument, setStatus])

  // Globale Tastenkürzel (Industrie-Standard: Acrobat-/Browser-Konventionen).
  const prevToolRef = useRef<ToolId | null>(null)
  const nudgeAtRef = useRef(0)
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const ctrl = e.ctrlKey || e.metaKey
      const el = document.activeElement
      const typing =
        el instanceof HTMLTextAreaElement ||
        el instanceof HTMLInputElement ||
        el instanceof HTMLSelectElement ||
        (el instanceof HTMLElement && el.isContentEditable)
      const store = usePdfStore.getState()
      const hasDocNow = store.bytes !== null
      const k = e.key.toLowerCase()

      // Datei / Bearbeiten
      if (ctrl && k === 'o') { e.preventDefault(); void handleOpen(); return }
      if (ctrl && k === 's') { e.preventDefault(); void saveCurrentDocument({ as: e.shiftKey }); return } // Strg+S speichern, Strg+Umschalt+S speichern unter
      if (ctrl && k === 'p') { e.preventDefault(); if (hasDocNow) void printDocument(); return }
      if (ctrl && k === 'w') {
        e.preventDefault()
        if (store.activeTabId) requestCloseTab(store.activeTabId)
        return
      }
      // Strg+Tab / Strg+Umschalt+Tab: zwischen Dokument-Tabs wechseln
      if (ctrl && e.key === 'Tab' && store.tabs.length > 1) {
        e.preventDefault()
        const i = store.tabs.findIndex((t) => t.id === store.activeTabId)
        const n = store.tabs.length
        store.switchTab(store.tabs[(i + (e.shiftKey ? n - 1 : 1)) % n].id)
        return
      }
      if (ctrl && k === 'f') {
        e.preventDefault()
        const inp = document.getElementById('doc-search') as HTMLInputElement | null
        inp?.focus()
        inp?.select()
        return
      }
      if (ctrl && k === 'z' && !e.shiftKey) { if (!typing) { e.preventDefault(); store.undo() } return }
      if (ctrl && (k === 'y' || (k === 'z' && e.shiftKey))) { if (!typing) { e.preventDefault(); store.redo() } return }

      // Zoom (Acrobat: Strg+0 ganze Seite, Strg+1 Originalgröße, Strg+2 Seitenbreite)
      if (ctrl && (e.key === '+' || e.key === '=')) { e.preventDefault(); store.zoomIn(); return }
      if (ctrl && e.key === '-') { e.preventDefault(); store.zoomOut(); return }
      if (ctrl && e.key === '0') { e.preventDefault(); store.requestFit('page'); return }
      if (ctrl && e.key === '1') { e.preventDefault(); store.resetZoom(); return }
      if (ctrl && e.key === '2') { e.preventDefault(); store.requestFit('width'); return }
      if (e.key === 'F11') { e.preventDefault(); void window.jk3da.toggleFullscreen(); return }
      // Suche: F3 / Strg+G = nächster Treffer, mit Umschalt = vorheriger (Browser-/Acrobat-Standard)
      if (e.key === 'F3' || (ctrl && k === 'g')) { e.preventDefault(); stepHit(e.shiftKey ? -1 : 1); return }

      // In Eingabefeldern: nur Esc entfokussiert, Rest normal tippen lassen.
      if (typing) {
        if (e.key === 'Escape' && el instanceof HTMLElement) el.blur()
        return
      }

      // Seiten-Navigation
      if (e.key === 'PageDown') { e.preventDefault(); goPage(store.currentPage + 1); return }
      if (e.key === 'PageUp') { e.preventDefault(); goPage(store.currentPage - 1); return }
      if (e.key === 'Home' && hasDocNow) { e.preventDefault(); goPage(1); return }
      if (e.key === 'End' && hasDocNow) { e.preventDefault(); goPage(store.numPages); return }

      // Anmerkungen: Kopieren / Ausschneiden / Einfügen / Duplizieren (Office-/Acrobat-Standard)
      if (ctrl && !e.shiftKey && !e.altKey) {
        const sel = store.selectedId
        if (k === 'c' && sel) { e.preventDefault(); runAnnoAction('copy', sel); return }
        if (k === 'x' && sel) { e.preventDefault(); runAnnoAction('cut', sel); return }
        if (k === 'v' && hasDocNow) { e.preventDefault(); runAnnoAction('paste', null); return }
        if (k === 'd' && sel) { e.preventDefault(); runAnnoAction('duplicate', sel); return }
      }
      // Reihenfolge: Strg+Umschalt+↑/↓ (bzw. ] / [) = ganz nach vorne / hinten
      if (ctrl && e.shiftKey && store.selectedId) {
        if (e.key === 'ArrowUp' || e.key === ']' || e.code === 'BracketRight') { e.preventDefault(); runAnnoAction('front', store.selectedId); return }
        if (e.key === 'ArrowDown' || e.key === '[' || e.code === 'BracketLeft') { e.preventDefault(); runAnnoAction('back', store.selectedId); return }
      }
      // Enter / F2: ausgewählten Text bzw. Notiz bearbeiten
      if ((e.key === 'Enter' || e.key === 'F2') && store.selectedId) {
        const a = store.annotations.find((x) => x.id === store.selectedId)
        if (a && (a.type === 'text' || a.type === 'note')) { e.preventDefault(); editAnnotation(a.id); return }
      }
      // Tab / Umschalt+Tab: durch die Anmerkungen der aktuellen Seite gehen
      if (e.key === 'Tab' && !ctrl && hasDocNow && !store.modal) {
        const list = store.annotations.filter((a) => a.page === store.currentPage)
        if (list.length > 0) {
          e.preventDefault()
          if (store.tool !== 'select') store.setTool('select')
          const i = list.findIndex((a) => a.id === store.selectedId)
          const n = list.length
          const next = i < 0 ? (e.shiftKey ? n - 1 : 0) : (i + (e.shiftKey ? n - 1 : 1)) % n
          store.selectAnnotation(list[next].id)
          return
        }
      }

      if ((e.key === 'Delete' || e.key === 'Backspace') && store.selectedId) {
        e.preventDefault()
        store.removeAnnotation(store.selectedId)
        return
      }

      if (e.key === 'Escape') {
        if (store.ctxMenu) store.setCtxMenu(null)
        else if (store.modal) store.setModal(null)
        else if (store.pending) store.setPending(null)
        else {
          store.selectAnnotation(null)
          store.setTool('select')
        }
        return
      }

      // Auswahl mit Pfeiltasten verschieben (Shift = 10 pt)
      if (store.selectedId && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
        e.preventDefault()
        const a = store.annotations.find((x) => x.id === store.selectedId)
        if (a) {
          const step = e.shiftKey ? 10 : 1
          const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0
          const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0
          const now = Date.now()
          if (now - nudgeAtRef.current > 800) store.beginHistory()
          nudgeAtRef.current = now
          store.updateAnnotation(a.id, moveAnnotation(a, dx, dy))
        }
        return
      }

      // Leertaste halten = temporäres Hand-Werkzeug (Acrobat-Standard)
      if (e.key === ' ' && !e.repeat && !store.modal && prevToolRef.current === null) {
        e.preventDefault()
        prevToolRef.current = store.tool
        store.setTool('hand')
        return
      }

      // Werkzeug-Schnelltasten (V/H/T/N/F/M/L/P/R/E/S/X)
      if (!ctrl && !e.altKey && hasDocNow && !store.modal && !store.pending) {
        const t = TOOL_KEYS[k]
        if (t) store.setTool(t)
      }
    }

    const onKeyUp = (e: KeyboardEvent): void => {
      if (e.key === ' ' && prevToolRef.current !== null) {
        usePdfStore.getState().setTool(prevToolRef.current)
        prevToolRef.current = null
      }
    }

    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [handleOpen])

  // Immer sichtbar, sobald ein Dokument offen ist: sonst springt die Seite beim
  // Auswählen um die Leistenhöhe nach unten (unter der Maus weg).
  const showFormatBar = hasDoc

  return (
    <div
      className="flex h-full w-full flex-col bg-chrome-900 font-sans text-ink"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => void handleDrop(e)}
    >
      <TitleBar onOpen={handleOpen} />
      <TopToolbar onOpen={handleOpen} />
      {showFormatBar && <FormatBar />}

      <div className="flex min-h-0 flex-1">
        <ToolRail />
        <Sidebar />
        <div className="flex min-w-0 flex-1 flex-col">
        <TabBar onOpen={handleOpen} />
        <main className="relative min-h-0 flex-1 bg-canvas">
          {hasDoc ? (
            <PdfCanvas />
          ) : (
            <div className="flex h-full items-center justify-center p-6">
              <div className="flex flex-col items-center gap-2 rounded-panel border-2 border-dashed border-chrome-500 p-10 text-center">
                <span className="grid h-14 w-14 place-items-center rounded-full bg-chrome-700 text-ink-muted"><Icon name="open" size={26} /></span>
                <p className="text-ui-lg font-semibold text-ink">Kein Dokument geöffnet</p>
                <p className="max-w-[36ch] text-ui text-ink-muted">PDF hierher ziehen oder eine Datei öffnen.</p>
                <button type="button" onClick={handleOpen} className="mt-1.5 inline-flex h-9 items-center gap-2 rounded-control bg-primary px-3.5 text-ui font-semibold text-white hover:bg-primary-hover">
                  <Icon name="open" size={16} /> Datei öffnen
                </button>
                {loadRecents().length > 0 && (
                  <div className="mt-3 flex w-full flex-col gap-1 border-t border-chrome-600 pt-3">
                    <span className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">Zuletzt verwendet</span>
                    {loadRecents().slice(0, 5).map((r) => (
                      <button
                        key={r.path}
                        type="button"
                        onClick={() => void openRecentFile(r)}
                        title={r.path}
                        className="flex items-center gap-2 rounded-control px-2 py-1.5 text-ui text-[#c8ccd2] hover:bg-chrome-700"
                      >
                        <Icon name="recent" size={15} />
                        <span className="truncate">{r.name}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {pending && (
            <div className="pointer-events-none absolute inset-x-0 top-3 z-40 flex justify-center">
              <span className="rounded-full bg-primary px-3 py-1 text-ui-sm font-medium text-white shadow-lg">
                Auf die Seite klicken zum Platzieren · Esc bricht ab
              </span>
            </div>
          )}

          {!pending && (hasRedactMarks || hasCropMarks) && (
            <div className="absolute inset-x-0 top-3 z-40 flex justify-center gap-2">
              {hasRedactMarks && (
                <button type="button" onClick={() => void applyRedactionToDoc()} className="flex items-center gap-1.5 rounded-full bg-danger px-3 py-1 text-ui-sm font-semibold text-white shadow-lg hover:brightness-110">
                  <Icon name="apply-redaction" size={15} /> Schwärzen anwenden
                </button>
              )}
              {hasCropMarks && (
                <button type="button" onClick={() => void applyCropToDoc()} className="flex items-center gap-1.5 rounded-full bg-primary px-3 py-1 text-ui-sm font-semibold text-white shadow-lg hover:bg-primary-hover">
                  <Icon name="crop" size={15} /> Zuschneiden anwenden
                </button>
              )}
            </div>
          )}

          {task && (
            <div className="absolute bottom-14 left-1/2 z-40 flex w-[340px] -translate-x-1/2 flex-col gap-1.5 rounded-panel border border-chrome-600 bg-chrome-900/95 px-3 py-2 text-ui-sm text-[#c8ccd2] shadow-lg backdrop-blur" data-testid="task">
              <div className="flex items-center gap-2">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary" />
                <span className="flex-1 truncate">
                  {task.label}: {task.total > 0 ? `Seite ${Math.min(task.done + 1, task.total)} von ${task.total}` : 'läuft …'}
                </span>
                {task.cancel && (
                  <button type="button" onClick={task.cancel} className="rounded-control border border-chrome-500 px-2 py-0.5 text-ui-sm text-ink hover:bg-chrome-700">
                    Abbrechen
                  </button>
                )}
              </div>
              <div className="h-1 overflow-hidden rounded-full bg-chrome-600">
                <div className="h-full rounded-full bg-primary transition-[width] duration-300" style={{ width: `${task.total > 0 ? Math.round((task.done / task.total) * 100) : 0}%` }} />
              </div>
            </div>
          )}

          {hasDoc && (
            <div className="pointer-events-none absolute bottom-4 left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 rounded-panel border border-chrome-600 bg-chrome-900/90 px-3 py-1.5 text-ui-sm text-[#c8ccd2] backdrop-blur">
              <Icon name="hand-pan" size={15} /> Seite {currentPage} von {numPages}
            </div>
          )}
        </main>
        </div>
        <PropertiesPanel />
      </div>

      <StatusBar />

      <PlacementGhost />
      <TextSelectionPopover />
      <AnnoContextMenu />

      {modal === 'signature' && <SignatureModal />}
      {modal === 'forms' && <FormsModal />}
      {modal === 'security' && <SecurityModal />}
      {modal === 'about' && <AboutModal />}
      {modal === 'licenses' && <LicensesModal />}
      {modal === 'shortcuts' && <ShortcutsModal />}
      {modal === 'watermark' && <WatermarkModal />}
      {modal === 'headerFooter' && <HeaderFooterModal />}
      {modal === 'claude' && <ClaudeModal />}
      <PasswordModal />
    </div>
  )
}
