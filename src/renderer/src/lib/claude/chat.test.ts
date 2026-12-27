import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatBlock, ClaudeChatEvent } from '../../../../shared/types'

// Der Store nutzt window.setTimeout (Rückfrage läuft nach einiger Zeit ab).
vi.stubGlobal('window', globalThis)

const { useChatStore, gateTool, toolChanges, READ_ONLY_REPLY, DECLINED_REPLY } = await import('./chat')

const msg = (m: Record<string, unknown>): ClaudeChatEvent => ({ kind: 'message', msg: m })
const stream = (event: Record<string, unknown>): ClaudeChatEvent => msg({ type: 'stream_event', event })
const feed = (...evs: ClaudeChatEvent[]): void => evs.forEach((e) => useChatStore.getState().handle(e))
const blocks = (): ChatBlock[] => useChatStore.getState().messages.at(-1)?.blocks ?? []
const tool = (): Extract<ChatBlock, { kind: 'tool' }> => blocks().find((b) => b.kind === 'tool') as Extract<ChatBlock, { kind: 'tool' }>

const TOOL = 'mcp__jk3da-pdf-studio__fill_form_fields'
const startTool = (id = 't1', name = TOOL): ClaudeChatEvent => stream({ type: 'content_block_start', content_block: { type: 'tool_use', id, name } })
const result = (id: string, content: unknown, isError = false): ClaudeChatEvent =>
  msg({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] } })

beforeEach(() => {
  useChatStore.setState({ messages: [], busy: true, stopping: false, error: null, notice: null, interrupted: false, approval: null, alwaysAllow: [], usage: null, mode: 'auto', activeModel: null })
})

describe('Antwort mitlesen', () => {
  it('setzt Text aus Teilstücken zusammen', () => {
    feed(
      stream({ type: 'content_block_start', content_block: { type: 'text' } }),
      stream({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hal' } }),
      stream({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'lo' } })
    )
    expect(blocks()).toEqual([{ kind: 'text', text: 'Hallo' }])
  })

  it('hält Überlegungen getrennt vom Antworttext', () => {
    feed(
      stream({ type: 'content_block_start', content_block: { type: 'thinking' } }),
      stream({ type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'Erst lesen' } }),
      stream({ type: 'content_block_delta', delta: { type: 'signature_delta', signature: 'abc' } }),
      stream({ type: 'content_block_start', content_block: { type: 'text' } }),
      stream({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'Fertig.' } })
    )
    expect(blocks()).toEqual([
      { kind: 'thinking', text: 'Erst lesen' },
      { kind: 'text', text: 'Fertig.' }
    ])
  })

  it('zeigt Eingabe und Ergebnis eines Werkzeugschritts', () => {
    feed(
      startTool(),
      stream({ type: 'content_block_delta', delta: { type: 'input_json_delta', partial_json: '{"values":' } }),
      stream({ type: 'content_block_delta', delta: { type: 'input_json_delta', partial_json: '{"Name":"A"}}' } })
    )
    expect(tool()).toMatchObject({ title: 'Formular ausfüllen', status: 'running', input: '{"values":{"Name":"A"}}' })

    feed(msg({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: TOOL, input: { values: { Name: 'A' } } }] } }))
    expect(tool().input).toBe('{\n  "values": {\n    "Name": "A"\n  }\n}')

    feed(result('t1', [{ type: 'text', text: '{"applied":["Name"]}' }, { type: 'image', data: 'xxxx' }]))
    expect(tool()).toMatchObject({ status: 'ok', result: '{"applied":["Name"]}\n[Bild der Seite]' })
  })

  it('unterscheidet Fehler von nicht erlaubten Schritten', () => {
    feed(startTool('a'), result('a', 'No document is open.', true))
    expect(tool().status).toBe('error')

    useChatStore.setState({ messages: [] })
    feed(startTool('b'), result('b', [{ type: 'text', text: READ_ONLY_REPLY }], true))
    expect(tool().status).toBe('denied')

    useChatStore.setState({ messages: [] })
    feed(startTool('c'), result('c', DECLINED_REPLY, true))
    expect(tool().status).toBe('denied')
  })

  it('kürzt sehr lange Ergebnisse', () => {
    feed(startTool(), result('t1', 'x'.repeat(50_000)))
    expect(tool().result?.length).toBeLessThan(6100)
    expect(tool().result?.endsWith('(gekürzt)')).toBe(true)
  })

  it('schließt den Durchgang ab und merkt sich Modell und Belegung', () => {
    feed(
      msg({ type: 'system', subtype: 'init', session_id: 'abcdefgh-1234', model: 'claude-sonnet-5-6' }),
      msg({ type: 'assistant', message: { content: [], usage: { input_tokens: 10, cache_read_input_tokens: 30_000, cache_creation_input_tokens: 2000, output_tokens: 500 } } }),
      msg({ type: 'result', subtype: 'success', is_error: false, modelUsage: { 'claude-sonnet-5-6': { contextWindow: 200_000 } } })
    )
    const s = useChatStore.getState()
    expect(s.busy).toBe(false)
    expect(s.error).toBeNull()
    expect(s.activeModel).toBe('claude-sonnet-5-6')
    expect(s.sessionId).toBe('abcdefgh-1234')
    expect(s.usage).toEqual({ tokens: 32_510, window: 200_000 })
  })

  it('lässt nach einem Abbruch keinen Schritt „laufend“ zurück', () => {
    feed(startTool())
    useChatStore.setState({ stopping: true })
    feed({ kind: 'exit', code: 1, stderr: '', stopped: true })
    const s = useChatStore.getState()
    expect(tool().status).toBe('error')
    expect(s.busy).toBe(false)
    expect(s.interrupted).toBe(true)
  })

  it('meldet ein unerwartetes Ende als Fehler', () => {
    feed({ kind: 'exit', code: 3, stderr: 'zeile1\nKaputt' })
    const s = useChatStore.getState()
    expect(s.error).toContain('Code 3')
    expect(s.error).toContain('Kaputt')
    expect(s.interrupted).toBe(true)
  })
})

