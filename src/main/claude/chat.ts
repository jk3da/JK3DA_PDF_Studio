// Claude-Seitenfenster: startet Claude Code headless (`claude -p`, stream-json)
// mit der vorhandenen Claude-Code-Anmeldung des Nutzers — kein API-Key.
// Claude bekommt KEINE eingebauten Tools (kein Terminal, keine Dateien), nur
// den lokalen MCP-Server der App (bridge.ts). Ein Prozess = ein Gespräch.

import { app, BrowserWindow, ipcMain } from 'electron'
import { spawn, execFileSync, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { IPC, type ChatImage, type ChatOptions, type ClaudeChatEvent, type ClaudeChatStartResult } from '../../shared/types'
import { bridgeStatus } from './bridge'
import { initClaudeMemory, memoryPrompt, PANEL_HEADER, PANEL_KEY } from './memory'

const SYSTEM_PROMPT = `Du bist Claude im Seitenfenster von JK3DA PDF Studio, einem Offline-PDF-Editor. Der Nutzer sieht das Dokument direkt neben diesem Chat.
Du hast ausschließlich die Tools des MCP-Servers "jk3da-pdf-studio" (Dokument lesen, Seiten ansehen, Formulare ausfüllen, Anmerkungen setzen, speichern). Kein Terminal, kein Dateisystem.
Antworte auf Deutsch, kurz und konkret; Markdown wird dargestellt (Listen, Tabellen, Code). Wenn du etwas am Dokument änderst, prüfe das Ergebnis mit render_page und sag in einem Satz, was du getan hast.
Der Nutzer legt fest, ob du ändern darfst: Lehnt ein Werkzeug mit dem Hinweis auf „Nur lesen“ oder eine Ablehnung ab, versuche es nicht erneut, sondern erkläre, was du tun würdest.
Persönliche Daten (Name, Adresse, IBAN …) nie erfinden — frag nach, wenn sie fehlen.
Speichere nur, wenn der Nutzer es möchte; ohne Pfad öffnet save_document den "Speichern unter"-Dialog.`

let proc: ChildProcessWithoutNullStreams | null = null
let sessionId: string | null = null
/** Zuletzt gesendete Nutzerzeile — falls --resume scheitert, wird sie neu gesendet. */
let pendingLine: string | null = null
/** Einstellungen, mit denen der laufende Prozess gestartet wurde. */
let procOptions = ''
const MODEL_RE = /^[A-Za-z0-9.\-\[\]]{2,48}$/
const EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max'])
const MAX_IMAGES = 6
const MAX_IMAGE_BASE64 = 8_000_000
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

/** Nur geprüfte Werte erreichen die Kommandozeile. */
function cleanOptions(o: unknown): ChatOptions {
  const x = (o ?? {}) as Partial<ChatOptions>
  return {
    model: typeof x.model === 'string' && MODEL_RE.test(x.model) ? x.model : null,
    effort: typeof x.effort === 'string' && EFFORTS.has(x.effort) ? x.effort : null
  }
}
/** Läuft gerade ein Durchgang (zwischen Senden und "result")? */
let busy = false
/** Absichtlich beendete Prozesse: deren Ende ist kein Absturz (kommt oft erst, wenn schon der nächste läuft). */
const stoppedProcs = new WeakSet<ChildProcessWithoutNullStreams>()
let getWindow: () => BrowserWindow | null = () => null

const panelDir = (): string => join(app.getPath('userData'), 'claude-panel')

function emit(ev: ClaudeChatEvent): void {
  getWindow()?.webContents.send(IPC.claudeChatEvent, ev)
}

/** Findet die Claude-Code-CLI (native .exe bevorzugt, sonst npm-Shim). */
function findClaude(): { cmd: string; shell: boolean } | null {
  const native = join(homedir(), '.local', 'bin', 'claude.exe')
  if (existsSync(native)) return { cmd: native, shell: false }
  try {
    const lines = execFileSync('where', ['claude'], { windowsHide: true, encoding: 'utf8' })
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
    const exe = lines.find((l) => l.toLowerCase().endsWith('.exe'))
    if (exe) return { cmd: exe, shell: false }
    const cmd = lines.find((l) => l.toLowerCase().endsWith('.cmd'))
    if (cmd) return { cmd: `"${cmd}"`, shell: true }
  } catch {
    /* nicht im PATH */
  }
  return null
}

async function start(options: ChatOptions = { model: null, effort: null }): Promise<ClaudeChatStartResult> {
  const wanted = JSON.stringify(options)
  // Anderes Modell gewählt: den ruhenden Prozess beenden — der neue setzt das Gespräch fort (--resume).
  if (proc && !busy && procOptions !== wanted) stop()
  if (proc) return { ok: true }
  const st = bridgeStatus()
  if (!st.running) return { ok: false, error: 'bridge-off' }
  const claude = findClaude()
  if (!claude) return { ok: false, error: 'claude-missing' }

  const dir = panelDir()
  await mkdir(dir, { recursive: true })
  const mcpPath = join(dir, 'mcp.json')
  const promptPath = join(dir, 'system-prompt.txt')
  await writeFile(
    mcpPath,
    JSON.stringify({
      mcpServers: {
        'jk3da-pdf-studio': { type: 'http', url: st.url, headers: { Authorization: `Bearer ${st.token}`, [PANEL_HEADER]: PANEL_KEY } }
      }
    }),
    'utf8'
  )
  await writeFile(promptPath, SYSTEM_PROMPT + (await memoryPrompt()), 'utf8')

  const q = (s: string): string => (claude.shell ? `"${s}"` : s)
  const args = [
    '-p',
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--verbose',
    '--include-partial-messages',
    // Keine eingebauten Tools: kein Bash, keine Dateien, kein Web.
    '--tools', claude.shell ? '""' : '',
    '--strict-mcp-config',
    '--mcp-config', q(mcpPath),
    '--allowedTools', 'mcp__jk3da-pdf-studio',
    '--permission-mode', 'dontAsk',
    '--append-system-prompt-file', q(promptPath)
  ]
  if (options.model) args.push('--model', options.model)
  if (options.effort) args.push('--effort', options.effort)
  const resumedFrom = sessionId
  if (resumedFrom) args.push('--resume', resumedFrom)

  const env = { ...process.env }
  delete env['ELECTRON_RUN_AS_NODE']
  delete env['CLAUDECODE']
  // Wartet ein Werkzeug auf die Zustimmung des Nutzers, soll Claude nicht vorher aufgeben.
  env['MCP_TOOL_TIMEOUT'] = '600000'

  let child: ChildProcessWithoutNullStreams
  try {
    child = spawn(claude.cmd, args, { cwd: dir, env, windowsHide: true, shell: claude.shell })
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
  proc = child
  procOptions = wanted

  let buf = ''
  let stderr = ''
  let gotInit = false
  let lostSession = false
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk: string) => {
    buf += chunk
    let i: number
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim()
      buf = buf.slice(i + 1)
      if (!line) continue
      try {
        const msg = JSON.parse(line) as Record<string, unknown>
        if (msg['type'] === 'system' && msg['subtype'] === 'init' && typeof msg['session_id'] === 'string') {
          sessionId = msg['session_id']
          gotInit = true
        }
        // Alter Chat existiert bei Claude Code nicht mehr (z. B. nach dessen Aufräumen):
        // nicht als Fehler zeigen, sondern frisch starten (siehe 'close').
        if (resumedFrom && !gotInit && msg['type'] === 'result' && JSON.stringify(msg['errors'] ?? '').includes('No conversation found')) {
          lostSession = true
          continue
        }
        if (msg['type'] === 'result') busy = false
        emit({ kind: 'message', msg })
      } catch {
        /* keine JSON-Zeile — ignorieren */
      }
    }
  })
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (d: string) => {
    stderr = (stderr + d).slice(-4000)
  })
  child.on('error', (e) => emit({ kind: 'exit', code: -1, stderr: e.message }))
  child.on('close', (code) => {
    if (proc === child) proc = null
    if (stoppedProcs.has(child)) {
      emit({ kind: 'exit', code: code ?? -1, stderr: '', stopped: true })
      return
    }
    if (!lostSession) busy = false
    if (lostSession && sessionId === resumedFrom) {
      sessionId = null
      emit({
        kind: 'notice',
        text: 'Claude kennt diesen alten Chat nicht mehr — die Nachrichten bleiben sichtbar, Claude beginnt aber ohne Erinnerung daran.'
      })
      const line = pendingLine
      void start(options).then((r) => {
        if (r.ok && proc && line) proc.stdin.write(line + '\n')
        else if (!r.ok) emit({ kind: 'exit', code: -1, stderr: r.error })
      })
      return
    }
    emit({ kind: 'exit', code: code ?? -1, stderr })
  })
  return { ok: true }
}

