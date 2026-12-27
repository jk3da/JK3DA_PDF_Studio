import { create } from 'zustand'
import type { ChatBlock, ChatHistorySummary, ChatImage, ChatMessage, ClaudeChatEvent } from '../../../../shared/types'
import { CLAUDE_TOOLS, PANEL_TOOLS } from '../../../../shared/claudeTools'
import { usePdfStore } from '../state/store'
import { composeOutgoing, type Quote } from './format'

export type { ChatBlock, ChatMessage, ChatImage }

export type ChatView = 'chat' | 'history' | 'memory'

/** Wie weit Claude im Seitenfenster gehen darf. */
export type ChatMode = 'auto' | 'ask' | 'read'

export const MODES: { id: ChatMode; label: string; hint: string }[] = [
  { id: 'auto', label: 'Ändern erlaubt', hint: 'Claude ändert das Dokument direkt — alles lässt sich mit Strg+Z zurücknehmen.' },
  { id: 'ask', label: 'Vorher fragen', hint: 'Claude fragt vor jeder Änderung und vor dem Speichern um Erlaubnis.' },
  { id: 'read', label: 'Nur lesen', hint: 'Claude darf lesen und ansehen, aber nichts ändern oder speichern.' }
]

/** Kurznamen, die Claude Code selbst auf das jeweils neueste Modell abbildet. */
export const MODELS: { id: string | null; label: string }[] = [
  { id: null, label: 'Standard-Modell' },
  { id: 'fable', label: 'Fable' },
  { id: 'opus', label: 'Opus' },
  { id: 'sonnet', label: 'Sonnet' },
  { id: 'haiku', label: 'Haiku' }
]

export const EFFORTS: { id: string | null; label: string }[] = [
  { id: null, label: 'Aufwand: Standard' },
  { id: 'low', label: 'Aufwand: niedrig' },
  { id: 'medium', label: 'Aufwand: mittel' },
  { id: 'high', label: 'Aufwand: hoch' },
  { id: 'xhigh', label: 'Aufwand: sehr hoch' },
  { id: 'max', label: 'Aufwand: maximal' }
]

/** Eine Änderung, für die Claude gerade um Erlaubnis bittet. */
export interface Approval {
  tool: string
  title: string
  /** Was genau geschehen soll (lesbar aufbereitet). */
  detail: string
}

export type ApprovalAnswer = 'once' | 'always' | 'deny'

interface Prefs {
  model: string | null
  effort: string | null
  mode: ChatMode
}

interface ChatState extends Prefs {
  messages: ChatMessage[]
  busy: boolean
  stopping: boolean
  error: string | null
  /** Hinweis (kein Fehler), z. B. „alter Chat bei Claude abgelaufen“. */
  notice: string | null
  /** Der letzte Durchgang wurde gestoppt oder ist abgebrochen — „erneut senden“ anbieten. */
  interrupted: boolean
  /** Eigene ID des aktuellen Chats (null = noch nichts gesendet). */
  chatId: string | null
  sessionId: string | null
  title: string
  doc: string | null
  created: number
  view: ChatView
  history: ChatHistorySummary[]
  /** Modell, mit dem Claude tatsächlich antwortet (meldet Claude Code selbst). */
  activeModel: string | null
  /** Belegung des Gesprächsspeichers nach der letzten Antwort. */
  usage: { tokens: number; window: number | null } | null
  approval: Approval | null
  /** Werkzeuge, die in diesem Chat ohne weitere Rückfrage laufen dürfen. */
  alwaysAllow: string[]
  /** Im Dokument markierte Stelle, die mit der nächsten Nachricht mitgeht. */
  quote: Quote | null
  setQuote: (q: Quote | null) => void
  send: (text: string, images?: ChatImage[], quote?: Quote | null) => Promise<void>
  retry: () => Promise<void>
  stop: () => Promise<void>
  reset: () => Promise<void>
  handle: (ev: ClaudeChatEvent) => void
  setView: (v: ChatView) => void
  setPrefs: (p: Partial<Prefs>) => void
  answerApproval: (a: ApprovalAnswer) => void
  refreshHistory: () => Promise<void>
  loadChat: (id: string) => Promise<void>
  deleteChat: (id: string) => Promise<void>
  renameChat: (id: string, title: string) => Promise<void>
  persist: () => Promise<void>
}

