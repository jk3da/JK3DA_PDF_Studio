// Eingabebereich des Claude-Fensters: Text, markierte Stelle aus dem Dokument,
// Bildanhänge, Arbeitsweise, Modell und Aufwand.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { EFFORTS, MODELS, MODES, useChatStore, type ChatMode } from '../../../lib/claude/chat'
import { MAX_QUOTE } from '../../../lib/claude/format'
import { MAX_IMAGES, toChatImage } from '../../../lib/claude/images'
import type { ChatImage } from '../../../../../shared/types'
import { Ico, Pick, type PickOption } from './parts'

// Der Entwurf überlebt das Umschalten auf „Eigenschaften“ und zurück.
const draft: { text: string; images: ChatImage[] } = { text: '', images: [] }

const MODE_OPTIONS: PickOption<ChatMode>[] = MODES.map((m) => ({ id: m.id, label: m.label, hint: m.hint }))
const MODEL_OPTIONS: PickOption<string | null>[] = MODELS.map((m) => ({ id: m.id, label: m.label, short: m.id === null ? 'Modell' : m.label }))
const EFFORT_OPTIONS: PickOption<string | null>[] = EFFORTS.map((e) => ({ id: e.id, label: e.label, short: e.id === null ? 'Aufwand' : e.label.replace('Aufwand: ', '') }))

const MAX_HEIGHT = 220

