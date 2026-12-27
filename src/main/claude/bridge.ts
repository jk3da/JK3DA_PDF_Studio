// Claude-Steuerung: minimaler MCP-Server (Streamable HTTP, JSON-Antworten)
// auf 127.0.0.1. Keine Abhängigkeiten, kein Netzwerk nach außen — Claude Code /
// Claude Desktop verbinden sich lokal. Standardmäßig AUS; Zugriff nur mit
// Bearer-Token. Tool-Aufrufe werden an den Renderer weitergereicht.

import { app, BrowserWindow, ipcMain } from 'electron'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, resolve, isAbsolute, basename, dirname } from 'node:path'
import {
  IPC,
  type ClaudeBridgeStatus,
  type ClaudeToolRequest,
  type ClaudeToolResponse,
  type ClaudeToolContent,
  type ClaudeWriteRequest,
  type ClaudeWriteResult
} from '../../shared/types'
import { CLAUDE_TOOLS, CLAUDE_INSTRUCTIONS, PANEL_TOOLS } from '../../shared/claudeTools'
import { getMemory, isPanelRequest, runMemoryTool } from './memory'

const DEFAULT_PORT = 47821
const MAX_BODY = 4 * 1024 * 1024
/** Lang genug für Bestätigungsdialoge (z. B. Schwärzen, Speichern unter). */
const TOOL_TIMEOUT_MS = 5 * 60 * 1000
const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']

interface Settings {
  enabled: boolean
  port: number
  token: string
}

let settings: Settings = { enabled: false, port: DEFAULT_PORT, token: '' }
let server: Server | null = null
let running = false
let lastError: string | undefined
let getWindow: () => BrowserWindow | null = () => null

/** Hat der Renderer seine Tool-Annahme registriert? (Fenster lädt evtl. noch) */
let rendererReady = false
let readyWaiters: (() => void)[] = []
const READY_WAIT_MS = 20_000

let nextId = 1
const pending = new Map<number, (r: ClaudeToolResponse) => void>()

const settingsPath = (): string => join(app.getPath('userData'), 'claude-bridge.json')
const newToken = (): string => randomBytes(24).toString('base64url')

async function loadSettings(): Promise<void> {
  try {
    const raw = JSON.parse(await readFile(settingsPath(), 'utf8')) as Partial<Settings>
    settings = {
      enabled: raw.enabled === true,
      port: Number.isInteger(raw.port) && (raw.port as number) > 1024 ? (raw.port as number) : DEFAULT_PORT,
      token: typeof raw.token === 'string' && raw.token.length >= 16 ? raw.token : newToken()
    }
  } catch {
    settings = { enabled: false, port: DEFAULT_PORT, token: newToken() }
  }
}

async function saveSettings(): Promise<void> {
  await mkdir(dirname(settingsPath()), { recursive: true })
  await writeFile(settingsPath(), JSON.stringify(settings, null, 2), 'utf8')
}

function stdioScriptPath(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'claude', 'jk3da-mcp-stdio.cjs')
    : join(app.getAppPath(), 'resources', 'claude', 'jk3da-mcp-stdio.cjs')
}

export function bridgeStatus(): ClaudeBridgeStatus {
  return {
    enabled: settings.enabled,
    running,
    port: settings.port,
    token: settings.token,
    url: `http://127.0.0.1:${settings.port}/mcp`,
    error: lastError,
    stdioScript: stdioScriptPath(),
    execPath: process.execPath
  }
}

function pushStatus(): void {
  getWindow()?.webContents.send(IPC.claudeStatusEvent, bridgeStatus())
}

// ---------------------------------------------------------------- HTTP / MCP

function tokenOk(req: IncomingMessage): boolean {
  const h = req.headers['authorization']
  if (typeof h !== 'string' || !h.startsWith('Bearer ')) return false
  const got = Buffer.from(h.slice(7).trim())
  const want = Buffer.from(settings.token)
  return got.length === want.length && timingSafeEqual(got, want)
}

/** Schutz gegen DNS-Rebinding / Browser-Zugriffe: nur lokale Hosts/Origins. */
function originOk(req: IncomingMessage): boolean {
  const host = req.headers['host'] ?? ''
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(host)) return false
  const origin = req.headers['origin']
  if (origin === undefined) return true
  return /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin)
}

