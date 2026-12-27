// Verlauf und Erinnerungen des Claude-Seitenfensters.
import { useEffect, useState } from 'react'
import type { ClaudeMemory } from '../../../../shared/types'
import { useChatStore } from '../../lib/claude/chat'
import { groupByDate, matchesQuery } from '../../lib/claude/format'
import { Ico } from './claude/parts'

const LOCAL_NOTE = 'Gespeichert nur auf diesem PC, in deinem Windows-Profil.'

function when(ts: number): string {
  const d = new Date(ts)
  const now = new Date()
  const time = d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
  const day = (x: Date): number => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const diff = Math.round((day(now) - day(d)) / 86_400_000)
  if (diff === 0) return `heute ${time}`
  if (diff === 1) return `gestern ${time}`
  return d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' })
}

export function HistoryView(): JSX.Element {
  const history = useChatStore((s) => s.history)
  const chatId = useChatStore((s) => s.chatId)
  const busy = useChatStore((s) => s.busy)
  const loadChat = useChatStore((s) => s.loadChat)
  const deleteChat = useChatStore((s) => s.deleteChat)
  const renameChat = useChatStore((s) => s.renameChat)
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<{ id: string; title: string } | null>(null)

  const shown = history.filter((h) => matchesQuery(h, query))
  const groups = groupByDate(shown)

  const commit = (): void => {
    if (editing && editing.title.trim()) void renameChat(editing.id, editing.title)
    setEditing(null)
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {history.length > 0 && (
        <div className="shrink-0 p-2 pb-0">
          <label className="flex h-7 items-center gap-1.5 rounded-control border border-chrome-600 bg-chrome-900 px-2 text-ink-muted focus-within:border-primary">
            <Ico name="search" size={13} />
            <input
              data-testid="history-search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setQuery('')
              }}
              placeholder="Chats durchsuchen …"
              className="min-w-0 flex-1 bg-transparent text-ui text-ink placeholder:text-chrome-500 focus:outline-none"
            />
            {query && (
              <button type="button" title="Suche leeren" onClick={() => setQuery('')} className="rounded-control p-0.5 hover:bg-chrome-700 hover:text-ink">
                <Ico name="x" size={12} />
              </button>
            )}
          </label>
        </div>
      )}
      <div className="flex-1 overflow-y-auto p-2">
        {history.length === 0 ? (
          <p className="p-2 text-ui text-ink-muted">Noch keine Chats. Sobald du Claude etwas fragst, erscheint der Chat hier.</p>
        ) : shown.length === 0 ? (
          <p className="p-2 text-ui text-ink-muted">Kein Chat passt zu „{query}“.</p>
        ) : (
          <div className="flex flex-col gap-1">
            {busy && <p className="px-1 pb-1 text-ui-sm text-ink-muted">Claude arbeitet gerade — zum Wechseln erst stoppen.</p>}
            {groups.map((g) => (
              <div key={g.label} className="flex flex-col gap-1">
                <div className="px-1.5 pt-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-chrome-500">{g.label}</div>
                {g.items.map((h) => (
                  <div
                    key={h.id}
                    data-chat={h.id}
                    className={`group flex items-start gap-1 rounded-panel border px-2.5 py-2 ${
                      h.id === chatId ? 'border-primary/60 bg-primary/10' : 'border-transparent hover:border-chrome-600 hover:bg-chrome-700/60'
                    }`}
                  >
                    {editing?.id === h.id ? (
                      <input
                        autoFocus
                        data-testid="history-rename"
                        value={editing.title}
                        maxLength={120}
                        onChange={(e) => setEditing({ id: h.id, title: e.target.value })}
                        onFocus={(e) => e.target.select()}
                        onBlur={commit}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') commit()
                          if (e.key === 'Escape') setEditing(null)
                        }}
                        className="min-w-0 flex-1 rounded-control border border-primary bg-chrome-900 px-1.5 py-0.5 text-ui text-ink focus:outline-none"
                      />
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void loadChat(h.id)}
                        onDoubleClick={() => setEditing({ id: h.id, title: h.title })}
                        className="min-w-0 flex-1 text-left disabled:opacity-50"
                        title="Chat öffnen und weiterführen"
                      >
                        <div className="truncate text-ui text-ink">{h.title || 'Ohne Titel'}</div>
                        <div className="mt-0.5 truncate text-ui-sm text-ink-muted">
                          {when(h.updated)}
                          {h.doc ? ` · ${h.doc}` : ''} · {h.count} {h.count === 1 ? 'Nachricht' : 'Nachrichten'}
                        </div>
                      </button>
                    )}
                    {editing?.id !== h.id && (
                      <>
                        <button
                          type="button"
                          onClick={() => setEditing({ id: h.id, title: h.title })}
                          title="Umbenennen"
                          className="rounded-control p-1 text-ink-muted opacity-0 hover:bg-chrome-600 hover:text-ink focus:opacity-100 group-hover:opacity-100"
                        >
                          <Ico name="pencil" size={13} />
                        </button>
                        <button
                          type="button"
                          disabled={busy && h.id === chatId}
                          onClick={() => {
                            if (window.confirm(`Chat „${h.title}“ löschen?`)) void deleteChat(h.id)
                          }}
                          title="Chat löschen"
                          className="rounded-control p-1 text-ink-muted opacity-0 hover:bg-chrome-600 hover:text-danger focus:opacity-100 group-hover:opacity-100 disabled:hidden"
                        >
                          <Ico name="trash" size={13} />
                        </button>
                      </>
                    )}
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}
        <p className="px-2 pt-3 text-ui-sm text-chrome-500">{LOCAL_NOTE}</p>
      </div>
    </div>
  )
}

export function MemoryView(): JSX.Element {
  const [mem, setMem] = useState<ClaudeMemory | null>(null)
  const [draft, setDraft] = useState('')

  useEffect(() => {
    const api = window.jk3da.claudeChat
    void api.memoryGet().then(setMem)
    return api.onMemory(setMem)
  }, [])

  const save = (m: ClaudeMemory): void => {
    setMem(m)
    void window.jk3da.claudeChat.memorySet(m).then(setMem)
  }

  if (!mem) return <div className="flex-1" />

  const add = (): void => {
    const t = draft.trim()
    if (!t) return
    setDraft('')
    save({ ...mem, items: [...mem.items, { id: Math.random().toString(36).slice(2, 10), text: t, created: Date.now() }] })
  }

  return (
    <div className="flex-1 overflow-y-auto p-3 text-ui">
      <label className="flex cursor-pointer items-center gap-2 text-ink">
        <input type="checkbox" checked={mem.enabled} onChange={(e) => save({ ...mem, enabled: e.target.checked })} className="accent-primary" />
        Erinnerungen verwenden
      </label>
      <p className="mt-1.5 text-ui-sm text-ink-muted">
        Claude bekommt diese Liste zu Beginn jedes Chats — z. B. damit er deinen Namen und deine Anschrift beim Ausfüllen
        kennt. Sag einfach „merk dir …“, oder trag es hier selbst ein. Keine Passwörter oder PINs eintragen.
      </p>

      <div className={`mt-3 flex flex-col gap-1.5 ${mem.enabled ? '' : 'opacity-50'}`}>
        {mem.items.length === 0 && <p className="text-ui-sm text-ink-muted">Noch nichts gemerkt.</p>}
        {mem.items.map((i) => (
          <div key={i.id} className="group flex items-start gap-2 rounded-panel border border-chrome-600 bg-chrome-700/40 px-2.5 py-1.5">
            <span className="min-w-0 flex-1 whitespace-pre-wrap break-words text-[#d4d7dc]">{i.text}</span>
            <button
              type="button"
              onClick={() => save({ ...mem, items: mem.items.filter((x) => x.id !== i.id) })}
              title="Vergessen"
              className="rounded-control px-1.5 text-ink-muted hover:bg-chrome-600 hover:text-ink"
            >
              ×
            </button>
          </div>
        ))}
      </div>

      <div className="mt-2 flex gap-1.5">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') add()
          }}
          maxLength={500}
          placeholder="z. B. Ich heiße Max Muster, Musterstr. 1, 12345 Musterstadt"
          className="min-w-0 flex-1 rounded-control border border-chrome-600 bg-chrome-900 px-2 py-1.5 text-ui text-ink placeholder:text-chrome-500 focus:border-primary focus:outline-none"
        />
        <button
          type="button"
          onClick={add}
          disabled={!draft.trim()}
          className="rounded-control bg-primary px-2.5 text-ui font-semibold text-white hover:bg-primary-hover disabled:opacity-40"
        >
          Merken
        </button>
      </div>

      {mem.items.length > 0 && (
        <button
          type="button"
          onClick={() => {
            if (window.confirm('Alle Erinnerungen löschen?')) save({ ...mem, items: [] })
          }}
          className="mt-3 text-ui-sm text-ink-muted underline-offset-2 hover:text-danger hover:underline"
        >
          Alle löschen
        </button>
      )}
      <p className="pt-3 text-ui-sm text-chrome-500">{LOCAL_NOTE}</p>
    </div>
  )
}
