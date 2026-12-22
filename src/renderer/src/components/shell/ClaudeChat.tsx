import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { usePdfStore } from '../../lib/state/store'
import { useClaudeStore } from '../../lib/claude/state'
import { useChatStore, type ChatBlock, type ChatView } from '../../lib/claude/chat'
import { HistoryView, MemoryView } from './ClaudeChatViews'

const VIEWS: { id: ChatView; label: string }[] = [
  { id: 'chat', label: 'Chat' },
  { id: 'history', label: 'Verlauf' },
  { id: 'memory', label: 'Erinnerungen' }
]

const SUGGESTIONS = [
  'Was steht in diesem PDF?',
  'Füll das Formular für mich aus — frag nach, was du brauchst.',
  'Fasse das Dokument in 5 Punkten zusammen.',
  'Markiere alle Beträge und Daten gelb.'
]

/** Minimales Markdown: **fett**, `code`, Aufzählungen. */
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) return <b key={i} className="font-semibold text-ink">{part.slice(2, -2)}</b>
    if (part.startsWith('`') && part.endsWith('`')) return <code key={i} className="rounded bg-chrome-900 px-1 font-mono text-[11.5px]">{part.slice(1, -1)}</code>
    return <Fragment key={i}>{part}</Fragment>
  })
}

function Markdown({ text }: { text: string }): JSX.Element {
  const lines = text.split('\n')
  return (
    <div className="flex flex-col gap-1">
      {lines.map((l, i) => {
        const bullet = /^\s*([-*•]|\d+\.)\s+/.exec(l)
        if (bullet) {
          return (
            <div key={i} className="flex gap-1.5 pl-1">
              <span className="text-ink-muted">{/\d/.test(bullet[1]) ? bullet[1] : '•'}</span>
              <span>{inline(l.slice(bullet[0].length))}</span>
            </div>
          )
        }
        const h = /^#{1,4}\s+(.*)$/.exec(l)
        if (h) return <div key={i} className="font-semibold text-ink">{inline(h[1])}</div>
        return l.trim() ? <div key={i}>{inline(l)}</div> : <div key={i} className="h-1" />
      })}
    </div>
  )
}

