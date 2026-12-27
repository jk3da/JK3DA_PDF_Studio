import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { usePdfStore } from '../../lib/state/store'
import { useClaudeStore } from '../../lib/claude/state'
import { MODES, useChatStore, type ChatBlock, type ChatMessage, type ChatView } from '../../lib/claude/chat'
import { modelLabel, tokensLabel, usagePercent } from '../../lib/claude/format'
import { goToPage } from '../../lib/view/navigate'
import { HistoryView, MemoryView } from './ClaudeChatViews'
import Composer from './claude/Composer'
import { MarkdownView } from './claude/Markdown'
import { CopyButton, Ico, Thinking, ToolStep } from './claude/parts'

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

const textOf = (blocks: ChatBlock[]): string =>
  blocks
    .map((b) => (b.kind === 'text' ? b.text : ''))
    .filter(Boolean)
    .join('\n\n')

function UserMessage({ m }: { m: ChatMessage }): JSX.Element {
  const text = textOf(m.blocks)
  return (
    <div data-msg="user" className="flex max-w-[92%] flex-col items-end gap-1 self-end">
      {m.blocks.map((b, i) =>
        b.kind === 'quote' ? (
          <button
            key={i}
            type="button"
            title={`Zu Seite ${b.page} springen`}
            onClick={() => goToPage(b.page)}
            className="flex max-w-full items-start gap-1.5 rounded-control border border-chrome-600 bg-chrome-700/60 px-2 py-1 text-left text-ui-sm text-ink-muted hover:border-chrome-500"
          >
            <Ico name="quote" size={13} className="mt-0.5 shrink-0 text-primary" />
            <span className="min-w-0">
              <span className="font-semibold text-[#c8ccd2]">Auswahl · S. {b.page}</span>
              <span className="line-clamp-3 break-words">{b.text}</span>
            </span>
          </button>
        ) : b.kind === 'image' ? (
          b.data ? (
            <img key={i} src={`data:${b.mime};base64,${b.data}`} alt="Angehängtes Bild" className="max-h-40 max-w-full rounded-control border border-chrome-600" />
          ) : (
            <span key={i} className="rounded-control border border-chrome-600 px-2 py-1 text-ui-sm text-ink-muted">Bild (im Verlauf nicht gespeichert)</span>
          )
        ) : null
      )}
      {text && <div className="whitespace-pre-wrap break-words rounded-panel bg-primary/90 px-2.5 py-1.5 text-ui text-white">{text}</div>}
    </div>
  )
}

const AssistantMessage = memo(function AssistantMessage({ m, live }: { m: ChatMessage; live: boolean }): JSX.Element {
  const text = textOf(m.blocks)
  return (
    <div data-msg="assistant" className="group/msg flex flex-col gap-1.5 text-ui leading-relaxed text-[#d4d7dc]">
      {m.blocks.map((b, i) => {
        const last = i === m.blocks.length - 1
        if (b.kind === 'text') return b.text ? <MarkdownView key={i} text={b.text} /> : null
        if (b.kind === 'thinking') return <Thinking key={i} text={b.text} live={live && last} />
        if (b.kind === 'tool') return <ToolStep key={b.id} b={b} />
        return null
      })}
      {text && !live && (
        <div className="-ml-1.5 flex h-6 items-center opacity-0 transition-opacity focus-within:opacity-100 group-hover/msg:opacity-100">
          <CopyButton text={text} label="Antwort kopieren" />
        </div>
      )}
    </div>
  )
})