const PREFIX = 'mcp__jk3da-pdf-studio__'
const ALL_TOOLS = [...CLAUDE_TOOLS, ...PANEL_TOOLS]
const MAX_INPUT = 4000
const MAX_RESULT = 6000
let nextId = 1

const shortName = (name: string): string => (name.startsWith(PREFIX) ? name.slice(PREFIX.length) : name)

function toolTitle(name: string): string {
  const short = shortName(name)
  return ALL_TOOLS.find((t) => t.name === short)?.title ?? short
}

/** Werkzeuge, die nur die Ansicht wechseln — sie ändern kein Dokument. */
const VIEW_ONLY = new Set(['go_to_page', 'switch_document', 'open_document'])

/** Ändert dieses Werkzeug etwas (Dokument, Datei, Erinnerungen)? */
export function toolChanges(name: string): boolean {
  const short = shortName(name)
  if (VIEW_ONLY.has(short)) return false
  const def = ALL_TOOLS.find((t) => t.name === short)
  return def?.annotations?.readOnlyHint !== true
}

export const READ_ONLY_REPLY =
  'Blocked: the user has set the side panel to "Nur lesen" (read-only), so nothing may be changed or saved. Do not retry. Tell the user what you would do and that they can switch the mode below the chat to allow it.'
export const DECLINED_REPLY = 'Declined: the user did not allow this action. Do not retry it unless the user asks for it again.'

