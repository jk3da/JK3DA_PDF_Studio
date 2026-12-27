import { contextBridge, ipcRenderer, webUtils } from 'electron'
import {
  IPC,
  type OpenedPdf,
  type SavedPdf,
  type SavedBatch,
  type BatchFile,
  type EncryptRequest,
  type EncryptResult,
  type ImageInput,
  type CompressResult,
  type OfficeResult,
  type UnlockRequest,
  type UnlockResult,
  type ClaudeBridgeStatus,
  type ClaudeToolRequest,
  type ClaudeToolResponse,
  type ClaudeWriteRequest,
  type ClaudeWriteResult,
  type ClaudeChatEvent,
  type ChatHistoryEntry,
  type ChatHistorySummary,
  type ClaudeMemory,
  type ClaudeChatStartResult,
  type ChatOptions,
  type ChatImage
} from '../shared/types'

/**
 * Sichere, minimale API für den Renderer. Kein direkter Node-/IPC-Zugriff;
 * alles läuft über diese whitelist-artige Brücke (contextIsolation: true).
 */
const api = {
  /** Öffnet den nativen "PDF öffnen"-Dialog im Main-Prozess. */
  openPdf: (): Promise<OpenedPdf | null> => ipcRenderer.invoke(IPC.openPdf),
  /** Lädt eine PDF direkt von einem Pfad (Zuletzt verwendet). */
  openPdfPath: (path: string): Promise<OpenedPdf | null> =>
    ipcRenderer.invoke(IPC.openPdfPath, path),
  /** Abo für "Datei von außen geöffnet" (Doppelklick / zweite Instanz). */
  onOpenFile: (cb: (f: OpenedPdf) => void): (() => void) => {
    const handler = (_e: unknown, f: OpenedPdf): void => cb(f)
    ipcRenderer.on(IPC.openFileEvent, handler)
    return () => {
      ipcRenderer.removeListener(IPC.openFileEvent, handler)
    }
  },
  /** Meldet ungespeicherte Änderungen an den Main-Prozess (Schließen-Schutz). */
  setDirtyFlag: (d: boolean): void => {
    ipcRenderer.send(IPC.setDirty, d)
  },
  /** Druckt fertiges HTML über ein unsichtbares Fenster + System-Dialog. */
  /** Druckauftrag: beginnen, Seiten einzeln nachreichen (JPEG), dann drucken oder verwerfen. */
  printBegin: (): Promise<string> => ipcRenderer.invoke(IPC.printBegin),
  printPage: (id: string, jpg: Uint8Array): Promise<boolean> => ipcRenderer.invoke(IPC.printPage, { id, jpg }),
  printRun: (id: string, print: boolean): Promise<boolean> => ipcRenderer.invoke(IPC.printRun, { id, print }),
  /** Öffnet einen Mehrfach-Dialog für Bilder (PNG/JPG). */
  openImages: (): Promise<ImageInput[] | null> => ipcRenderer.invoke(IPC.openImages),
  /** Öffnet "Speichern unter" und schreibt die Bytes auf die Platte. */
  savePdf: (bytes: Uint8Array, defaultName?: string): Promise<SavedPdf | null> =>
    ipcRenderer.invoke(IPC.savePdf, { bytes, defaultName }),
  /** Schreibt ohne Dialog in eine Datei, die in dieser Sitzung über "Speichern unter" angelegt wurde. */
  writePdfPath: (path: string, bytes: Uint8Array): Promise<{ ok: true } | { ok: false; error: string }> =>
    ipcRenderer.invoke(IPC.writePdfPath, { path, bytes }),
  /** Wählt einen Zielordner und schreibt mehrere PDFs (z. B. Aufteilen). */
  savePdfBatch: (files: BatchFile[]): Promise<SavedBatch | null> =>
    ipcRenderer.invoke(IPC.savePdfBatch, { files }),
  /** Prüft, ob ein natives Sidecar (z. B. "qpdf") vorhanden ist. */
  toolAvailable: (name: string): Promise<boolean> => ipcRenderer.invoke(IPC.toolAvailable, name),
  /** Verschlüsselt das PDF via qpdf (falls vorhanden). */
  encryptPdf: (req: EncryptRequest): Promise<EncryptResult> =>
    ipcRenderer.invoke(IPC.encryptPdf, req),
  /** Komprimiert das PDF via Ghostscript. */
  compressPdf: (bytes: Uint8Array, quality: string): Promise<CompressResult> =>
    ipcRenderer.invoke(IPC.compressPdf, { bytes, quality }),
  /** Konvertiert eine gewählte Office-Datei zu PDF via LibreOffice. */
  convertOfficeToPdf: (): Promise<OfficeResult> => ipcRenderer.invoke(IPC.convertOfficeToPdf),
  /** Entschlüsselt ein geschütztes PDF für die Arbeit in der App (qpdf). */
  unlockPdf: (req: UnlockRequest): Promise<UnlockResult> => ipcRenderer.invoke(IPC.unlockPdf, req),
  /** Bytes einer Windows-Systemschrift (nur Dateinamen aus der festen Liste) oder null. */
  systemFont: (file: string): Promise<Uint8Array | null> => ipcRenderer.invoke(IPC.systemFont, file),
  /** Öffnet eine Web- oder Mail-Adresse im Standardprogramm (nur http, https, mailto). */
  openExternal: (url: string): Promise<boolean> => ipcRenderer.invoke(IPC.openExternal, url),
  /** Lizenztexte der enthaltenen Software (null, wenn die Liste fehlt — etwa in der Entwicklung). */
  licenses: (): Promise<string | null> => ipcRenderer.invoke(IPC.licenses),
  /** Dateipfad einer hereingezogenen Datei ('' wenn sie keinen hat). */
  pathForFile: (file: File): string => {
    try {
      return webUtils.getPathForFile(file)
    } catch {
      return ''
    }
  },
  /** Fenster-Steuerung (eigene Titelleiste). */
  winMinimize: (): Promise<void> => ipcRenderer.invoke(IPC.winMinimize),
  winMaximizeToggle: (): Promise<boolean> => ipcRenderer.invoke(IPC.winMaximizeToggle),
  winClose: (): Promise<void> => ipcRenderer.invoke(IPC.winClose),
  winIsMaximized: (): Promise<boolean> => ipcRenderer.invoke(IPC.winIsMaximized),
  toggleFullscreen: (): Promise<boolean> => ipcRenderer.invoke(IPC.toggleFullscreen),
  /** Claude-Steuerung (lokaler MCP-Server). */
  claude: {
    getStatus: (): Promise<ClaudeBridgeStatus> => ipcRenderer.invoke(IPC.claudeGetStatus),
    setEnabled: (on: boolean): Promise<ClaudeBridgeStatus> => ipcRenderer.invoke(IPC.claudeSetEnabled, on),
    regenerateToken: (): Promise<ClaudeBridgeStatus> => ipcRenderer.invoke(IPC.claudeRegenerateToken),
    onStatus: (cb: (s: ClaudeBridgeStatus) => void): (() => void) => {
      const h = (_e: unknown, st: ClaudeBridgeStatus): void => cb(st)
      ipcRenderer.on(IPC.claudeStatusEvent, h)
      return () => {
        ipcRenderer.removeListener(IPC.claudeStatusEvent, h)
      }
    },
    /** Tool-Aufrufe von Claude empfangen. */
    onRequest: (cb: (r: ClaudeToolRequest) => void): (() => void) => {
      const h = (_e: unknown, r: ClaudeToolRequest): void => cb(r)
      ipcRenderer.on(IPC.claudeRequest, h)
      return () => {
        ipcRenderer.removeListener(IPC.claudeRequest, h)
      }
    },
    /** Renderer ist bereit, Tool-Aufrufe anzunehmen. */
    ready: (): void => {
      ipcRenderer.send(IPC.claudeReady)
    },
    respond: (r: ClaudeToolResponse): void => {
      ipcRenderer.send(IPC.claudeResponse, r)
    },
    /** PDF direkt schreiben (nie das Original, nur bei aktiver Steuerung). */
    writePdf: (req: ClaudeWriteRequest): Promise<ClaudeWriteResult> => ipcRenderer.invoke(IPC.claudeWritePdf, req)
  },
  /** Claude-Seitenfenster (headless Claude Code). */
  claudeChat: {
    send: (text: string, options?: ChatOptions, images?: ChatImage[]): Promise<ClaudeChatStartResult> =>
      ipcRenderer.invoke(IPC.claudeChatSend, text, options, images),
    stop: (): Promise<void> => ipcRenderer.invoke(IPC.claudeChatStop),
    reset: (): Promise<void> => ipcRenderer.invoke(IPC.claudeChatReset),
    available: (): Promise<boolean> => ipcRenderer.invoke(IPC.claudeChatAvailable),
    /** Alten Chat fortsetzen (Claude-Session-ID) bzw. null = frisch. */
    resume: (sessionId: string | null): Promise<void> => ipcRenderer.invoke(IPC.claudeChatResume, sessionId),
    historyList: (): Promise<ChatHistorySummary[]> => ipcRenderer.invoke(IPC.claudeHistoryList),
    historyLoad: (id: string): Promise<ChatHistoryEntry | null> => ipcRenderer.invoke(IPC.claudeHistoryLoad, id),
    historySave: (entry: ChatHistoryEntry): Promise<void> => ipcRenderer.invoke(IPC.claudeHistorySave, entry),
    historyDelete: (id: string): Promise<void> => ipcRenderer.invoke(IPC.claudeHistoryDelete, id),
    memoryGet: (): Promise<ClaudeMemory> => ipcRenderer.invoke(IPC.claudeMemoryGet),
    memorySet: (m: ClaudeMemory): Promise<ClaudeMemory> => ipcRenderer.invoke(IPC.claudeMemorySet, m),
    onMemory: (cb: (m: ClaudeMemory) => void): (() => void) => {
      const h = (_e: unknown, m: ClaudeMemory): void => cb(m)
      ipcRenderer.on(IPC.claudeMemoryEvent, h)
      return () => {
        ipcRenderer.removeListener(IPC.claudeMemoryEvent, h)
      }
    },
    onEvent: (cb: (e: ClaudeChatEvent) => void): (() => void) => {
      const h = (_e: unknown, ev: ClaudeChatEvent): void => cb(ev)
      ipcRenderer.on(IPC.claudeChatEvent, h)
      return () => {
        ipcRenderer.removeListener(IPC.claudeChatEvent, h)
      }
    }
  },
  /** Healthcheck-Roundtrip Renderer -> Main -> Renderer. */
  ping: (): Promise<string> => ipcRenderer.invoke(IPC.ping),
  /** App-Version aus dem Main-Prozess. */
  getVersion: (): Promise<string> => ipcRenderer.invoke(IPC.getVersion)
}

export type Jk3daApi = typeof api

if (process.contextIsolated) {
  contextBridge.exposeInMainWorld('jk3da', api)
} else {
  // Fallback (sollte bei contextIsolation: true nie eintreten).
  ;(globalThis as unknown as { jk3da: Jk3daApi }).jk3da = api
}