function stop(): void {
  const p = proc
  proc = null
  if (!p) return
  stoppedProcs.add(p)
  busy = false
  try {
    // Windows: ganzen Prozessbaum beenden (Shim + Node/Claude).
    if (process.platform === 'win32' && p.pid) {
      execFileSync('taskkill', ['/pid', String(p.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
    } else p.kill()
  } catch {
    /* schon beendet */
  }
}

export function initClaudeChat(windowGetter: () => BrowserWindow | null): void {
  getWindow = windowGetter
  // Nutzer ändert Erinnerungen selbst: laufenden (ruhenden) Prozess beenden, damit die
  // nächste Nachricht mit --resume und aktualisiertem System-Prompt startet.
  initClaudeMemory(windowGetter, () => {
    if (proc && !busy) stop()
  })

  ipcMain.handle(IPC.claudeChatSend, async (_e, text: string, options?: ChatOptions, images?: ChatImage[]): Promise<ClaudeChatStartResult> => {
    const r = await start(cleanOptions(options))
    if (!r.ok || !proc) return r.ok ? { ok: false, error: 'start-failed' } : r
    const pictures = (Array.isArray(images) ? images : [])
      .filter((i) => i && IMAGE_TYPES.has(i.mime) && typeof i.data === 'string' && i.data.length > 0 && i.data.length <= MAX_IMAGE_BASE64 && /^[A-Za-z0-9+/=]+$/.test(i.data))
      .slice(0, MAX_IMAGES)
      .map((i) => ({ type: 'image', source: { type: 'base64', media_type: i.mime, data: i.data } }))
    const line = JSON.stringify({ type: 'user', message: { role: 'user', content: [...pictures, { type: 'text', text: String(text) }] } })
    pendingLine = line
    busy = true
    proc.stdin.write(line + '\n')
    return { ok: true }
  })
  // Alten Chat fortsetzen: laufenden Prozess beenden, nächste Nachricht startet mit --resume.
  ipcMain.handle(IPC.claudeChatResume, (_e, id: string | null) => {
    stop()
    sessionId = typeof id === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(id) ? id : null
  })
  // Stopp: Prozess beenden; das Gespräch wird beim nächsten Senden fortgesetzt (--resume).
  ipcMain.handle(IPC.claudeChatStop, () => stop())
  // Neuer Chat: Prozess beenden und Verlauf vergessen.
  ipcMain.handle(IPC.claudeChatReset, () => {
    stop()
    sessionId = null
  })
  ipcMain.handle(IPC.claudeChatAvailable, () => findClaude() !== null)
}

export function shutdownClaudeChat(): void {
  stop()
}
