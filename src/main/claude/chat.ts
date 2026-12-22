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
import { IPC, type ClaudeChatEvent, type ClaudeChatStartResult } from '../../shared/types'
import { bridgeStatus } from './bridge'

const SYSTEM_PROMPT = `Du bist Claude im Seitenfenster von JK3DA PDF Studio, einem Offline-PDF-Editor. Der Nutzer sieht das Dokument direkt neben diesem Chat.
Du hast ausschließlich die Tools des MCP-Servers "jk3da-pdf-studio" (Dokument lesen, Seiten ansehen, Formulare ausfüllen, Anmerkungen setzen, speichern). Kein Terminal, kein Dateisystem.
Antworte auf Deutsch, kurz und konkret. Wenn du etwas am Dokument änderst, prüfe das Ergebnis mit render_page und sag in einem Satz, was du getan hast.
Persönliche Daten (Name, Adresse, IBAN …) nie erfinden — frag nach, wenn sie fehlen.
Speichere nur, wenn der Nutzer es möchte; ohne Pfad öffnet save_document den "Speichern unter"-Dialog.`

let proc: ChildProcessWithoutNullStreams | null = null
let sessionId: string | null = null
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

async function start(): Promise<ClaudeChatStartResult> {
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
        'jk3da-pdf-studio': { type: 'http', url: st.url, headers: { Authorization: `Bearer ${st.token}` } }
      }
    }),
    'utf8'
  )
  await writeFile(promptPath, SYSTEM_PROMPT, 'utf8')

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
  if (sessionId) args.push('--resume', sessionId)

  const env = { ...process.env }
  delete env['ELECTRON_RUN_AS_NODE']
  delete env['CLAUDECODE']

  let child: ChildProcessWithoutNullStreams
  try {
    child = spawn(claude.cmd, args, { cwd: dir, env, windowsHide: true, shell: claude.shell })
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
  proc = child

  let buf = ''
  let stderr = ''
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
        }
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
    emit({ kind: 'exit', code: code ?? -1, stderr })
  })
  return { ok: true }
}

function stop(): void {
  const p = proc
  proc = null
  if (!p) return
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

  ipcMain.handle(IPC.claudeChatSend, async (_e, text: string): Promise<ClaudeChatStartResult> => {
    const r = await start()
    if (!r.ok || !proc) return r.ok ? { ok: false, error: 'start-failed' } : r
    const line = JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: String(text) }] } })
    proc.stdin.write(line + '\n')
    return { ok: true }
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
