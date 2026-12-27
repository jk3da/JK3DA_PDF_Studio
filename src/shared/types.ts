// Typen, die zwischen Main-, Preload- und Renderer-Prozess geteilt werden.

/** Ergebnis eines "Datei öffnen"-Dialogs aus dem Main-Prozess. */
export interface OpenedPdf {
  /** Absoluter Pfad der geöffneten Datei. */
  path: string
  /** Reiner Dateiname (z. B. "rechnung.pdf"). */
  name: string
  /** Roh-Bytes der PDF-Datei. */
  bytes: Uint8Array
}

/** Ergebnis eines "Speichern unter"-Dialogs. */
export interface SavedPdf {
  path: string
  name: string
}

/** Ergebnis eines Batch-Exports in einen Ordner. */
export interface SavedBatch {
  dir: string
  count: number
}

/** Eine Datei für den Batch-Export. */
export interface BatchFile {
  name: string
  bytes: Uint8Array
}

/** Eine geöffnete Bilddatei. */
export interface ImageInput {
  name: string
  bytes: Uint8Array
}

/** Berechtigungen für die Verschlüsselung. */
export interface EncryptPermissions {
  print: boolean
  modify: boolean
  copy: boolean
}

export interface EncryptRequest {
  bytes: Uint8Array
  userPassword: string
  ownerPassword: string
  permissions: EncryptPermissions
}

export type EncryptResult = { ok: true; bytes: Uint8Array } | { ok: false; error: string }

export type CompressResult = { ok: true; bytes: Uint8Array } | { ok: false; error: string }
export type OfficeResult = { ok: true; bytes: Uint8Array; name: string } | { ok: false; error: string }

/** Zustand der Claude-Steuerung (lokaler MCP-Server, nur 127.0.0.1). */
export interface ClaudeBridgeStatus {
  enabled: boolean
  running: boolean
  port: number
  token: string
  /** MCP-Endpunkt, z. B. http://127.0.0.1:47821/mcp */
  url: string
  error?: string
  /** stdio-Brücke für Claude Desktop (Pfad zum Skript) + Programm, das sie startet. */
  stdioScript: string
  execPath: string
}

/** Ein Tool-Aufruf von Claude, den der Main-Prozess an den Renderer gibt. */
export interface ClaudeToolRequest {
  id: number
  tool: string
  args: Record<string, unknown>
  /** Aufruf aus dem eingebauten Seitenfenster (dort gilt die gewählte Arbeitsweise). */
  panel?: boolean
}

export type ClaudeToolContent =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string }

export interface ClaudeToolResponse {
  id: number
  content: ClaudeToolContent[]
  isError?: boolean
}

/** Direktes Schreiben einer PDF durch Claude (ohne Dialog, mit Schutzregeln). */
export interface ClaudeWriteRequest {
  path: string
  bytes: Uint8Array
  overwrite: boolean
  /** Pfad des ursprünglich geöffneten Dokuments — wird nie überschrieben. */
  originalPath: string | null
}
export type ClaudeWriteResult = { ok: true; path: string; name: string } | { ok: false; error: string }

/** Claude-Seitenfenster: Ereignis aus dem headless Claude-Code-Prozess. */
export type ClaudeChatEvent =
  | { kind: 'message'; msg: Record<string, unknown> }
  /** stopped = absichtlich beendet (Stopp, Chatwechsel) — kein Fehler. */
  | { kind: 'exit'; code: number; stderr: string; stopped?: boolean }
  /** Hinweis aus dem Main-Prozess, z. B. „alter Chat bei Claude abgelaufen“. */
  | { kind: 'notice'; text: string }

export type ClaudeChatStartResult = { ok: true } | { ok: false; error: string }

/** Ein Baustein einer Chat-Nachricht im Seitenfenster. */
export type ChatBlock =
  | { kind: 'text'; text: string }
  /** Claudes Überlegungen (eingeklappt gezeigt). */
  | { kind: 'thinking'; text: string }
  /** Angehängtes Bild; `data` (Base64) ist im gespeicherten Verlauf leer. */
  | { kind: 'image'; mime: string; data: string }
  /** Im Dokument markierte Stelle, die der Nutzer zur Frage mitgegeben hat. */
  | { kind: 'quote'; text: string; page: number }
  | {
      kind: 'tool'
      id: string
      title: string
      /** denied = vom Nutzer abgelehnt oder durch „Nur lesen“ verhindert. */
      status: 'running' | 'ok' | 'error' | 'denied'
      /** Was Claude dem Werkzeug mitgegeben hat (JSON-Text, gekürzt). */
      input?: string
      /** Was das Werkzeug geantwortet hat (Text, gekürzt). */
      result?: string
    }

