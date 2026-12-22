// Chat-Verlauf des Claude-Seitenfensters: ein JSON pro Gespräch unter
// userData/claude-panel/chats/. Bleibt lokal; Claude Code selbst hält zusätzlich
// seine Session (für --resume), die App speichert nur, was im Fenster sichtbar war.

import { app, ipcMain } from 'electron'
import { mkdir, readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { IPC, type ChatHistoryEntry, type ChatHistorySummary } from '../../shared/types'

const MAX_CHATS = 200
const ID_RE = /^[A-Za-z0-9-]{8,64}$/

const chatsDir = (): string => join(app.getPath('userData'), 'claude-panel', 'chats')

function fileFor(id: string): string {
  if (!ID_RE.test(id)) throw new Error('Ungültige Chat-ID')
  return join(chatsDir(), `${id}.json`)
}

async function readEntry(path: string): Promise<ChatHistoryEntry | null> {
  try {
    const e = JSON.parse(await readFile(path, 'utf8')) as ChatHistoryEntry
    return e && typeof e.id === 'string' && Array.isArray(e.messages) ? e : null
  } catch {
    return null
  }
}

export async function listChats(): Promise<ChatHistorySummary[]> {
  let names: string[]
  try {
    names = (await readdir(chatsDir())).filter((n) => n.endsWith('.json'))
  } catch {
    return []
  }
  const entries = (await Promise.all(names.map((n) => readEntry(join(chatsDir(), n))))).filter(
    (e): e is ChatHistoryEntry => e !== null
  )
  entries.sort((a, b) => b.updated - a.updated)
  return entries.map(({ messages, sessionId: _s, ...rest }) => ({ ...rest, count: messages.length }))
}

export async function saveChat(entry: ChatHistoryEntry): Promise<void> {
  if (!entry || !Array.isArray(entry.messages) || entry.messages.length === 0) return
  const path = fileFor(entry.id)
  await mkdir(chatsDir(), { recursive: true })
  // Erst temporär schreiben, dann umbenennen: kein halber Verlauf bei Absturz.
  const tmp = `${path}.tmp`
  await writeFile(tmp, JSON.stringify(entry), 'utf8')
  await rename(tmp, path)
  await prune()
}

/** Älteste Chats über MAX_CHATS hinaus entfernen. */
async function prune(): Promise<void> {
  const all = await listChats()
  for (const old of all.slice(MAX_CHATS)) await deleteChat(old.id)
}

export async function deleteChat(id: string): Promise<void> {
  try {
    await unlink(fileFor(id))
  } catch {
    /* schon weg */
  }
}

export function initChatHistory(): void {
  ipcMain.handle(IPC.claudeHistoryList, () => listChats())
  ipcMain.handle(IPC.claudeHistoryLoad, (_e, id: string) => readEntry(fileFor(String(id))))
  ipcMain.handle(IPC.claudeHistorySave, (_e, entry: ChatHistoryEntry) => saveChat(entry))
  ipcMain.handle(IPC.claudeHistoryDelete, (_e, id: string) => deleteChat(String(id)))
}
