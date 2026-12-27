import { Icon } from '../ui/icons'
import { usePdfStore, type LeftTab } from '../../lib/state/store'
import { pageOps } from '../../lib/pdf/pageOps'
import ThumbnailList from './ThumbnailList'
import Bookmarks from './Bookmarks'
import { goToPage } from '../../lib/view/navigate'

const TABS: { id: LeftTab; label: string; icon: string }[] = [
  { id: 'thumbnails', label: 'Miniaturansichten', icon: 'panel-thumbnails' },
  { id: 'bookmarks', label: 'Lesezeichen', icon: 'panel-bookmarks' },
  { id: 'outline', label: 'Gliederung', icon: 'outline-toc' }
]

export default function Sidebar(): JSX.Element {
  const doc = usePdfStore((s) => s.doc)
  const hasDoc = usePdfStore((s) => s.bytes !== null)
  const leftTab = usePdfStore((s) => s.leftTab)
  const setLeftTab = usePdfStore((s) => s.setLeftTab)

  /** Index der aktuellen Seite — erst beim Klick gelesen, damit die Leiste beim Blättern ruhig bleibt. */
  const current = (): number => usePdfStore.getState().currentPage - 1

  return (
    <aside className="flex w-[214px] shrink-0 flex-col border-r border-chrome-600 bg-chrome-800">
      <div className="flex h-[38px] items-center gap-0.5 border-b border-chrome-600 px-1.5">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setLeftTab(t.id)}
            title={t.label}
            className={`grid h-7 w-[34px] place-items-center rounded-[5px] ${leftTab === t.id ? 'bg-primary/15 text-primary' : 'text-ink-muted hover:text-ink'}`}
          >
            <Icon name={t.icon} size={17} />
          </button>
        ))}
        <div className="flex-1" />
        <span className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">Seiten</span>
      </div>

      {leftTab === 'thumbnails' && (
        <>
          <div className="flex items-center gap-0.5 border-b border-chrome-700 px-2 py-1">
            <PageAction title="Leerseite nach aktueller" icon="insert-blank" disabled={!hasDoc} onClick={() => void pageOps.insertBlankAfter(current())} />
            <PageAction title="PDF anfügen" icon="merge" disabled={!hasDoc} onClick={() => void pageOps.mergeFile()} />
            <PageAction title="Aktuelle Seite extrahieren" icon="extract" disabled={!hasDoc} onClick={() => void pageOps.extract([current()])} />
            <PageAction title="In Einzelseiten aufteilen" icon="split" disabled={!hasDoc} onClick={() => void pageOps.splitAll()} />
          </div>

          {doc ? (
            <ThumbnailList pdf={doc} />
          ) : (
            <div className="flex-1 px-2 pb-3">{!hasDoc && <p className="px-2 py-4 text-ui text-ink-muted">Kein Dokument geöffnet.</p>}</div>
          )}
        </>
      )}

      {leftTab === 'bookmarks' &&
        (doc ? <Bookmarks pdf={doc} onNavigate={goToPage} /> : <Placeholder text="Kein Dokument geöffnet." />)}
      {leftTab === 'outline' &&
        (doc ? <Bookmarks pdf={doc} onNavigate={goToPage} /> : <Placeholder text="Kein Dokument geöffnet." />)}
    </aside>
  )
}

function Placeholder({ text }: { text: string }): JSX.Element {
  return <div className="flex-1 p-4 text-ui text-ink-muted">{text}</div>
}

function PageAction({ title, icon, disabled, onClick }: { title: string; icon: string; disabled?: boolean; onClick: () => void }): JSX.Element {
  return (
    <button type="button" title={title} disabled={disabled} onClick={onClick} className="grid h-6 w-6 place-items-center rounded text-ink-muted hover:bg-chrome-700 hover:text-ink disabled:opacity-30">
      <Icon name={icon} size={15} />
    </button>
  )
}