function ToolChip({ b }: { b: Extract<ChatBlock, { kind: 'tool' }> }): JSX.Element {
  const cls =
    b.status === 'running' ? 'border-primary/50 text-[#c8ccd2]' : b.status === 'ok' ? 'border-chrome-600 text-ink-muted' : 'border-danger/60 text-danger'
  return (
    <div className={`inline-flex items-center gap-1.5 self-start rounded-full border px-2 py-0.5 text-[11px] ${cls}`}>
      {b.status === 'running' ? <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary" /> : <span>{b.status === 'ok' ? '✓' : '✗'}</span>}
      {b.title}
    </div>
  )
}

export default function ClaudeChat(): JSX.Element {
  const bridge = useClaudeStore((s) => s.status)
  const setBridge = useClaudeStore((s) => s.setStatus)
  const hasDoc = usePdfStore((s) => s.bytes !== null)
  const { messages, busy, error, notice, send, stop, reset, view, setView } = useChatStore()
  const [input, setInput] = useState('')
  const [available, setAvailable] = useState<boolean | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    void window.jk3da.claudeChat.available().then(setAvailable)
  }, [])

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight })
  }, [messages, busy])

  const submit = (text = input): void => {
    if (!text.trim() || busy) return
    setInput('')
    void send(text)
  }

  if (available === false) {
    return (
      <div className="flex-1 overflow-y-auto p-3.5 text-ui text-ink-muted">
        <p className="font-semibold text-ink">Claude Code nicht gefunden</p>
        <p className="mt-1.5">
          Das Seitenfenster nutzt Claude Code mit deiner Claude-Anmeldung (kein API-Schlüssel nötig). Installiere Claude Code,
          starte einmal <code className="font-mono">claude</code> im Terminal zum Anmelden und öffne dieses Fenster neu.
        </p>
      </div>
    )
  }

  if (!bridge?.running) {
    return (
      <div className="flex-1 overflow-y-auto p-3.5 text-ui text-ink-muted">
        <p className="font-semibold text-ink">Claude im Seitenfenster</p>
        <p className="mt-1.5">
          Claude kann das offene Dokument lesen, ansehen, Formulare ausfüllen, Anmerkungen setzen und speichern — du siehst
          alles live und kannst mit Strg+Z zurück. Claude bekommt nur die PDF-Studio-Werkzeuge, kein Terminal und keine Dateien.
        </p>
        <p className="mt-2 rounded-control border border-warning/40 bg-warning/10 p-2 text-ui-sm text-[#e6d3a3]">
          Was Claude liest, geht an Claude (über deine Claude-Code-Anmeldung). Die App selbst bleibt offline.
        </p>
        {bridge?.error && <p className="mt-2 text-ui-sm text-danger">{bridge.error}</p>}
        <button
          type="button"
          onClick={() => void window.jk3da.claude.setEnabled(true).then(setBridge)}
          className="mt-3 inline-flex h-8 items-center gap-2 rounded-control bg-primary px-3 text-ui font-semibold text-white hover:bg-primary-hover"
        >
          Claude-Steuerung einschalten
        </button>
      </div>
    )
  }

  const header = (
    <div className="flex h-9 shrink-0 items-center gap-0.5 border-b border-chrome-600 px-1.5">
      {VIEWS.map((v) => (
        <button
          key={v.id}
          type="button"
          onClick={() => setView(v.id)}
          className={`rounded-control px-2 py-1 text-ui-sm ${view === v.id ? 'bg-chrome-700 font-semibold text-ink' : 'text-ink-muted hover:bg-chrome-700/60 hover:text-ink'}`}
        >
          {v.label}
        </button>
      ))}
      <div className="flex-1" />
      <button
        type="button"
        onClick={() => void reset()}
        disabled={busy}
        title="Neuen Chat beginnen (der jetzige bleibt im Verlauf)"
        className="rounded-control px-2 py-1 text-ui-sm text-ink-muted hover:bg-chrome-700 hover:text-ink disabled:opacity-40"
      >
        + Neu
      </button>
    </div>
  )

  if (view !== 'chat') {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        {header}
        {view === 'history' ? <HistoryView /> : <MemoryView />}
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {header}
      <div ref={scrollRef} className="flex-1 overflow-y-auto p-3">
        {messages.length === 0 && (
          <div className="flex flex-col gap-2 text-ui text-ink-muted">
            <p>Frag Claude etwas zum offenen Dokument{hasDoc ? '' : ' (öffne zuerst ein PDF)'}:</p>
            {SUGGESTIONS.map((s) => (
              <button
                key={s}
                type="button"
                disabled={!hasDoc}
                onClick={() => submit(s)}
                className="rounded-panel border border-chrome-600 bg-chrome-700/60 px-2.5 py-2 text-left text-ui-sm text-[#c8ccd2] hover:border-primary disabled:opacity-40"
              >
                {s}
              </button>
            ))}
          </div>
        )}
        <div className="flex flex-col gap-3">
          {messages.map((m) =>
            m.role === 'user' ? (
              <div key={m.id} className="self-end whitespace-pre-wrap rounded-panel bg-primary/90 px-2.5 py-1.5 text-ui text-white">
                {m.blocks.map((b) => (b.kind === 'text' ? b.text : '')).join('')}
              </div>
            ) : (
              <div key={m.id} className="flex flex-col gap-1.5 text-ui leading-relaxed text-[#d4d7dc]">
                {m.blocks.map((b, i) => (b.kind === 'text' ? (b.text ? <Markdown key={i} text={b.text} /> : null) : <ToolChip key={i} b={b} />))}
              </div>
            )
          )}
          {busy && (
            <div className="flex items-center gap-1.5 text-ui-sm text-ink-muted">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary" /> Claude arbeitet …
            </div>
          )}
          {notice && <div className="rounded-control border border-chrome-500 bg-chrome-700/60 p-2 text-ui-sm text-ink-muted">{notice}</div>}
          {error && <div className="rounded-control border border-danger/50 bg-danger/10 p-2 text-ui-sm text-[#f1b5b9]">{error}</div>}
        </div>
      </div>

      <div className="border-t border-chrome-600 p-2.5">
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              submit()
            }
          }}
          rows={3}
          placeholder="Nachricht an Claude … (Enter senden, Shift+Enter neue Zeile)"
          className="w-full resize-none rounded-control border border-chrome-600 bg-chrome-900 px-2.5 py-2 text-ui text-ink placeholder:text-chrome-500 focus:border-primary focus:outline-none"
        />
        <div className="mt-1.5 flex items-center gap-2">
          <div className="flex-1" />
          {busy ? (
            <button type="button" onClick={() => void stop()} className="inline-flex h-8 items-center gap-1.5 rounded-control border border-chrome-500 px-3 text-ui font-semibold text-ink hover:bg-chrome-700">
              Stopp
            </button>
          ) : (
            <button
              type="button"
              onClick={() => submit()}
              disabled={!input.trim()}
              className="inline-flex h-8 items-center gap-1.5 rounded-control bg-primary px-3 text-ui font-semibold text-white hover:bg-primary-hover disabled:opacity-40"
            >
              Senden
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