export default function Composer(): JSX.Element {
  const busy = useChatStore((s) => s.busy)
  const stopping = useChatStore((s) => s.stopping)
  const quote = useChatStore((s) => s.quote)
  const mode = useChatStore((s) => s.mode)
  const model = useChatStore((s) => s.model)
  const effort = useChatStore((s) => s.effort)
  const { send, stop, reset, setQuote, setPrefs } = useChatStore.getState()

  const [input, setInputState] = useState(draft.text)
  const [images, setImagesState] = useState<ChatImage[]>(draft.images)
  const [dragging, setDragging] = useState(false)
  const [hint, setHint] = useState<string | null>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  const file = useRef<HTMLInputElement>(null)

  const setInput = (v: string): void => {
    draft.text = v
    setInputState(v)
  }
  const setImages = (fn: (cur: ChatImage[]) => ChatImage[]): void => {
    setImagesState((cur) => {
      draft.images = fn(cur)
      return draft.images
    })
  }

  // Höhe wächst mit dem Text.
  useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight + 2, MAX_HEIGHT)}px`
  }, [input])

  // Im Dokument markierten Text als Bezug übernehmen (wie die Auswahl im Editor).
  useEffect(() => {
    const onUp = (e: PointerEvent): void => {
      const target = e.target instanceof Element ? e.target : null
      window.setTimeout(() => {
        const sel = window.getSelection()
        if (sel && !sel.isCollapsed && sel.rangeCount > 0) {
          const start = sel.getRangeAt(0).startContainer
          const el = start instanceof Element ? start : start.parentElement
          const pageEl = el?.closest('.textLayer')?.closest('[id^="pdf-page-"]')
          const text = sel.toString().replace(/\s+\n/g, '\n').trim()
          if (pageEl && text) setQuote({ text: text.slice(0, MAX_QUOTE), page: Number(pageEl.id.slice('pdf-page-'.length)) })
          return
        }
        // Klick ins Dokument ohne Auswahl: der Bezug ist aufgehoben.
        if (target?.closest('[id^="pdf-page-"]')) setQuote(null)
      }, 0)
    }
    document.addEventListener('pointerup', onUp)
    return () => document.removeEventListener('pointerup', onUp)
  }, [setQuote])

  const addFiles = useCallback(async (files: Blob[]): Promise<void> => {
    const pics = files.filter((f) => f.type.startsWith('image/'))
    if (pics.length === 0) return
    let failed = 0
    for (const f of pics) {
      const img = await toChatImage(f)
      if (!img) {
        failed++
        continue
      }
      setImages((cur) => (cur.length >= MAX_IMAGES ? cur : [...cur, img]))
    }
    if (draft.images.length >= MAX_IMAGES) setHint(`Höchstens ${MAX_IMAGES} Bilder pro Nachricht.`)
    else if (failed) setHint('Ein Bild konnte nicht gelesen werden.')
    else setHint(null)
  }, [])

  const submit = (): void => {
    if (busy) return
    const t = input.trim()
    if (t === '/clear' || t === '/neu') {
      setInput('')
      void reset()
      return
    }
    if (!t && images.length === 0 && !quote) return
    void send(t, images, quote)
    setInput('')
    setImages(() => [])
    setHint(null)
  }

  const recallLast = (): void => {
    const last = [...useChatStore.getState().messages].reverse().find((m) => m.role === 'user')
    const text = last?.blocks.map((b) => (b.kind === 'text' ? b.text : '')).join('') ?? ''
    if (text) setInput(text)
  }

  const canSend = !busy && (input.trim().length > 0 || images.length > 0 || quote !== null)

  return (
    <div
      data-testid="claude-composer"
      className="border-t border-chrome-600 p-2"
      onDragOver={(e) => {
        if (Array.from(e.dataTransfer.items).some((i) => i.kind === 'file' && i.type.startsWith('image/'))) {
          e.preventDefault()
          e.stopPropagation()
          setDragging(true)
        }
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        setDragging(false)
        const files = Array.from(e.dataTransfer.files).filter((f) => f.type.startsWith('image/'))
        if (files.length === 0) return
        e.preventDefault()
        e.stopPropagation()
        void addFiles(files)
      }}
    >
      <div className={`rounded-panel border bg-chrome-900 focus-within:border-primary ${dragging ? 'border-primary' : 'border-chrome-600'}`}>
        {(quote || images.length > 0) && (
          <div className="flex flex-wrap items-start gap-1.5 px-2 pt-2">
            {quote && (
              <div data-testid="claude-quote" className="flex max-w-full items-start gap-1.5 rounded-control border border-chrome-600 bg-chrome-700/60 py-1 pl-2 pr-1 text-ui-sm text-[#c8ccd2]" title={quote.text}>
                <Ico name="quote" size={13} className="mt-0.5 shrink-0 text-primary" />
                <span className="min-w-0">
                  <span className="font-semibold text-ink">Auswahl · S. {quote.page}</span>
                  <span className="line-clamp-2 break-words text-ink-muted">{quote.text}</span>
                </span>
                <button type="button" title="Auswahl nicht mitschicken" onClick={() => setQuote(null)} className="shrink-0 rounded-control p-0.5 text-ink-muted hover:bg-chrome-600 hover:text-ink">
                  <Ico name="x" size={12} />
                </button>
              </div>
            )}
            {images.map((img, i) => (
              <div key={i} className="group relative h-12 w-12 overflow-hidden rounded-control border border-chrome-600">
                <img src={`data:${img.mime};base64,${img.data}`} alt="Angehängtes Bild" className="h-full w-full object-cover" />
                <button
                  type="button"
                  title="Bild entfernen"
                  onClick={() => setImages((cur) => cur.filter((_, k) => k !== i))}
                  className="absolute right-0 top-0 rounded-bl-control bg-chrome-900/90 p-0.5 text-ink opacity-0 focus:opacity-100 group-hover:opacity-100"
                >
                  <Ico name="x" size={11} />
                </button>
              </div>
            ))}
          </div>
        )}

        <textarea
          ref={area}
          data-testid="claude-input"
          value={input}
          rows={2}
          onChange={(e) => setInput(e.target.value)}
          onPaste={(e) => {
            const files = Array.from(e.clipboardData.items)
              .filter((i) => i.kind === 'file' && i.type.startsWith('image/'))
              .map((i) => i.getAsFile())
              .filter((f): f is File => f !== null)
            if (files.length === 0) return
            e.preventDefault()
            void addFiles(files)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              submit()
            } else if (e.key === 'Escape' && busy) {
              e.preventDefault()
              void stop()
            } else if (e.key === 'ArrowUp' && input === '') {
              e.preventDefault()
              recallLast()
            }
          }}
          placeholder="Frag Claude zum Dokument …"
          className="block w-full resize-none bg-transparent px-2.5 pb-1 pt-2 text-ui text-ink placeholder:text-chrome-500 focus:outline-none"
        />

        <div className="flex flex-wrap items-center gap-0.5 px-1 pb-1">
          <Pick testId="claude-mode" title="Arbeitsweise: Was darf Claude?" value={mode} options={MODE_OPTIONS} onChange={(v) => setPrefs({ mode: v })} />
          <Pick testId="claude-model" title="Modell (gilt ab der nächsten Nachricht)" value={model} options={MODEL_OPTIONS} onChange={(v) => setPrefs({ model: v })} />
          <Pick testId="claude-effort" title="Wie gründlich Claude nachdenkt (gilt ab der nächsten Nachricht)" value={effort} options={EFFORT_OPTIONS} onChange={(v) => setPrefs({ effort: v })} />
          <div className="flex-1" />
          <input
            ref={file}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            multiple
            hidden
            onChange={(e) => {
              void addFiles(Array.from(e.target.files ?? []))
              e.target.value = ''
            }}
          />
          <button
            type="button"
            title="Bild anhängen (auch per Einfügen oder Hineinziehen)"
            onClick={() => file.current?.click()}
            className="grid h-7 w-7 place-items-center rounded-control text-ink-muted hover:bg-chrome-700 hover:text-ink disabled:opacity-40"
          >
            <Ico name="clip" size={15} />
          </button>
          {busy ? (
            <button
              type="button"
              data-testid="claude-stop"
              title="Stopp (Esc)"
              disabled={stopping}
              onClick={() => void stop()}
              className="grid h-7 w-7 place-items-center rounded-control border border-chrome-500 text-ink hover:bg-chrome-700 disabled:opacity-50"
            >
              <Ico name="stop" size={15} />
            </button>
          ) : (
            <button
              type="button"
              data-testid="claude-send"
              title="Senden (Enter) · neue Zeile mit Umschalt+Enter"
              disabled={!canSend}
              onClick={submit}
              className="grid h-7 w-7 place-items-center rounded-control bg-primary text-white hover:bg-primary-hover disabled:opacity-40"
            >
              <Ico name="send" size={15} />
            </button>
          )}
        </div>
      </div>
      {hint && <p className="px-1 pt-1 text-ui-sm text-warning">{hint}</p>}
    </div>
  )
}