function ApprovalCard(): JSX.Element | null {
  const approval = useChatStore((s) => s.approval)
  const answer = useChatStore((s) => s.answerApproval)
  if (!approval) return null
  return (
    <div data-testid="claude-approval" role="alertdialog" aria-label="Claude bittet um Erlaubnis" className="rounded-panel border border-warning/50 bg-warning/10 p-2.5">
      <div className="text-ui font-semibold text-ink">Claude möchte: {approval.title}</div>
      {approval.detail && (
        <pre className="mt-1.5 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-control bg-chrome-900 p-2 font-mono text-[11px] leading-[1.45] text-[#c8ccd2]">{approval.detail}</pre>
      )}
      <div className="mt-2 flex flex-wrap gap-1.5">
        <button type="button" data-testid="approve-once" onClick={() => answer('once')} className="h-7 rounded-control bg-primary px-2.5 text-ui-sm font-semibold text-white hover:bg-primary-hover">
          Erlauben
        </button>
        <button type="button" data-testid="approve-always" onClick={() => answer('always')} className="h-7 rounded-control border border-chrome-500 px-2.5 text-ui-sm text-ink hover:bg-chrome-700">
          In diesem Chat immer erlauben
        </button>
        <button type="button" data-testid="approve-deny" onClick={() => answer('deny')} className="h-7 rounded-control border border-chrome-500 px-2.5 text-ui-sm text-ink hover:bg-chrome-700">
          Ablehnen
        </button>
      </div>
    </div>
  )
}

function StatusLine(): JSX.Element {
  const activeModel = useChatStore((s) => s.activeModel)
  const usage = useChatStore((s) => s.usage)
  const mode = useChatStore((s) => s.mode)
  const pct = usage ? usagePercent(usage.tokens, usage.window) : null
  const parts: string[] = []
  if (activeModel) parts.push(modelLabel(activeModel))
  if (usage) parts.push(pct !== null ? `Gespräch zu ${pct} % belegt` : `${tokensLabel(usage.tokens)} Token im Gespräch`)
  parts.push(MODES.find((m) => m.id === mode)?.label ?? '')
  return (
    <div data-testid="claude-status" className="flex h-6 shrink-0 items-center gap-1.5 px-3 pb-1.5 text-[11px] text-ink-muted">
      {pct !== null && (
        <span className="h-1 w-10 overflow-hidden rounded-full bg-chrome-700" title={`${tokensLabel(usage?.tokens ?? 0)} Token`}>
          <span className={`block h-full ${pct >= 85 ? 'bg-warning' : 'bg-primary/70'}`} style={{ width: `${pct}%` }} />
        </span>
      )}
      <span className="truncate">{parts.filter(Boolean).join(' · ')}</span>
    </div>
  )
}