describe('Arbeitsweise', () => {
  it('erkennt, welche Werkzeuge etwas ändern', () => {
    expect(toolChanges('get_page_text')).toBe(false)
    expect(toolChanges('render_page')).toBe(false)
    expect(toolChanges('go_to_page')).toBe(false)
    expect(toolChanges('open_document')).toBe(false)
    expect(toolChanges('fill_form_fields')).toBe(true)
    expect(toolChanges('add_annotations')).toBe(true)
    expect(toolChanges('save_document')).toBe(true)
    expect(toolChanges(TOOL)).toBe(true)
  })

  it('„Ändern erlaubt“ lässt alles durch', async () => {
    expect(await gateTool('fill_form_fields', {})).toBe('allow')
  })

  it('„Nur lesen“ verhindert Änderungen, auch früher dauerhaft erlaubte', async () => {
    useChatStore.setState({ mode: 'read', alwaysAllow: ['fill_form_fields'] })
    expect(await gateTool('fill_form_fields', {})).toBe('read-only')
    expect(await gateTool('apply_redactions', {})).toBe('read-only')
    expect(await gateTool('get_page_text', { page: 1 })).toBe('allow')
    expect(useChatStore.getState().approval).toBeNull()
  })

  it('„Vorher fragen“ wartet auf die Antwort', async () => {
    useChatStore.setState({ mode: 'ask' })
    const once = gateTool('add_annotations', { items: [{ type: 'note', page: 2 }] })
    const a = useChatStore.getState().approval
    expect(a?.title).toBe('Anmerkungen hinzufügen')
    expect(a?.detail).toContain('items: 1 Eintrag')
    useChatStore.getState().answerApproval('once')
    expect(await once).toBe('allow')
    expect(useChatStore.getState().approval).toBeNull()

    const denied = gateTool('add_annotations', {})
    useChatStore.getState().answerApproval('deny')
    expect(await denied).toBe('declined')
  })

  it('merkt sich „immer erlauben“ nur für dieses Werkzeug', async () => {
    useChatStore.setState({ mode: 'ask' })
    const first = gateTool('add_annotations', {})
    useChatStore.getState().answerApproval('always')
    expect(await first).toBe('allow')
    expect(await gateTool('add_annotations', {})).toBe('allow')

    const other = gateTool('save_document', { path: 'C:/x.pdf' })
    expect(useChatStore.getState().approval?.title).toBe('Speichern unter')
    useChatStore.getState().answerApproval('deny')
    expect(await other).toBe('declined')
  })

  it('fragt beim Schwärzen nicht doppelt (die App fragt dort immer selbst)', async () => {
    useChatStore.setState({ mode: 'ask' })
    expect(await gateTool('apply_redactions', {})).toBe('allow')
  })
})