const clip = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max)}\n… (gekürzt)` : s)

function pretty(input: unknown): string {
  try {
    return clip(typeof input === 'string' ? input : JSON.stringify(input, null, 2), MAX_INPUT)
  } catch {
    return ''
  }
}

/** Letzte Assistant-Nachricht immutabel ändern. */
function patchLast(messages: ChatMessage[], fn: (blocks: ChatBlock[]) => ChatBlock[]): ChatMessage[] {
  const last = messages[messages.length - 1]
  if (!last || last.role !== 'assistant') {
    return [...messages, { id: nextId++, role: 'assistant', blocks: fn([]) }]
  }
  return [...messages.slice(0, -1), { ...last, blocks: fn(last.blocks) }]
}

/** Einen Werkzeug-Schritt (per ID) in allen Nachrichten ändern. */
function patchTool(messages: ChatMessage[], id: string, fn: (b: Extract<ChatBlock, { kind: 'tool' }>) => ChatBlock): ChatMessage[] {
  return messages.map((m) =>
    m.role !== 'assistant' || !m.blocks.some((b) => b.kind === 'tool' && b.id === id)
      ? m
      : { ...m, blocks: m.blocks.map((b) => (b.kind === 'tool' && b.id === id ? fn(b) : b)) }
  )
}

/** Schritte, die nie ein Ergebnis bekamen (Stopp, Abbruch), nicht ewig „laufen“ lassen. */
function settle(messages: ChatMessage[]): ChatMessage[] {
  return messages.map((m) =>
    m.blocks.some((b) => b.kind === 'tool' && b.status === 'running')
      ? { ...m, blocks: m.blocks.map((b): ChatBlock => (b.kind === 'tool' && b.status === 'running' ? { ...b, status: 'error', result: b.result ?? 'Abgebrochen.' } : b)) }
      : m
  )
}

const ERRORS: Record<string, string> = {
  'bridge-off': 'Die Claude-Steuerung ist aus. Bitte oben einschalten.',
  'claude-missing': 'Claude Code wurde nicht gefunden. Bitte Claude Code installieren und einmal im Terminal anmelden (claude).',
  'start-failed': 'Claude konnte nicht gestartet werden.'
}

const FRESH = { chatId: null, sessionId: null, title: '', doc: null, created: 0, usage: null, alwaysAllow: [] as string[] }

function newId(): string {
  return typeof crypto?.randomUUID === 'function' ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

// Persönliche Voreinstellungen des Fensters (nur auf diesem PC, im Profil des Nutzers).
const PREFS_KEY = 'jk3da.claude.prefs'
function loadPrefs(): Prefs {
  const fallback: Prefs = { model: null, effort: null, mode: 'auto' }
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as Partial<Prefs>
    return {
      model: MODELS.some((m) => m.id === p.model) ? (p.model ?? null) : null,
      effort: EFFORTS.some((e) => e.id === p.effort) ? (p.effort ?? null) : null,
      mode: MODES.some((m) => m.id === p.mode) ? (p.mode as ChatMode) : 'auto'
    }
  } catch {
    return fallback
  }
}

/** Wartende Rückfrage: wird mit der Antwort des Nutzers aufgelöst. */
let answer: ((a: ApprovalAnswer) => void) | null = null
/** Länger wartet eine Rückfrage nicht (danach gilt sie als abgelehnt). */
const APPROVAL_TIMEOUT_MS = 4 * 60 * 1000

/** Lesbare Beschreibung dessen, was ein Werkzeug tun soll. */
function describe(args: Record<string, unknown>): string {
  const lines: string[] = []
  for (const [k, v] of Object.entries(args)) {
    if (Array.isArray(v)) {
      lines.push(`${k}: ${v.length} ${v.length === 1 ? 'Eintrag' : 'Einträge'}`)
      for (const item of v.slice(0, 6)) lines.push(`  · ${clip(typeof item === 'string' ? item : JSON.stringify(item), 140)}`)
      if (v.length > 6) lines.push(`  · … und ${v.length - 6} weitere`)
    } else lines.push(`${k}: ${clip(typeof v === 'string' ? v : JSON.stringify(v), 200)}`)
  }
  return lines.join('\n')
}

/**
 * Entscheidet für einen Werkzeug-Aufruf aus dem Seitenfenster, ob er laufen darf —
 * je nach gewählter Arbeitsweise sofort, nach Rückfrage oder gar nicht.
 */
export async function gateTool(tool: string, args: Record<string, unknown>): Promise<'allow' | 'read-only' | 'declined'> {
  if (!toolChanges(tool)) return 'allow'
  const s = useChatStore.getState()
  if (s.mode === 'read') return 'read-only'
  // Das Schwärzen fragt in jedem Fall selbst noch einmal nach — keine doppelte Rückfrage.
  if (s.mode === 'auto' || s.alwaysAllow.includes(tool) || tool === 'apply_redactions') return 'allow'
  // Die Rückfrage muss sichtbar sein.
  usePdfStore.getState().setRightTab('claude')
  useChatStore.setState({ approval: { tool, title: toolTitle(tool), detail: describe(args) }, view: 'chat' })
  const a = await new Promise<ApprovalAnswer>((resolve) => {
    const timer = window.setTimeout(() => resolve('deny'), APPROVAL_TIMEOUT_MS)
    answer = (v) => {
      window.clearTimeout(timer)
      resolve(v)
    }
  })
  answer = null
  useChatStore.setState((st) => ({ approval: null, alwaysAllow: a === 'always' ? [...st.alwaysAllow, tool] : st.alwaysAllow }))
  return a === 'deny' ? 'declined' : 'allow'
}

/** Gespeichert wird ohne Bilddaten — der Verlauf bleibt klein. */
const forHistory = (messages: ChatMessage[]): ChatMessage[] =>
  messages.map((m) => (m.blocks.some((b) => b.kind === 'image' && b.data) ? { ...m, blocks: m.blocks.map((b) => (b.kind === 'image' ? { ...b, data: '' } : b)) } : m))

export const useChatStore = create<ChatState>((set, get) => ({
  messages: [],
  busy: false,
  stopping: false,
  error: null,
  notice: null,
  interrupted: false,
  ...FRESH,
  ...loadPrefs(),
  activeModel: null,
  approval: null,
  quote: null,
  view: 'chat',
  history: [],

  setQuote: (quote) => set({ quote }),

  setPrefs: (p) => {
    set(p)
    const { model, effort, mode } = get()
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ model, effort, mode }))
    } catch {
      /* Speicher nicht verfügbar — gilt dann nur für diese Sitzung */
    }
  },

  answerApproval: (a) => answer?.(a),

  send: async (text, images = [], quote = null) => {
    const t = text.trim()
    if ((!t && images.length === 0 && !quote) || get().busy) return
    if (!get().chatId) {
      const oneLine = (t || (quote ? quote.text : 'Bild')).replace(/\s+/g, ' ')
      set({
        chatId: newId(),
        created: Date.now(),
        title: oneLine.length > 80 ? `${oneLine.slice(0, 77)}…` : oneLine,
        doc: usePdfStore.getState().name
      })
    }
    const blocks: ChatBlock[] = [
      ...(quote ? [{ kind: 'quote', text: quote.text, page: quote.page } as ChatBlock] : []),
      ...images.map((i): ChatBlock => ({ kind: 'image', mime: i.mime, data: i.data })),
      { kind: 'text', text: t }
    ]
    set((s) => ({
      messages: [...s.messages, { id: nextId++, role: 'user', blocks }],
      busy: true,
      error: null,
      notice: null,
      interrupted: false,
      quote: null,
      view: 'chat'
    }))
    void get().persist()
    const { model, effort } = get()
    const r = await window.jk3da.claudeChat.send(composeOutgoing(t, quote, images.length), { model, effort }, images)
    if (!r.ok) set({ busy: false, interrupted: true, error: ERRORS[r.error] ?? r.error })
  },

  // Letzte eigene Nachricht noch einmal schicken (nach Fehler oder Stopp).
  retry: async () => {
    const s = get()
    if (s.busy) return
    const last = [...s.messages].reverse().find((m) => m.role === 'user')
    if (!last) return
    const text = last.blocks.map((b) => (b.kind === 'text' ? b.text : '')).join('')
    const images = last.blocks.flatMap((b) => (b.kind === 'image' && b.data ? [{ mime: b.mime, data: b.data }] : []))
    const q = last.blocks.find((b): b is Extract<ChatBlock, { kind: 'quote' }> => b.kind === 'quote')
    // Die alte Fassung samt halber Antwort ersetzen.
    set({ messages: s.messages.slice(0, s.messages.indexOf(last)) })
    await get().send(text, images, q ? { text: q.text, page: q.page } : null)
  },

  persist: async () => {
    const s = get()
    if (!s.chatId || s.messages.length === 0) return
    await window.jk3da.claudeChat
      .historySave({
        id: s.chatId,
        sessionId: s.sessionId,
        title: s.title,
        doc: s.doc,
        created: s.created,
        updated: Date.now(),
        messages: forHistory(s.messages)
      })
      .catch(() => undefined)
  },

  setView: (view) => {
    set({ view })
    if (view === 'history') void get().refreshHistory()
  },

  refreshHistory: async () => {
    set({ history: await window.jk3da.claudeChat.historyList() })
  },

  loadChat: async (id) => {
    if (get().busy) return
    const e = await window.jk3da.claudeChat.historyLoad(id)
    if (!e) {
      void get().refreshHistory()
      return
    }
    await window.jk3da.claudeChat.resume(e.sessionId)
    // Neu durchnummerieren; abgebrochene Werkzeuge nicht ewig „laufen“ lassen.
    const messages = settle(e.messages).map((m) => ({ ...m, id: nextId++ }))
    set({
      messages,
      ...FRESH,
      chatId: e.id,
      sessionId: e.sessionId,
      title: e.title,
      doc: e.doc,
      created: e.created,
      busy: false,
      stopping: false,
      error: null,
      notice: null,
      interrupted: false,
      approval: null,
      quote: null,
      view: 'chat'
    })
  },

  deleteChat: async (id) => {
    await window.jk3da.claudeChat.historyDelete(id)
    if (get().chatId === id) await get().reset()
    await get().refreshHistory()
  },

  renameChat: async (id, title) => {
    const t = title.replace(/\s+/g, ' ').trim().slice(0, 120)
    if (!t) return
    if (get().chatId === id) {
      set({ title: t })
      await get().persist()
    } else {
      const e = await window.jk3da.claudeChat.historyLoad(id)
      if (e) await window.jk3da.claudeChat.historySave({ ...e, title: t })
    }
    await get().refreshHistory()
  },

  stop: async () => {
    set({ stopping: true })
    // Eine offene Rückfrage gilt mit dem Stopp als abgelehnt.
    answer?.('deny')
    await window.jk3da.claudeChat.stop()
  },

  reset: async () => {
    answer?.('deny')
    await window.jk3da.claudeChat.reset()
    set({ messages: [], busy: false, stopping: false, error: null, notice: null, interrupted: false, approval: null, quote: null, ...FRESH, view: 'chat' })
  },

  handle: (ev) => {
    if (ev.kind === 'notice') {
      set({ notice: ev.text, sessionId: null })
      return
    }
    if (ev.kind === 'exit') {
      const s = get()
      if (ev.stopped) {
        // Absichtlich beendet: nur einen laufenden Stopp abschließen, sonst ignorieren.
        if (s.stopping) set({ busy: false, stopping: false, interrupted: true, approval: null, messages: settle(s.messages) })
        void get().persist()
        return
      }
      if (s.stopping) set({ busy: false, stopping: false, interrupted: true, approval: null, messages: settle(s.messages) })
      else if (s.busy) {
        const tail = ev.stderr.trim().split(/\r?\n/).slice(-3).join(' ')
        set({
          busy: false,
          interrupted: true,
          approval: null,
          messages: settle(s.messages),
          error: `Claude wurde unerwartet beendet (Code ${ev.code}).${tail ? ` ${tail}` : ''}`
        })
      }
      void get().persist()
      return
    }
    const msg = ev.msg
    const type = msg['type']

    if (type === 'system' && msg['subtype'] === 'init' && typeof msg['session_id'] === 'string') {
      if (typeof msg['model'] === 'string') set({ activeModel: msg['model'] })
      if (msg['session_id'] !== get().sessionId) {
        set({ sessionId: msg['session_id'] })
        void get().persist()
      }
      return
    }

    if (type === 'stream_event') {
      const e = msg['event'] as Record<string, unknown> | undefined
      if (!e) return
      if (e['type'] === 'content_block_start') {
        const cb = e['content_block'] as Record<string, unknown>
        if (cb['type'] === 'text') {
          set((s) => ({ messages: patchLast(s.messages, (b) => [...b, { kind: 'text', text: '' }]) }))
        } else if (cb['type'] === 'thinking') {
          set((s) => ({ messages: patchLast(s.messages, (b) => [...b, { kind: 'thinking', text: '' }]) }))
        } else if (cb['type'] === 'tool_use') {
          const block: ChatBlock = { kind: 'tool', id: String(cb['id']), title: toolTitle(String(cb['name'])), status: 'running', input: '' }
          set((s) => ({ messages: patchLast(s.messages, (b) => [...b, block]) }))
        }
      } else if (e['type'] === 'content_block_delta') {
        const d = e['delta'] as Record<string, unknown>
        const kind = d['type']
        const add = kind === 'text_delta' ? String(d['text'] ?? '') : kind === 'thinking_delta' ? String(d['thinking'] ?? '') : kind === 'input_json_delta' ? String(d['partial_json'] ?? '') : null
        if (add === null || add === '') return
        set((s) => ({
          messages: patchLast(s.messages, (b) => {
            const last = b[b.length - 1]
            if (kind === 'text_delta') return last?.kind === 'text' ? [...b.slice(0, -1), { ...last, text: last.text + add }] : [...b, { kind: 'text', text: add }]
            if (kind === 'thinking_delta') return last?.kind === 'thinking' ? [...b.slice(0, -1), { ...last, text: last.text + add }] : [...b, { kind: 'thinking', text: add }]
            // Eingabe eines Werkzeugs, während Claude sie schreibt.
            return last?.kind === 'tool' && (last.input ?? '').length < MAX_INPUT ? [...b.slice(0, -1), { ...last, input: (last.input ?? '') + add }] : b
          })
        }))
      }
      return
    }

    // Fertige Antwort-Nachricht: vollständige Werkzeug-Eingaben und Speicherbelegung.
    if (type === 'assistant') {
      const m = msg['message'] as { content?: unknown; usage?: Record<string, unknown> } | undefined
      if (Array.isArray(m?.content)) {
        for (const c of m.content as Record<string, unknown>[]) {
          if (c['type'] !== 'tool_use') continue
          const id = String(c['id'])
          const input = pretty(c['input'])
          set((s) => ({ messages: patchTool(s.messages, id, (b) => ({ ...b, input })) }))
        }
      }
      const u = m?.usage
      if (u) {
        const n = (k: string): number => (typeof u[k] === 'number' ? (u[k] as number) : 0)
        const tokens = n('input_tokens') + n('cache_read_input_tokens') + n('cache_creation_input_tokens') + n('output_tokens')
        if (tokens > 0) set((s) => ({ usage: { tokens, window: s.usage?.window ?? null } }))
      }
      return
    }

    // Tool-Ergebnisse kommen als "user"-Nachricht zurück.
    if (type === 'user') {
      const content = (msg['message'] as { content?: unknown })?.content
      if (!Array.isArray(content)) return
      for (const c of content as Record<string, unknown>[]) {
        if (c['type'] !== 'tool_result') continue
        const id = String(c['tool_use_id'])
        const raw = c['content']
        const text = clip(
          typeof raw === 'string'
            ? raw
            : Array.isArray(raw)
              ? (raw as Record<string, unknown>[]).map((p) => (p['type'] === 'text' ? String(p['text'] ?? '') : p['type'] === 'image' ? '[Bild der Seite]' : '')).join('\n')
              : '',
          MAX_RESULT
        )
        const refused = text.startsWith(READ_ONLY_REPLY) || text.startsWith(DECLINED_REPLY)
        const status = refused ? 'denied' : c['is_error'] === true ? 'error' : 'ok'
        set((s) => ({ messages: patchTool(s.messages, id, (b) => ({ ...b, status, result: text })) }))
      }
      return
    }

    if (type === 'result') {
      const isErr = msg['is_error'] === true || msg['subtype'] !== 'success'
      // Größe des Gesprächsspeichers des verwendeten Modells, falls Claude Code sie nennt.
      let windowSize: number | null = null
      const mu = msg['modelUsage']
      if (mu && typeof mu === 'object') {
        for (const v of Object.values(mu as Record<string, unknown>)) {
          const w = (v as { contextWindow?: unknown } | null)?.contextWindow
          if (typeof w === 'number' && w > (windowSize ?? 0)) windowSize = w
        }
      }
      set((s) => ({
        busy: false,
        stopping: false,
        approval: null,
        interrupted: isErr,
        messages: settle(s.messages),
        error: isErr ? String(msg['result'] ?? msg['subtype'] ?? 'Fehler') : null,
        usage: s.usage ? { tokens: s.usage.tokens, window: windowSize ?? s.usage.window } : s.usage
      }))
      void get().persist()
    }
  }
}))

/** Verbindet den Chat-Store mit dem Main-Prozess. Gibt Cleanup zurück. */
export function connectClaudeChat(): () => void {
  const api = window.jk3da?.claudeChat
  if (!api) return () => undefined
  return api.onEvent((ev) => useChatStore.getState().handle(ev))
}