export default function ClaudeChat(): JSX.Element {
  const bridge = useClaudeStore((s) => s.status)
  const setBridge = useClaudeStore((s) => s.setStatus)
  const hasDoc = usePdfStore((s) => s.bytes !== null)
  const messages = useChatStore((s) => s.messages)
  const busy = useChatStore((s) => s.busy)
  const error = useChatStore((s) => s.error)
  const notice = useChatStore((s) => s.notice)
  const view = useChatStore((s) => s.view)
  const title = useChatStore((s) => s.title)
  const approval = useChatStore((s) => s.approval)
  const interrupted = useChatStore((s) => s.interrupted)
  const { send, retry, reset, setView } = useChatStore.getState()
  const [available, setAvailable] = useState<boolean | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  // Nur mitlaufen, wenn der Nutzer ohnehin am Ende liest.
  const stick = useRef(true)
  const [away, setAway] = useState(false)

  useEffect(() => {
    void window.jk3da.claudeChat.available().then(setAvailable)
  }, [])

  const toBottom = (): void => {
    const el = scrollRef.current
    if (!el) return
    stick.current = true
    setAway(false)
    el.scrollTo({ top: el.scrollHeight })
  }

  useLayoutEffect(() => {
    if (stick.current) scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight })
  }, [messages, busy, approval, error, notice, view])

  const lastRole = messages[messages.length - 1]?.role
  const count = messages.length
  // Eigene neue Nachricht: immer ans Ende.
  useLayoutEffect(() => {
    if (lastRole === 'user') toBottom()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count])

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
        data-testid="claude-new"
        onClick={() => void reset()}
        disabled={busy}
        title="Neuen Chat beginnen (der jetzige bleibt im Verlauf)"
        className="inline-flex items-center gap-1 rounded-control px-2 py-1 text-ui-sm text-ink-muted hover:bg-chrome-700 hover:text-ink disabled:opacity-40"
      >
        <Ico name="plus" size={12} /> Neu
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

  // Nach Fehler oder Stopp lässt sich die letzte eigene Nachricht noch einmal schicken.
  const canRetry = !busy && messages.length > 0 && (interrupted || messages[messages.length - 1]?.role === 'user')

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {header}
      {title && messages.length > 0 && (
        <div className="shrink-0 truncate border-b border-chrome-600/60 px-3 py-1 text-ui-sm text-ink-muted" title={title}>
          {title}
        </div>
      )}
      <div className="relative min-h-0 flex-1">
        <div
          ref={scrollRef}
          data-testid="claude-messages"
          onScroll={(e) => {
            const el = e.currentTarget
            const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 48
            stick.current = atEnd
            setAway(!atEnd)
          }}
          className="h-full overflow-y-auto p-3"
        >
          {messages.length === 0 && (
            <div className="flex flex-col gap-2 text-ui text-ink-muted">
              <p>Frag Claude etwas zum offenen Dokument{hasDoc ? '' : ' (öffne zuerst ein PDF)'}:</p>
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  disabled={!hasDoc || busy}
                  onClick={() => void send(s)}
                  className="rounded-panel border border-chrome-600 bg-chrome-700/60 px-2.5 py-2 text-left text-ui-sm text-[#c8ccd2] hover:border-primary disabled:opacity-40"
                >
                  {s}
                </button>
              ))}
              <p className="pt-1 text-ui-sm text-ink-muted">
                Tipp: Markiere Text im Dokument, um gezielt danach zu fragen. Bilder lassen sich einfügen oder hineinziehen. Unter dem
                Eingabefeld legst du fest, ob Claude ändern darf, vorher fragt oder nur liest.
              </p>
            </div>
          )}
          <div className="flex flex-col gap-3">
            {messages.map((m, i) =>
              m.role === 'user' ? <UserMessage key={m.id} m={m} /> : <AssistantMessage key={m.id} m={m} live={busy && i === messages.length - 1} />
            )}
            <ApprovalCard />
            {busy && !approval && (
              <div data-testid="claude-busy" className="flex items-center gap-1.5 text-ui-sm text-ink-muted">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary" /> Claude arbeitet …
              </div>
            )}
            {notice && <div className="rounded-control border border-chrome-500 bg-chrome-700/60 p-2 text-ui-sm text-ink-muted">{notice}</div>}
            {error && <div data-testid="claude-error" className="break-words rounded-control border border-danger/50 bg-danger/10 p-2 text-ui-sm text-[#f1b5b9]">{error}</div>}
            {canRetry && (
              <button
                type="button"
                data-testid="claude-retry"
                onClick={() => void retry()}
                className="inline-flex h-6 items-center gap-1 self-start rounded-control px-1.5 text-ui-sm text-ink-muted hover:bg-chrome-700 hover:text-ink"
              >
                <Ico name="retry" size={13} /> Letzte Nachricht erneut senden
              </button>
            )}
          </div>
        </div>
        {away && (
          <button
            type="button"
            data-testid="claude-to-end"
            onClick={toBottom}
            className="absolute bottom-2 left-1/2 inline-flex h-7 -translate-x-1/2 items-center gap-1 rounded-full border border-chrome-500 bg-chrome-900/95 px-2.5 text-ui-sm text-ink shadow-menu hover:bg-chrome-700"
          >
            <Ico name="down" size={12} /> Neueste
          </button>
        )}
      </div>

      <Composer />
      <StatusLine />
    </div>
  )
}
