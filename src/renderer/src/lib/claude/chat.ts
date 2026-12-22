import { create } from 'zustand'
import type { ChatBlock, ChatHistorySummary, ChatMessage, ClaudeChatEvent } from '../../../../shared/types'
import { CLAUDE_TOOLS, PANEL_TOOLS } from '../../../../shared/claudeTools'
import { usePdfStore } from '../state/store'

export type { ChatBlock, ChatMessage }

export type ChatView = 'chat' | 'history' | 'memory'

interface ChatState {
  messages: ChatMessage[]
  busy: boolean
  stopping: boolean
  error: string | null
  /** Hinweis (kein Fehler), z. B. „alter Chat bei Claude abgelaufen“. */
  notice: string | null
  /** Eigene ID des aktuellen Chats (null = noch nichts gesendet). */
  chatId: string | null
  sessionId: string | null
  title: string
  doc: string | null
  created: number
  view: ChatView
  history: ChatHistorySummary[]
  send: (text: string) => Promise<void>
  stop: () => Promise<void>
  reset: () => Promise<void>
  handle: (ev: ClaudeChatEvent) => void
  setView: (v: ChatView) => void
  refreshHistory: () => Promise<void>
  loadChat: (id: string) => Promise<void>
  deleteChat: (id: string) => Promise<void>
  persist: () => Promise<void>
}

const PREFIX = 'mcp__jk3da-pdf-studio__'
let nextId = 1

function toolTitle(name: string): string {
  const short = name.startsWith(PREFIX) ? name.slice(PREFIX.length) : name
  return [...CLAUDE_TOOLS, ...PANEL_TOOLS].find((t) => t.name === short)?.title ?? short
}

/** Letzte Assistant-Nachricht immutabel ändern. */
function patchLast(messages: ChatMessage[], fn: (blocks: ChatBlock[]) => ChatBlock[]): ChatMessage[] {
  const last = messages[messages.length - 1]
  if (!last || last.role !== 'assistant') {
    return [...messages, { id: nextId++, role: 'assistant', blocks: fn([]) }]
  }
  return [...messages.slice(0, -1), { ...last, blocks: fn(last.blocks) }]
}

const ERRORS: Record<string, string> = {
  'bridge-off': 'Die Claude-Steuerung ist aus. Bitte oben einschalten.',
  'claude-missing': 'Claude Code wurde nicht gefunden. Bitte Claude Code installieren und einmal im Terminal anmelden (claude).',
  'start-failed': 'Claude konnte nicht gestartet werden.'
}

const FRESH = { chatId: null, sessionId: null, title: '', doc: null, created: 0 } as const

function newId(): string {
  return typeof crypto?.randomUUID === 'function' ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

export const useChatStore = create<ChatState>((set, get) => ({
  messages: [],
  busy: false,
  stopping: false,
  error: null,
  notice: null,
  ...FRESH,
  view: 'chat',
  history: [],

  send: async (text) => {
    const t = text.trim()
    if (!t || get().busy) return
    if (!get().chatId) {
      const oneLine = t.replace(/\s+/g, ' ')
      set({
        chatId: newId(),
        created: Date.now(),
        title: oneLine.length > 80 ? `${oneLine.slice(0, 77)}…` : oneLine,
        doc: usePdfStore.getState().name
      })
    }
    set((s) => ({
      messages: [...s.messages, { id: nextId++, role: 'user', blocks: [{ kind: 'text', text: t }] }],
      busy: true,
      error: null,
      notice: null,
      view: 'chat'
    }))
    void get().persist()
    const r = await window.jk3da.claudeChat.send(t)
    if (!r.ok) set({ busy: false, error: ERRORS[r.error] ?? r.error })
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
        messages: s.messages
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
    const messages = e.messages.map((m) => ({
      ...m,
      id: nextId++,
      blocks: m.blocks.map((b): ChatBlock => (b.kind === 'tool' && b.status === 'running' ? { ...b, status: 'error' } : b))
    }))
    set({
      messages,
      chatId: e.id,
      sessionId: e.sessionId,
      title: e.title,
      doc: e.doc,
      created: e.created,
      busy: false,
      stopping: false,
      error: null,
      notice: null,
      view: 'chat'
    })
  },

  deleteChat: async (id) => {
    await window.jk3da.claudeChat.historyDelete(id)
    if (get().chatId === id) await get().reset()
    await get().refreshHistory()
  },

  stop: async () => {
    set({ stopping: true })
    await window.jk3da.claudeChat.stop()
  },

  reset: async () => {
    await window.jk3da.claudeChat.reset()
    set({ messages: [], busy: false, stopping: false, error: null, notice: null, ...FRESH, view: 'chat' })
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
        if (s.stopping) set({ busy: false, stopping: false })
        void s.persist()
        return
      }
      void s.persist()
      if (s.stopping) set({ busy: false, stopping: false })
      else if (s.busy) {
        const tail = ev.stderr.trim().split(/\r?\n/).slice(-3).join(' ')
        set({ busy: false, error: `Claude wurde unerwartet beendet (Code ${ev.code}).${tail ? ` ${tail}` : ''}` })
      }
      return
    }
    const msg = ev.msg
    const type = msg['type']

    if (type === 'system' && msg['subtype'] === 'init' && typeof msg['session_id'] === 'string') {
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
        } else if (cb['type'] === 'tool_use') {
          const block: ChatBlock = { kind: 'tool', id: String(cb['id']), title: toolTitle(String(cb['name'])), status: 'running' }
          set((s) => ({ messages: patchLast(s.messages, (b) => [...b, block]) }))
        }
      } else if (e['type'] === 'content_block_delta') {
        const d = e['delta'] as Record<string, unknown>
        if (d['type'] !== 'text_delta') return
        const add = String(d['text'] ?? '')
        set((s) => ({
          messages: patchLast(s.messages, (b) => {
            const last = b[b.length - 1]
            if (last?.kind === 'text') return [...b.slice(0, -1), { ...last, text: last.text + add }]
            return [...b, { kind: 'text', text: add }]
          })
        }))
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
        const status = c['is_error'] === true ? 'error' : 'ok'
        set((s) => ({
          messages: s.messages.map((m) =>
            m.role !== 'assistant'
              ? m
              : { ...m, blocks: m.blocks.map((b) => (b.kind === 'tool' && b.id === id ? { ...b, status } : b)) }
          )
        }))
      }
      return
    }

    if (type === 'result') {
      const isErr = msg['is_error'] === true || msg['subtype'] !== 'success'
      set({ busy: false, stopping: false, error: isErr ? String(msg['result'] ?? msg['subtype'] ?? 'Fehler') : null })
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
