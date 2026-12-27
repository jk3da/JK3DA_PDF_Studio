// Kleine Bausteine des Claude-Fensters: Symbole, Kopieren-Knopf, Auswahlmenü,
// Werkzeugschritt und Überlegung.
import { memo, useEffect, useRef, useState } from 'react'
import { DECLINED_REPLY, READ_ONLY_REPLY, type ChatBlock } from '../../../lib/claude/chat'

const PATHS: Record<string, string> = {
  copy: 'M9 9h10v11H9z M5 15V4h10',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  chevron: 'M9 6l6 6-6 6',
  send: 'M12 19V5 M6 11l6-6 6 6',
  stop: 'M7.5 7.5h9v9h-9z',
  clip: 'M20 11.5l-7.8 7.8a5 5 0 0 1-7-7l8.1-8.1a3.3 3.3 0 0 1 4.7 4.7l-8 8a1.7 1.7 0 0 1-2.4-2.4l7.2-7.2',
  x: 'M6 6l12 12 M18 6L6 18',
  retry: 'M4 12a8 8 0 1 0 2.6-5.9 M4 4v4.5h4.5',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z M20 20l-4-4',
  pencil: 'M4 20l1-4L16.5 4.5l3 3L8 19z M14 7l3 3',
  trash: 'M5 7h14 M9 7V4h6v3 M7 7l1 13h8l1-13',
  down: 'M12 5v14 M6 13l6 6 6-6',
  quote: 'M4 17v-5a5 5 0 0 1 5-5 M4 12h5v5H4z M14 17v-5a5 5 0 0 1 5-5 M14 12h5v5h-5z',
  plus: 'M12 5v14 M5 12h14',
  block: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M5.7 5.7l12.6 12.6'
}

export function Ico({ name, size = 14, className }: { name: string; size?: number; className?: string }): JSX.Element {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden className={className}>
      <path d={PATHS[name] ?? ''} />
    </svg>
  )
}

export function CopyButton({ text, label = 'Kopieren', quiet = false }: { text: string; label?: string; quiet?: boolean }): JSX.Element {
  const [done, setDone] = useState(false)
  const timer = useRef<number>()
  useEffect(() => () => window.clearTimeout(timer.current), [])
  return (
    <button
      type="button"
      title={label}
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setDone(true)
          window.clearTimeout(timer.current)
          timer.current = window.setTimeout(() => setDone(false), 1400)
        })
      }}
      className="inline-flex h-6 items-center gap-1 rounded-control px-1.5 text-ui-sm text-ink-muted hover:bg-chrome-700 hover:text-ink"
    >
      <Ico name={done ? 'check' : 'copy'} size={13} />
      {done ? 'Kopiert' : quiet ? '' : label}
    </button>
  )
}

export interface PickOption<T> {
  id: T
  label: string
  /** Kurzform für den Knopf selbst. */
  short?: string
  hint?: string
}

