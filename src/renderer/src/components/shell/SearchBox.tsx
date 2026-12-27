import { useEffect, useRef, useState } from 'react'
import { Icon } from '../ui/icons'
import { usePdfStore } from '../../lib/state/store'
import { clearSearch, goToHit, MIN_QUERY, runSearch, stepHit, useSearchStore } from '../../lib/search/search'

const navBtn =
  'grid h-6 w-6 place-items-center rounded-[4px] text-ink-muted hover:bg-chrome-600 hover:text-ink disabled:opacity-40 disabled:hover:bg-transparent'

/**
 * Suche im Dokument: Treffer werden beim Tippen auf den Seiten markiert,
 * Enter / Umschalt+Enter (oder F3) springen zum nächsten / vorherigen.
 */
export default function SearchBox(): JSX.Element {
  const doc = usePdfStore((s) => s.doc)
  const hasDoc = usePdfStore((s) => s.bytes !== null)
  const query = usePdfStore((s) => s.searchQuery)
  const setQuery = usePdfStore((s) => s.setSearchQuery)

  const hits = useSearchStore((s) => s.hits)
  const active = useSearchStore((s) => s.active)
  const busy = useSearchStore((s) => s.busy)
  const capped = useSearchStore((s) => s.capped)
  const applied = useSearchStore((s) => s.query)

  const [listOpen, setListOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  // Beim Tippen suchen (kurz entprellt) — und erneut, wenn sich das Dokument ändert.
  useEffect(() => {
    if (query.trim().length < MIN_QUERY) {
      clearSearch()
      return
    }
    const t = window.setTimeout(() => void runSearch(doc, query), 180)
    return () => window.clearTimeout(t)
  }, [query, doc])

  useEffect(() => {
    const close = (e: MouseEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) setListOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [])

  // In der Trefferliste den aktuellen Eintrag sichtbar halten.
  useEffect(() => {
    if (listOpen) listRef.current?.querySelector('[data-active="1"]')?.scrollIntoView({ block: 'nearest' })
  }, [listOpen, active])

  const searching = query.trim().length >= MIN_QUERY
  const count = hits.length === 0 ? (busy || !applied ? '…' : '0') : `${active + 1}/${hits.length}${capped ? '+' : ''}`

  return (
    <div ref={ref} className="relative w-[280px] min-w-[150px] !shrink">
      <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-muted">
        <Icon name="search" size={16} />
      </span>
      <input
        id="doc-search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            stepHit(e.shiftKey ? -1 : 1)
          } else if (e.key === 'Escape') {
            // Esc leert die Suche; das Feld verliert den Fokus über die globale Tastenbehandlung.
            setQuery('')
            setListOpen(false)
          }
        }}
        placeholder="Suchen… (Strg+F)"
        title="Im Dokument suchen (Strg+F) · Enter: nächster Treffer · Umschalt+Enter: vorheriger · Esc: Suche beenden"
        disabled={!hasDoc}
        className={`h-9 w-full rounded-control border border-chrome-600 bg-chrome-700 pl-[30px] text-ui text-ink outline-none placeholder:text-ink-muted focus:border-primary disabled:opacity-50 ${searching ? 'pr-[132px]' : 'pr-2.5'}`}
      />

      {searching && (
        <div className="absolute right-1 top-1/2 flex -translate-y-1/2 items-center gap-0.5">
          <span
            className={`min-w-[44px] px-1 text-right text-ui-sm tabular-nums ${hits.length === 0 && !busy && applied ? 'text-danger' : 'text-ink-muted'}`}
            title={hits.length === 0 ? (busy ? 'Suche läuft …' : 'Keine Treffer') : `Treffer ${active + 1} von ${hits.length}${capped ? ' (weitere nicht gezählt)' : ''}`}
            data-testid="search-count"
          >
            {count}
          </span>
          <button type="button" className={navBtn} disabled={hits.length === 0} onClick={() => stepHit(-1)} title="Vorheriger Treffer (Umschalt+Enter, Umschalt+F3)">
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 7.5 6 4l3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
          <button type="button" className={navBtn} disabled={hits.length === 0} onClick={() => stepHit(1)} title="Nächster Treffer (Enter, F3)">
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
          <button
            type="button"
            className={`${navBtn} ${listOpen ? 'bg-chrome-600 text-ink' : ''}`}
            disabled={hits.length === 0}
            onClick={() => setListOpen((v) => !v)}
            title="Trefferliste zeigen"
          >
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 3h8M2 6h8M2 9h8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
          </button>
        </div>
      )}

      {listOpen && hits.length > 0 && (
        <div ref={listRef} className="absolute left-0 top-10 z-40 max-h-[360px] w-[400px] overflow-y-auto rounded-panel border border-chrome-600 bg-chrome-700 py-1 shadow-menu">
          <div className="px-3 py-1.5 text-ui-sm text-ink-muted">
            {hits.length}
            {capped ? '+' : ''} Treffer für „{query.trim()}“{busy ? ' · Suche läuft …' : ''}
          </div>
          {hits.map((h, i) => (
            <button
              key={i}
              type="button"
              data-active={i === active ? '1' : undefined}
              onClick={() => goToHit(i)}
              className={`flex w-full items-start gap-2 px-3 py-1.5 text-left hover:bg-chrome-600 ${i === active ? 'bg-primary/15' : ''}`}
            >
              <span className="mt-0.5 shrink-0 rounded bg-chrome-900 px-1.5 text-[11px] text-ink-muted">S.{h.page}</span>
              <span className="min-w-0 flex-1 break-words text-ui-sm text-[#c8ccd2]">
                {h.before}
                <mark className="rounded-[2px] bg-highlight/80 px-0.5 text-black">{h.hit}</mark>
                {h.after}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