function send(res: ServerResponse, status: number, body?: unknown): void {
  if (body === undefined) {
    res.writeHead(status).end()
    return
  }
  const json = JSON.stringify(body)
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(json) })
  res.end(json)
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((ok, fail) => {
    let size = 0
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > MAX_BODY) {
        fail(new Error('body too large'))
        req.destroy()
        return
      }
      chunks.push(c)
    })
    req.on('end', () => ok(Buffer.concat(chunks).toString('utf8')))
    req.on('error', fail)
  })
}

interface RpcMessage {
  jsonrpc?: string
  id?: string | number | null
  method?: string
  params?: Record<string, unknown>
}

function waitForRenderer(): Promise<boolean> {
  if (rendererReady) return Promise.resolve(true)
  return new Promise((ok) => {
    const t = setTimeout(() => ok(false), READY_WAIT_MS)
    readyWaiters.push(() => {
      clearTimeout(t)
      ok(true)
    })
  })
}

async function callRenderer(tool: string, args: Record<string, unknown>, panel = false): Promise<ClaudeToolResponse> {
  const id = nextId++
  if (!(await waitForRenderer())) {
    return { id, isError: true, content: [{ type: 'text', text: 'JK3DA PDF Studio is still loading — try again in a moment.' }] }
  }
  const win = getWindow()
  if (!win || win.isDestroyed()) {
    return Promise.resolve({ id, isError: true, content: [{ type: 'text', text: 'JK3DA PDF Studio window is not ready.' }] })
  }
  return new Promise((resolvePromise) => {
    const timer = setTimeout(() => {
      pending.delete(id)
      resolvePromise({ id, isError: true, content: [{ type: 'text', text: `Tool "${tool}" timed out.` }] })
    }, TOOL_TIMEOUT_MS)
    pending.set(id, (r) => {
      clearTimeout(timer)
      resolvePromise(r)
    })
    const req: ClaudeToolRequest = { id, tool, args, panel }
    win.webContents.send(IPC.claudeRequest, req)
  })
}

async function handleRpc(msg: RpcMessage, panel = false): Promise<unknown | undefined> {
  const isNotification = msg.id === undefined || msg.id === null
  const reply = (result: unknown): unknown => ({ jsonrpc: '2.0', id: msg.id, result })
  const fail = (code: number, message: string): unknown => ({ jsonrpc: '2.0', id: msg.id ?? null, error: { code, message } })

  if (typeof msg.method !== 'string') return isNotification ? undefined : fail(-32600, 'Invalid request')
  if (isNotification) return undefined // notifications/initialized, cancelled, …

  switch (msg.method) {
    case 'initialize': {
      const wanted = String(msg.params?.['protocolVersion'] ?? '')
      return reply({
        protocolVersion: PROTOCOL_VERSIONS.includes(wanted) ? wanted : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'jk3da-pdf-studio', title: 'JK3DA PDF Studio', version: app.getVersion() },
        instructions: CLAUDE_INSTRUCTIONS
      })
    }
    case 'ping':
      return reply({})
    case 'tools/list': {
      // Erinnerungs-Tools nur für das eingebaute Seitenfenster und nur, wenn eingeschaltet.
      const memory = panel && (await getMemory()).enabled
      return reply({ tools: memory ? [...CLAUDE_TOOLS, ...PANEL_TOOLS] : CLAUDE_TOOLS })
    }
    case 'tools/call': {
      const name = String(msg.params?.['name'] ?? '')
      const args = (msg.params?.['arguments'] as Record<string, unknown> | undefined) ?? {}
      if (panel && PANEL_TOOLS.some((t) => t.name === name)) {
        const r = await runMemoryTool(name, args)
        return reply({ content: r.content, isError: r.isError === true })
      }
      if (!CLAUDE_TOOLS.some((t) => t.name === name)) return fail(-32602, `Unknown tool: ${name}`)
      const r = await callRenderer(name, args, panel)
      return reply({ content: r.content, isError: r.isError === true })
    }
    default:
      return fail(-32601, `Method not found: ${msg.method}`)
  }
}

async function onHttp(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (!originOk(req)) return send(res, 403, { error: 'forbidden origin' })
  const url = (req.url ?? '').split('?')[0]
  if (url !== '/mcp') return send(res, 404, { error: 'not found' })
  if (!tokenOk(req)) {
    res.setHeader('WWW-Authenticate', 'Bearer')
    return send(res, 401, { error: 'missing or invalid token' })
  }
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return send(res, 405)
  }

  const panel = isPanelRequest(req)
  let parsed: unknown
  try {
    parsed = JSON.parse(await readBody(req))
  } catch {
    return send(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
  }

  if (Array.isArray(parsed)) {
    const out = (await Promise.all(parsed.map((m) => handleRpc(m as RpcMessage, panel)))).filter((x) => x !== undefined)
    return out.length ? send(res, 200, out) : send(res, 202)
  }
  const out = await handleRpc(parsed as RpcMessage, panel)
  return out === undefined ? send(res, 202) : send(res, 200, out)
}

