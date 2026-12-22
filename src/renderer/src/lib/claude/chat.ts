import { create } from 'zustand'
import type { ClaudeChatEvent } from '../../../../shared/types'
import { CLAUDE_TOOLS } from '../../../../shared/claudeTools'

export type ChatBlock =
  | { kind: 'text'; text: string }
  | { kind: 'tool'; id: string; title: string; status: 'running' | 'ok' | 'error' }

export interface ChatMessage {
  id: number
  role: 'user' | 'assistant'
  blocks: ChatBlock[]
}

interface ChatState {
  messages: ChatMessage[]
  busy: boolean
  stopping: boolean
  error: string | null
  send: (text: string) => Promise<void>
  stop: () => Promise<void>
  reset: () => Promise<void>
  handle: (ev: ClaudeChatEvent) => void
}

const PREFIX = 'mcp__jk3da-pdf-studio__'
let nextId = 1

function toolTitle(name: string): string {
  const short = name.startsWith(PREFIX) ? name.slice(PREFIX.length) : name
  return CLAUDE_TOOLS.find((t) => t.name === short)?.title ?? short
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

export const useChatStore = create<ChatState>((set, get) => ({
  messages: [],
  busy: false,
  stopping: false,
  error: null,

  send: async (text) => {
    const t = text.trim()
    if (!t || get().busy) return
    set((s) => ({
      messages: [...s.messages, { id: nextId++, role: 'user', blocks: [{ kind: 'text', text: t }] }],
      busy: true,
      error: null
    }))
    const r = await window.jk3da.claudeChat.send(t)
    if (!r.ok) set({ busy: false, error: ERRORS[r.error] ?? r.error })
  },

  stop: async () => {
    set({ stopping: true })
    await window.jk3da.claudeChat.stop()
  },

  reset: async () => {
    await window.jk3da.claudeChat.reset()
    set({ messages: [], busy: false, stopping: false, error: null })
  },

  handle: (ev) => {
    if (ev.kind === 'exit') {
      const s = get()
      if (s.stopping) set({ busy: false, stopping: false })
      else if (s.busy) {
        const tail = ev.stderr.trim().split(/\r?\n/).slice(-3).join(' ')
        set({ busy: false, error: `Claude wurde unerwartet beendet (Code ${ev.code}).${tail ? ` ${tail}` : ''}` })
      }
      return
    }
    const msg = ev.msg
    const type = msg['type']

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
    }
  }
}))

/** Verbindet den Chat-Store mit dem Main-Prozess. Gibt Cleanup zurück. */
export function connectClaudeChat(): () => void {
  const api = window.jk3da?.claudeChat
  if (!api) return () => undefined
  return api.onEvent((ev) => useChatStore.getState().handle(ev))
}