/** Bild, das der Nutzer einer Nachricht beilegt. */
export interface ChatImage {
  mime: string
  /** Base64 ohne Präfix. */
  data: string
}

/** Womit Claude im Seitenfenster arbeitet (null = Voreinstellung von Claude Code). */
export interface ChatOptions {
  model: string | null
  effort: string | null
}

export interface ChatMessage {
  id: number
  role: 'user' | 'assistant'
  blocks: ChatBlock[]
}

/** Gespeicherter Chat (userData/claude-panel/chats/<id>.json). */
export interface ChatHistoryEntry {
  /** Eigene ID der App (bleibt gleich, auch wenn Claude eine neue Session-ID vergibt). */
  id: string
  /** Claude-Code-Session zum Fortsetzen (--resume); null = noch keine. */
  sessionId: string | null
  title: string
  /** Name des Dokuments, das beim Start des Chats offen war. */
  doc: string | null
  created: number
  updated: number
  messages: ChatMessage[]
}

/** Persönliche Erinnerungen des Seitenfensters (userData/claude-panel/memory.json). */
export interface ClaudeMemoryItem {
  id: string
  text: string
  created: number
}
export interface ClaudeMemory {
  /** Aus = Claude bekommt die Erinnerungen nicht und kann sich nichts merken. */
  enabled: boolean
  items: ClaudeMemoryItem[]
}

export type ChatHistorySummary = Omit<ChatHistoryEntry, 'messages' | 'sessionId'> & { count: number }

/** IPC-Kanalnamen zentral, damit Main und Preload sich nicht vertippen. */
/** Geschütztes PDF für die Arbeit in der App entschlüsseln (über qpdf). */
export interface UnlockRequest {
  bytes: Uint8Array
  password: string
}

export type UnlockResult =
  /** Datei ist nicht verschlüsselt. */
  | { status: 'plain' }
  /** Entschlüsselt. 'password' = Öffnen-Passwort war nötig, 'restricted' = nur Rechteschutz. */
  | { status: 'ok'; bytes: Uint8Array; protection: 'password' | 'restricted' }
  /** Passwort fehlt oder ist falsch. */
  | { status: 'need-password' }
  | { status: 'no-qpdf' }
  | { status: 'error'; error: string }

export const IPC = {
  openPdf: 'dialog:openPdf',
  openPdfPath: 'file:openPdfPath',
  openFileEvent: 'app:openFile',
  printBegin: 'app:printBegin',
  printPage: 'app:printPage',
  printRun: 'app:printRun',
  setDirty: 'app:setDirty',
  openImages: 'dialog:openImages',
  savePdf: 'dialog:savePdf',
  savePdfBatch: 'dialog:savePdfBatch',
  toolAvailable: 'sidecar:toolAvailable',
  encryptPdf: 'sidecar:encryptPdf',
  compressPdf: 'sidecar:compressPdf',
  convertOfficeToPdf: 'sidecar:convertOfficeToPdf',
  unlockPdf: 'sidecar:unlockPdf',
  systemFont: 'file:systemFont',
  writePdfPath: 'file:writePdfPath',
  openExternal: 'app:openExternal',
  licenses: 'app:licenses',
  winMinimize: 'win:minimize',
  winMaximizeToggle: 'win:maximizeToggle',
  winClose: 'win:close',
  winIsMaximized: 'win:isMaximized',
  toggleFullscreen: 'win:toggleFullscreen',
  claudeGetStatus: 'claude:getStatus',
  claudeSetEnabled: 'claude:setEnabled',
  claudeRegenerateToken: 'claude:regenerateToken',
  claudeStatusEvent: 'claude:status',
  claudeRequest: 'claude:request',
  claudeResponse: 'claude:response',
  claudeWritePdf: 'claude:writePdf',
  claudeReady: 'claude:ready',
  claudeChatSend: 'claudeChat:send',
  claudeChatStop: 'claudeChat:stop',
  claudeChatReset: 'claudeChat:reset',
  claudeChatAvailable: 'claudeChat:available',
  claudeChatEvent: 'claudeChat:event',
  claudeChatResume: 'claudeChat:resume',
  claudeHistoryList: 'claudeHistory:list',
  claudeHistoryLoad: 'claudeHistory:load',
  claudeHistorySave: 'claudeHistory:save',
  claudeHistoryDelete: 'claudeHistory:delete',
  claudeMemoryGet: 'claudeMemory:get',
  claudeMemorySet: 'claudeMemory:set',
  claudeMemoryEvent: 'claudeMemory:event',
  ping: 'app:ping',
  getVersion: 'app:getVersion'
} as const