async function start(): Promise<void> {
  if (server) return
  lastError = undefined
  const srv = createServer((req, res) => {
    onHttp(req, res).catch((e: unknown) => {
      if (!res.headersSent) send(res, 500, { error: e instanceof Error ? e.message : String(e) })
    })
  })
  await new Promise<void>((ok) => {
    srv.once('error', (e: NodeJS.ErrnoException) => {
      lastError = e.code === 'EADDRINUSE' ? `Port ${settings.port} ist belegt.` : e.message
      running = false
      server = null
      ok()
    })
    srv.listen(settings.port, '127.0.0.1', () => {
      server = srv
      running = true
      ok()
    })
  })
}

async function stop(): Promise<void> {
  const srv = server
  server = null
  running = false
  if (srv) await new Promise<void>((ok) => srv.close(() => ok()))
  // Offene Aufrufe sauber beenden.
  for (const [id, done] of pending) {
    done({ id, isError: true, content: [{ type: 'text', text: 'Claude control was turned off.' }] })
  }
  pending.clear()
}

// ---------------------------------------------------------- Datei schreiben

async function writePdf(req: ClaudeWriteRequest): Promise<ClaudeWriteResult> {
  if (!running) return { ok: false, error: 'Claude-Steuerung ist aus.' }
  if (!isAbsolute(req.path)) return { ok: false, error: 'Path must be absolute.' }
  const target = resolve(req.path)
  if (!target.toLowerCase().endsWith('.pdf')) return { ok: false, error: 'Path must end with .pdf.' }
  if (req.originalPath && resolve(req.originalPath).toLowerCase() === target.toLowerCase()) {
    return { ok: false, error: 'Refusing to overwrite the original file. Choose a new file name.' }
  }
  if (existsSync(target) && !req.overwrite) {
    return { ok: false, error: 'File exists. Pass overwrite=true or choose another name.' }
  }
  if (!existsSync(dirname(target))) return { ok: false, error: 'Target folder does not exist.' }
  try {
    await writeFile(target, Buffer.from(req.bytes))
    return { ok: true, path: target, name: basename(target) }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

// -------------------------------------------------------------------- Setup

export async function initClaudeBridge(windowGetter: () => BrowserWindow | null): Promise<void> {
  getWindow = windowGetter
  await loadSettings()
  if (!existsSync(settingsPath())) await saveSettings().catch(() => undefined)

  ipcMain.handle(IPC.claudeGetStatus, () => bridgeStatus())
  ipcMain.handle(IPC.claudeSetEnabled, async (_e, on: boolean) => {
    settings.enabled = on === true
    await saveSettings().catch(() => undefined)
    if (settings.enabled) await start()
    else await stop()
    pushStatus()
    return bridgeStatus()
  })
  ipcMain.handle(IPC.claudeRegenerateToken, async () => {
    settings.token = newToken()
    await saveSettings().catch(() => undefined)
    pushStatus()
    return bridgeStatus()
  })
  ipcMain.on(IPC.claudeResponse, (_e, r: ClaudeToolResponse) => {
    const done = pending.get(r?.id)
    if (!done) return
    pending.delete(r.id)
    const content: ClaudeToolContent[] = Array.isArray(r.content) ? r.content : []
    done({ id: r.id, content, isError: r.isError === true })
  })
  ipcMain.handle(IPC.claudeWritePdf, (_e, req: ClaudeWriteRequest) => writePdf(req))
  ipcMain.on(IPC.claudeReady, (e) => {
    rendererReady = true
    readyWaiters.forEach((w) => w())
    readyWaiters = []
    // Neu laden / Absturz: bis zur nächsten Meldung wieder als nicht bereit gelten.
    const wc = e.sender
    const reset = (): void => {
      rendererReady = false
    }
    wc.once('did-start-navigation', reset)
    wc.once('render-process-gone', reset)
    wc.once('destroyed', reset)
  })

  if (settings.enabled) await start()
}

export async function shutdownClaudeBridge(): Promise<void> {
  await stop()
}