/** Kleines Auswahlmenü, das nach oben aufklappt (sitzt unter dem Eingabefeld). */
export function Pick<T extends string | null>({
  value,
  options,
  onChange,
  title,
  testId
}: {
  value: T
  options: PickOption<T>[]
  onChange: (v: T) => void
  title: string
  testId?: string
}): JSX.Element {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent): void => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setOpen(false)
      }
    }
    document.addEventListener('pointerdown', away, true)
    document.addEventListener('keydown', key, true)
    return () => {
      document.removeEventListener('pointerdown', away, true)
      document.removeEventListener('keydown', key, true)
    }
  }, [open])

  const cur = options.find((o) => o.id === value) ?? options[0]
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        title={title}
        data-testid={testId}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={`inline-flex h-6 items-center gap-0.5 rounded-control px-1.5 text-ui-sm hover:bg-chrome-700 hover:text-ink ${open ? 'bg-chrome-700 text-ink' : 'text-[#9aa3af]'}`}
      >
        {cur.short ?? cur.label}
        <Ico name="chevron" size={11} className="-rotate-90 opacity-70" />
      </button>
      {open && (
        <div role="listbox" aria-label={title} className="absolute bottom-full left-0 z-50 mb-1 w-max min-w-[180px] max-w-[280px] rounded-panel border border-chrome-600 bg-chrome-900 p-1 shadow-menu">
          {options.map((o) => (
            <button
              key={String(o.id)}
              type="button"
              role="option"
              aria-selected={o.id === value}
              onClick={() => {
                onChange(o.id)
                setOpen(false)
              }}
              className="flex w-full flex-col gap-0.5 rounded-control px-2 py-1.5 text-left hover:bg-chrome-700"
            >
              <span className="flex items-center gap-1.5 text-ui text-ink">
                {o.label}
                {o.id === value && <Ico name="check" size={13} className="text-primary" />}
              </span>
              {o.hint && <span className="whitespace-normal text-ui-sm text-ink-muted">{o.hint}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

type ToolBlock = Extract<ChatBlock, { kind: 'tool' }>

function Detail({ label, text }: { label: string; text: string }): JSX.Element {
  return (
    <div>
      <div className="mb-0.5 flex items-center justify-between">
        <span className="text-[10.5px] font-semibold uppercase tracking-wide text-ink-muted">{label}</span>
        <CopyButton text={text} quiet />
      </div>
      <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-control bg-chrome-900 p-2 font-mono text-[11px] leading-[1.45] text-[#c8ccd2]">{text}</pre>
    </div>
  )
}

/** Ein Schritt, den Claude mit einem Werkzeug der App ausgeführt hat — aufklappbar. */
export const ToolStep = memo(function ToolStep({ b }: { b: ToolBlock }): JSX.Element {
  const [open, setOpen] = useState(false)
  const input = b.input && b.input.trim() !== '{}' ? b.input : ''
  const refusedByMode = b.result?.startsWith(READ_ONLY_REPLY) === true
  const refusedByUser = b.result?.startsWith(DECLINED_REPLY) === true
  const result = refusedByMode
    ? 'Nicht ausgeführt: Die Arbeitsweise steht auf „Nur lesen“.'
    : refusedByUser
      ? 'Nicht ausgeführt: Du hast diesen Schritt abgelehnt.'
      : (b.result ?? '')
  const note = b.status === 'denied' ? 'nicht erlaubt' : b.status === 'error' ? 'fehlgeschlagen' : ''
  const tone = b.status === 'error' ? 'border-danger/50' : b.status === 'denied' ? 'border-warning/40' : b.status === 'running' ? 'border-primary/50' : 'border-chrome-600'
  const can = !!input || !!result
  return (
    <div data-tool-step={b.status} className={`rounded-control border bg-chrome-700/30 ${tone}`}>
      <button
        type="button"
        disabled={!can}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-1.5 px-2 py-1 text-left text-ui-sm text-[#c8ccd2] enabled:hover:text-ink"
      >
        {b.status === 'running' ? (
          <span className="mx-[3px] h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-primary" />
        ) : (
          <Ico
            name={b.status === 'ok' ? 'check' : b.status === 'denied' ? 'block' : 'x'}
            size={13}
            className={`shrink-0 ${b.status === 'ok' ? 'text-success' : b.status === 'denied' ? 'text-warning' : 'text-danger'}`}
          />
        )}
        <span className="min-w-0 flex-1 truncate">{b.title}</span>
        {note && <span className={`shrink-0 text-[11px] ${b.status === 'denied' ? 'text-warning' : 'text-danger'}`}>{note}</span>}
        {can && <Ico name="chevron" size={12} className={`shrink-0 text-ink-muted transition-transform ${open ? 'rotate-90' : ''}`} />}
      </button>
      {open && (
        <div className="flex flex-col gap-2 border-t border-chrome-600 px-2 py-1.5">
          {input && <Detail label="Eingabe" text={input} />}
          {result && <Detail label="Ergebnis" text={result} />}
        </div>
      )}
    </div>
  )
})

/** Claudes Überlegungen: standardmäßig eingeklappt. */
export function Thinking({ text, live }: { text: string; live: boolean }): JSX.Element | null {
  const [open, setOpen] = useState(false)
  if (!text.trim() && !live) return null
  return (
    <div>
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="inline-flex items-center gap-1 text-ui-sm text-ink-muted hover:text-ink">
        <Ico name="chevron" size={12} className={`transition-transform ${open ? 'rotate-90' : ''}`} />
        {live ? 'Claude überlegt …' : 'Überlegung'}
      </button>
      {open && text.trim() && <div className="mt-1 whitespace-pre-wrap break-words border-l-2 border-chrome-600 pl-2.5 text-ui-sm italic text-ink-muted">{text}</div>}
    </div>
  )
}
