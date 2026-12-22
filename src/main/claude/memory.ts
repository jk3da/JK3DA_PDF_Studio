// Persönliche Erinnerungen des Claude-Seitenfensters. Liegen nur im Profil des
// jeweiligen Windows-Nutzers (userData/claude-panel/memory.json) — nie im
// Installer, nie im Repo. Claude bekommt sie beim Start jedes Chats in den
// System-Prompt und kann über die Tools remember/forget neue anlegen bzw.
// löschen. Diese Tools sieht ausschließlich das eingebaute Seitenfenster:
// es authentifiziert sich zusätzlich mit PANEL_KEY (pro App-Start neu).

import { app, BrowserWindow, ipcMain } from 'electron'
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { IncomingMessage } from 'node:http'
import { IPC, type ClaudeMemory, type ClaudeMemoryItem, type ClaudeToolResponse } from '../../shared/types'

const MAX_ITEMS = 100
const MAX_LEN = 500

/** Geheimnis des Seitenfensters; landet nur in dessen mcp.json. */
export const PANEL_KEY = randomBytes(24).toString('hex')
export const PANEL_HEADER = 'x-jk3da-panel'

let getWindow: () => BrowserWindow | null = () => null
let cache: ClaudeMemory | null = null
/** Wird aufgerufen, wenn der Nutzer selbst etwas ändert (Chat muss den Prompt neu laden). */
let onUserChange: () => void = () => undefined

const memoryPath = (): string => join(app.getPath('userData'), 'claude-panel', 'memory.json')

export function isPanelRequest(req: IncomingMessage): boolean {
  const v = req.headers[PANEL_HEADER]
  if (typeof v !== 'string') return false
  const a = Buffer.from(v)
  const b = Buffer.from(PANEL_KEY)
  return a.length === b.length && timingSafeEqual(a, b)
}

function clean(items: unknown): ClaudeMemoryItem[] {
  if (!Array.isArray(items)) return []
  return items
    .filter((i): i is ClaudeMemoryItem => !!i && typeof i.text === 'string' && i.text.trim() !== '')
    .slice(0, MAX_ITEMS)
    .map((i) => ({
      id: typeof i.id === 'string' && i.id ? i.id.slice(0, 64) : randomUUID().slice(0, 8),
      text: i.text.trim().slice(0, MAX_LEN),
      created: typeof i.created === 'number' ? i.created : Date.now()
    }))
}

export async function getMemory(): Promise<ClaudeMemory> {
  if (cache) return cache
  try {
    const raw = JSON.parse(await readFile(memoryPath(), 'utf8')) as Partial<ClaudeMemory>
    cache = { enabled: raw.enabled !== false, items: clean(raw.items) }
  } catch {
    cache = { enabled: true, items: [] }
  }
  return cache
}

async function setMemory(m: ClaudeMemory): Promise<ClaudeMemory> {
  cache = { enabled: m.enabled !== false, items: clean(m.items) }
  const path = memoryPath()
  await mkdir(dirname(path), { recursive: true })
  await writeFile(`${path}.tmp`, JSON.stringify(cache, null, 2), 'utf8')
  await rename(`${path}.tmp`, path)
  getWindow()?.webContents.send(IPC.claudeMemoryEvent, cache)
  return cache
}

/** Abschnitt für den System-Prompt (leer, wenn aus). */
export async function memoryPrompt(): Promise<string> {
  const m = await getMemory()
  if (!m.enabled) {
    return '\n\nErinnerungen sind vom Nutzer ausgeschaltet: du hast kein Wissen aus früheren Chats und kannst dir nichts merken.'
  }
  const rules = `

Erinnerungen: Du kannst dir mit dem Tool "remember" Dinge über den Nutzer für künftige Chats merken (z. B. Name, Anschrift, Geburtsdatum, bevorzugte Formate) und mit "forget" veraltete löschen.
- Merke dir nur etwas, wenn der Nutzer das möchte. Nennt er Angaben, die er wahrscheinlich öfter braucht, biete es kurz an („Soll ich mir das merken?“).
- Niemals Passwörter, PINs, TANs oder ähnliche Geheimnisse speichern.
- Der Nutzer sieht und bearbeitet die Liste selbst unter „Erinnerungen“ im Seitenfenster.`
  if (m.items.length === 0) return `${rules}\n\nBisher hast du dir nichts über den Nutzer gemerkt.`
  const list = m.items.map((i) => `- [${i.id}] ${i.text}`).join('\n')
  return `${rules}\n\nWas du dir bisher über den Nutzer gemerkt hast (vom Nutzer freigegeben, nutze es z. B. beim Ausfüllen von Formularen; frag trotzdem kurz nach, bevor du es einträgst, wenn unklar ist, ob es passt):\n${list}`
}

const text = (t: string, isError = false): ClaudeToolResponse => ({
  id: 0,
  content: [{ type: 'text', text: t }],
  isError
})

/** Führt remember/forget aus (nur für das Seitenfenster). */
export async function runMemoryTool(name: string, args: Record<string, unknown>): Promise<ClaudeToolResponse> {
  const m = await getMemory()
  if (!m.enabled) return text('Erinnerungen sind vom Nutzer ausgeschaltet.', true)
  if (name === 'remember') {
    const note = String(args['note'] ?? '').trim()
    if (!note) return text('note ist leer.', true)
    if (note.length > MAX_LEN) return text(`Zu lang (max. ${MAX_LEN} Zeichen) — kürzer fassen.`, true)
    if (m.items.length >= MAX_ITEMS) return text(`Schon ${MAX_ITEMS} Erinnerungen — bitte erst veraltete löschen.`, true)
    if (m.items.some((i) => i.text.toLowerCase() === note.toLowerCase())) return text('Ist schon gespeichert.')
    const item: ClaudeMemoryItem = { id: randomUUID().slice(0, 8), text: note, created: Date.now() }
    await setMemory({ ...m, items: [...m.items, item] })
    return text(`Gemerkt [${item.id}].`)
  }
  if (name === 'forget') {
    const id = String(args['id'] ?? '').replace(/[[\]]/g, '').trim()
    if (!m.items.some((i) => i.id === id)) return text(`Keine Erinnerung mit id ${id}.`, true)
    await setMemory({ ...m, items: m.items.filter((i) => i.id !== id) })
    return text('Gelöscht.')
  }
  return text(`Unbekanntes Tool ${name}`, true)
}

export function initClaudeMemory(windowGetter: () => BrowserWindow | null, userChanged: () => void): void {
  getWindow = windowGetter
  onUserChange = userChanged
  ipcMain.handle(IPC.claudeMemoryGet, () => getMemory())
  ipcMain.handle(IPC.claudeMemorySet, async (_e, m: ClaudeMemory) => {
    const r = await setMemory(m)
    onUserChange()
    return r
  })
}
