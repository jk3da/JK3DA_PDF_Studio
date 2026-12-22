import { Icon } from '../ui/icons'
import { usePdfStore } from '../../lib/state/store'

/** Schließt einen Tab — mit Rückfrage, wenn er ungespeicherte Änderungen hat. */
export function requestCloseTab(id: string): void {
  const s = usePdfStore.getState()
  const dirty = id === s.activeTabId ? s.dirty : s.tabs.find((t) => t.id === id)?.dirty
  const name = id === s.activeTabId ? s.name : s.tabs.find((t) => t.id === id)?.name
  if (dirty && !window.confirm(`„${name ?? 'Dokument'}" hat ungespeicherte Änderungen.\n\nTrotzdem schließen?`)) return
  s.closeTab(id)
}

/** Tab-Leiste über dem Dokument (wie im Browser / in Acrobat). */
export default function TabBar({ onOpen }: { onOpen: () => void }): JSX.Element | null {
  const tabs = usePdfStore((s) => s.tabs)
  const activeId = usePdfStore((s) => s.activeTabId)
  const liveName = usePdfStore((s) => s.name)
  const livePath = usePdfStore((s) => s.path)
  const liveDirty = usePdfStore((s) => s.dirty)
  const switchTab = usePdfStore((s) => s.switchTab)

  if (tabs.length === 0) return null

  return (
    <div className="flex h-[34px] shrink-0 items-end gap-0.5 overflow-x-auto border-b border-chrome-600 bg-chrome-900 px-1.5">
      {tabs.map((t) => {
        const active = t.id === activeId
        const name = active ? liveName : t.name
        const path = active ? livePath : t.path
        const dirty = active ? liveDirty : t.dirty
        return (
          <div
            key={t.id}
            role="tab"
            aria-selected={active}
            title={path ?? name ?? ''}
            onClick={() => switchTab(t.id)}
            onAuxClick={(e) => {
              if (e.button === 1) requestCloseTab(t.id)
            }}
            className={`group flex h-[30px] min-w-[120px] max-w-[220px] cursor-default items-center gap-1.5 rounded-t-[6px] border border-b-0 px-2.5 text-ui ${
              active
                ? 'border-chrome-600 border-t-2 border-t-primary bg-canvas text-ink'
                : 'border-transparent text-ink-muted hover:bg-chrome-800 hover:text-ink'
            }`}
          >
            <Icon name="open" size={14} />
            <span className="min-w-0 flex-1 truncate">{name ?? 'Dokument'}</span>
            {dirty && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-warning group-hover:hidden" title="Ungespeicherte Änderungen" />}
            <button
              type="button"
              title="Schließen (Strg+W)"
              onClick={(e) => {
                e.stopPropagation()
                requestCloseTab(t.id)
              }}
              className={`grid h-5 w-5 shrink-0 place-items-center rounded hover:bg-chrome-600 ${
                active ? '' : dirty ? 'hidden group-hover:grid' : 'invisible group-hover:visible'
              }`}
            >
              <Icon name="close" size={12} />
            </button>
          </div>
        )
      })}
      <button
        type="button"
        title="PDF öffnen (Strg+O)"
        onClick={onOpen}
        className="mb-[3px] ml-0.5 grid h-6 w-6 shrink-0 place-items-center rounded text-ink-muted hover:bg-chrome-700 hover:text-ink"
      >
        <span className="text-[16px] leading-none">+</span>
      </button>
    </div>
  )
}
