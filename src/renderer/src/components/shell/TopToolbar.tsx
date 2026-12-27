import { useEffect, useState } from 'react'
import { Icon } from '../ui/icons'
import { usePdfStore, type LayoutMode } from '../../lib/state/store'
import { saveCurrentDocument } from '../../lib/pdf/save'
import { printDocument } from '../../lib/pdf/print'
import SearchBox from './SearchBox'
import { showPage } from '../../lib/view/navigate'

const iconBtn =
  'grid h-9 w-9 place-items-center rounded-control text-ink transition-colors hover:bg-chrome-600 disabled:cursor-not-allowed disabled:text-ink-muted disabled:hover:bg-transparent'

const LAYOUTS: { id: LayoutMode; label: string; icon: string }[] = [
  { id: 'single', label: 'Einzelseite', icon: 'layout-single' },
  { id: 'continuous', label: 'Fortlaufend', icon: 'layout-continuous' },
  { id: 'spread', label: 'Doppelseite', icon: 'layout-spread' }
]

export default function TopToolbar({ onOpen }: { onOpen: () => void }): JSX.Element {
  const hasDoc = usePdfStore((s) => s.bytes !== null)
  const rightTab = usePdfStore((s) => s.rightTab)
  const setRightTab = usePdfStore((s) => s.setRightTab)
  const zoom = usePdfStore((s) => s.zoom)
  const zoomIn = usePdfStore((s) => s.zoomIn)
  const zoomOut = usePdfStore((s) => s.zoomOut)
  const resetZoom = usePdfStore((s) => s.resetZoom)
  const requestFit = usePdfStore((s) => s.requestFit)
  const undo = usePdfStore((s) => s.undo)
  const redo = usePdfStore((s) => s.redo)
  const canUndo = usePdfStore((s) => s.past.length > 0)
  const canRedo = usePdfStore((s) => s.future.length > 0)
  const currentPage = usePdfStore((s) => s.currentPage)
  const numPages = usePdfStore((s) => s.numPages)
  const layoutMode = usePdfStore((s) => s.layoutMode)
  const setLayoutMode = usePdfStore((s) => s.setLayoutMode)
  const textSelect = usePdfStore((s) => s.textSelect)
  const setTextSelect = usePdfStore((s) => s.setTextSelect)

  const [pageInput, setPageInput] = useState(String(currentPage))
  useEffect(() => setPageInput(String(currentPage)), [currentPage])

  const go = (n: number): void => showPage(n, { smooth: true })
  const jump = (): void => go(Number(pageInput) || 1)

  return (
    <div data-testid="top-toolbar" className="flex h-toolbar shrink-0 items-center gap-0.5 whitespace-nowrap border-b border-chrome-900 bg-chrome-800 px-2 text-ink shadow-toolbar [&>*]:shrink-0">
      <button type="button" onClick={onOpen} title="PDF öffnen  Strg+O" className={iconBtn}>
        <Icon name="open" />
      </button>
      <button type="button" onClick={() => void saveCurrentDocument()} disabled={!hasDoc} title="Speichern  Strg+S" className={iconBtn}>
        <Icon name="save" />
      </button>
      <button type="button" onClick={() => void printDocument()} disabled={!hasDoc} title="Drucken (Strg+P)" className={iconBtn}>
        <Icon name="print" />
      </button>

      <Divider />

      <button type="button" onClick={undo} disabled={!canUndo} title="Rückgängig  Strg+Z" className={iconBtn}>
        <Icon name="undo" />
      </button>
      <button type="button" onClick={redo} disabled={!canRedo} title="Wiederherstellen  Strg+Y" className={iconBtn}>
        <Icon name="redo" />
      </button>

      <Divider />

      <SearchBox />

      <Divider />

      <button type="button" onClick={zoomOut} disabled={!hasDoc} title="Verkleinern (Strg −)" className={iconBtn}>
        <Icon name="zoom-out" />
      </button>
      <button
        type="button"
        onClick={resetZoom}
        disabled={!hasDoc}
        title="Originalgröße (Strg+1)"
        className="flex h-8 min-w-[64px] items-center justify-between rounded-control border border-chrome-600 bg-chrome-700 px-2.5 text-ui tabular-nums text-ink disabled:opacity-50"
      >
        {Math.round(zoom * 100)}%<Icon name="field-dropdown" size={14} />
      </button>
      <button type="button" onClick={zoomIn} disabled={!hasDoc} title="Vergrößern (Strg +, Strg+Mausrad)" className={iconBtn}>
        <Icon name="zoom-in" />
      </button>
      <button type="button" onClick={() => requestFit('width')} disabled={!hasDoc} title="Seitenbreite (Strg+2)" className={iconBtn}>
        <Icon name="fit-width" />
      </button>
      <button type="button" onClick={() => requestFit('page')} disabled={!hasDoc} title="Ganze Seite (Strg+0)" className={iconBtn}>
        <Icon name="fit-page" />
      </button>

      <Divider />

      <button type="button" onClick={() => go(currentPage - 1)} disabled={!hasDoc} title="Vorherige Seite (Bild ↑)" className={iconBtn}>
        <Icon name="prev-page" />
      </button>
      <div className="flex items-center gap-1.5 text-ui text-[#c8ccd2]">
        <input
          value={pageInput}
          onChange={(e) => setPageInput(e.target.value.replace(/\D/g, ''))}
          onKeyDown={(e) => e.key === 'Enter' && jump()}
          onBlur={jump}
          disabled={!hasDoc}
          className="h-8 w-[38px] rounded-control border border-chrome-600 bg-chrome-700 text-center text-ink outline-none focus:border-primary disabled:opacity-50"
        />
        / {numPages || 0}
      </div>
      <button type="button" onClick={() => go(currentPage + 1)} disabled={!hasDoc} title="Nächste Seite (Bild ↓)" className={iconBtn}>
        <Icon name="next-page" />
      </button>

      <div className="flex-1" />

      <button
        type="button"
        onClick={() => setTextSelect(!textSelect)}
        disabled={!hasDoc}
        title="Text markieren (Auswahl & Kopieren)"
        aria-pressed={textSelect}
        className={`mr-1.5 grid h-9 w-9 place-items-center rounded-control transition-colors disabled:text-ink-muted ${textSelect ? 'bg-primary/15 text-primary' : 'text-ink hover:bg-chrome-600'}`}
      >
        <Icon name="field-text" />
      </button>

      {/* Bei sehr schmalem Fenster weichen Layout und Vollbild — beides steht auch im Menü „Ansicht“. */}
      <div className="mr-1.5 inline-flex gap-0.5 rounded-control border border-chrome-600 bg-chrome-700 p-0.5 max-[1040px]:hidden">
        {LAYOUTS.map((l) => (
          <button
            key={l.id}
            type="button"
            onClick={() => setLayoutMode(l.id)}
            title={l.label}
            className={`grid h-7 w-[30px] place-items-center rounded-[4px] ${layoutMode === l.id ? 'bg-chrome-500 text-ink' : 'text-ink-muted hover:text-ink'}`}
          >
            <Icon name={l.icon} size={16} />
          </button>
        ))}
      </div>
      <button type="button" onClick={() => void window.jk3da.toggleFullscreen()} title="Vollbild  F11" className={`${iconBtn} max-[1040px]:hidden`}>
        <Icon name="fullscreen" />
      </button>

      <button
        type="button"
        onClick={() => setRightTab(rightTab === 'claude' ? 'properties' : 'claude')}
        title="Claude im Seitenfenster"
        className={`inline-flex h-8 items-center gap-1.5 rounded-control px-2.5 text-ui font-semibold ${rightTab === 'claude' ? 'bg-chrome-600 text-ink' : 'text-ink-muted hover:bg-chrome-700 hover:text-ink'}`}
      >
        <Icon name="callout" size={16} /> <span className="max-[1100px]:hidden">Claude</span>
      </button>

      <Divider />

      <button
        type="button"
        onClick={() => void saveCurrentDocument({ as: true })}
        disabled={!hasDoc}
        title="Speichern unter  Strg+Umschalt+S"
        className="inline-flex h-9 items-center gap-2 rounded-control bg-primary px-3.5 text-ui font-semibold text-white hover:bg-primary-hover disabled:opacity-40"
      >
        <Icon name="save" size={16} /> <span className="max-[1240px]:hidden">Speichern unter</span>
      </button>
    </div>
  )
}

function Divider(): JSX.Element {
  return <div className="mx-1.5 h-6 w-px bg-chrome-600" />
}
