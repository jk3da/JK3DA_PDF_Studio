import { app, BrowserWindow, ipcMain, dialog, shell, Menu, session } from 'electron'
import { pathToFileURL } from 'node:url'
import { join, basename } from 'node:path'
import { readFile, writeFile, rm, mkdir, rename, mkdtemp } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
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
  type UnlockResult
} from '../shared/types'
import { SYSTEM_FONT_FILES } from '../shared/systemFonts'
import { buildPrintHtml } from '../shared/printHtml'
import { toolAvailable, runBinary } from './sidecars'
import { initClaudeBridge, shutdownClaudeBridge } from './claude/bridge'
import { initClaudeChat, shutdownClaudeChat } from './claude/chat'
import { initChatHistory } from './claude/history'

const isDev = !!process.env['ELECTRON_RENDERER_URL']

let mainWindow: BrowserWindow | null = null
/** Ungespeicherte Änderungen? Wird vom Renderer gemeldet (app:setDirty). */
let rendererDirty = false
/**
 * Dateien, die in dieser Sitzung über den Speichern-Dialog angelegt wurden. Nur
 * dorthin darf "Speichern" direkt schreiben — nie stillschweigend ins Original.
 */
const ownFiles = new Set<string>()
const fileKey = (p: string): string => p.toLowerCase()

/** Erst in eine Nachbardatei schreiben, dann umbenennen: ein Absturz hinterlässt keine halbe PDF. */
async function writeAtomic(filePath: string, bytes: Uint8Array): Promise<void> {
  const tmp = `${filePath}.${process.pid}.tmp`
  try {
    await writeFile(tmp, Buffer.from(bytes))
    await rename(tmp, filePath)
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => undefined)
    throw e
  }
}

/** Liest eine PDF und schiebt sie als Open-Event in den Renderer. */
async function openPathInWindow(win: BrowserWindow, filePath: string): Promise<void> {
  try {
    const data = await readFile(filePath)
    const payload: OpenedPdf = {
      path: filePath,
      name: basename(filePath),
      bytes: new Uint8Array(data)
    }
    win.webContents.send(IPC.openFileEvent, payload)
  } catch {
    /* Datei nicht lesbar — ignorieren */
  }
}

/** PDF-Pfad aus Startargumenten (Doppelklick / "Öffnen mit"). */
function pdfArgFrom(argv: string[]): string | null {
  const args = argv.slice(app.isPackaged ? 1 : 2)
  return args.find((a) => a.toLowerCase().endsWith('.pdf') && existsSync(a)) ?? null
}

function createWindow(): void {
  const window = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 960,
    minHeight: 620,
    show: false,
    frame: false,
    autoHideMenuBar: true,
    backgroundColor: '#1b1f24',
    title: 'JK3DA PDF Studio',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Seiten werden auch im Hintergrund gerendert (Export, Schwärzen, Drucken, Claude):
      // Ohne das bleibt die Arbeit stehen, sobald das Fenster minimiert oder verdeckt ist.
      backgroundThrottling: false
    }
  })

  mainWindow = window
  window.on('ready-to-show', () => window.show())
  window.on('closed', () => {
    if (mainWindow === window) mainWindow = null
  })

  // Verlustfrei: Schließen mit ungespeicherten Änderungen erst bestätigen.
  window.on('close', (e) => {
    if (!rendererDirty) return
    const choice = dialog.showMessageBoxSync(window, {
      type: 'warning',
      buttons: ['Schließen ohne Speichern', 'Abbrechen'],
      defaultId: 1,
      cancelId: 1,
      title: 'Ungespeicherte Änderungen',
      message: 'Das Dokument hat ungespeicherte Änderungen.',
      detail: 'Beim Schließen gehen die Änderungen verloren.'
    })
    if (choice === 1) e.preventDefault()
    else rendererDirty = false
  })

  // Offline-first: Die App öffnet von sich aus kein weiteres Fenster und keine Adresse.
  // Links aus Dokumenten gehen nach Rückfrage über IPC.openExternal — nirgends sonst.
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

  // Das Fenster zeigt immer nur die App. Jede andere Navigation (eine fallen gelassene
  // Datei, ein Link) würde die Oberfläche samt ungespeicherter Arbeit ersetzen.
  window.webContents.on('will-navigate', (e, url) => {
    const dev = process.env['ELECTRON_RENDERER_URL']
    if (isDev && dev && url.startsWith(dev)) return
    e.preventDefault()
  })

  if (isDev) {
    window.loadURL(process.env['ELECTRON_RENDERER_URL'] as string)
  } else {
    window.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

function registerIpc(): void {
  ipcMain.handle(IPC.ping, () => 'pong')

  ipcMain.handle(IPC.getVersion, () => app.getVersion())

  // Fenster-Steuerung (rahmenloses Fenster -> eigene Titelleiste).
  ipcMain.handle(IPC.winMinimize, (e) => BrowserWindow.fromWebContents(e.sender)?.minimize())
  ipcMain.handle(IPC.winClose, (e) => BrowserWindow.fromWebContents(e.sender)?.close())
  ipcMain.handle(IPC.winMaximizeToggle, (e) => {
    const w = BrowserWindow.fromWebContents(e.sender)
    if (!w) return false
    if (w.isMaximized()) w.unmaximize()
    else w.maximize()
    return w.isMaximized()
  })
  ipcMain.handle(IPC.winIsMaximized, (e) => BrowserWindow.fromWebContents(e.sender)?.isMaximized() ?? false)
  ipcMain.handle(IPC.toggleFullscreen, (e) => {
    const w = BrowserWindow.fromWebContents(e.sender)
    if (!w) return false
    w.setFullScreen(!w.isFullScreen())
    return w.isFullScreen()
  })

  ipcMain.handle(IPC.openPdf, async (): Promise<OpenedPdf | null> => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: 'PDF öffnen',
      properties: ['openFile'],
      filters: [{ name: 'PDF-Dokumente', extensions: ['pdf'] }]
    })
    if (canceled || filePaths.length === 0) return null

    const filePath = filePaths[0]
    const data = await readFile(filePath)
    return {
      path: filePath,
      name: basename(filePath),
      bytes: new Uint8Array(data)
    }
  })

  // Renderer meldet den Dirty-Zustand (für den Schließen-Schutz).
  ipcMain.on(IPC.setDirty, (_e, d: boolean) => {
    rendererDirty = d
  })

  // PDF direkt von einem Pfad laden (Zuletzt verwendet).
  ipcMain.handle(IPC.openPdfPath, async (_e, filePath: string): Promise<OpenedPdf | null> => {
    try {
      if (!existsSync(filePath)) return null
      const data = await readFile(filePath)
      return { path: filePath, name: basename(filePath), bytes: new Uint8Array(data) }
    } catch {
      return null
    }
  })

  // Druck: Die Seiten kommen einzeln als Bilder (so bleibt der Speicherbedarf auch bei
  // langen Dokumenten klein), werden in einen Temp-Ordner gelegt und über ein unsichtbares
  // Fenster an den System-Druckdialog gegeben.
  const printJobs = new Map<string, { dir: string; files: string[] }>()
  const dropPrintJob = async (id: string): Promise<void> => {
    const job = printJobs.get(id)
    printJobs.delete(id)
    if (job) await rm(job.dir, { recursive: true, force: true }).catch(() => undefined)
  }

  ipcMain.handle(IPC.printBegin, async (): Promise<string> => {
    const id = randomUUID()
    printJobs.set(id, { dir: await mkdtemp(join(tmpdir(), 'jk3da-print-')), files: [] })
    return id
  })

  ipcMain.handle(IPC.printPage, async (_e, p: { id: string; jpg: Uint8Array }): Promise<boolean> => {
    const job = printJobs.get(p?.id)
    if (!job) return false
    const file = `seite-${job.files.length + 1}.jpg`
    await writeFile(join(job.dir, file), Buffer.from(p.jpg))
    job.files.push(file)
    return true
  })

  // print: false = Auftrag verwerfen (Abbruch/Fehler im Renderer).
  ipcMain.handle(IPC.printRun, async (_e, p: { id: string; print: boolean }): Promise<boolean> => {
    const job = printJobs.get(p?.id)
    if (!job) return false
    if (!p.print || job.files.length === 0) {
      await dropPrintJob(p.id)
      return false
    }
    const w = new BrowserWindow({ show: false })
    try {
      const html = join(job.dir, 'druck.html')
      await writeFile(html, buildPrintHtml(job.files.map((file) => ({ file }))), 'utf8')
      await w.loadFile(html)
      return await new Promise<boolean>((resolve) => {
        w.webContents.print({ silent: false, printBackground: true }, (ok) => resolve(ok))
      })
    } catch {
      return false
    } finally {
      if (!w.isDestroyed()) w.destroy()
      await dropPrintJob(p.id)
    }
  })

  ipcMain.handle(IPC.openImages, async (): Promise<ImageInput[] | null> => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: 'Bilder auswählen',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Bilder', extensions: ['png', 'jpg', 'jpeg'] }]
    })
    if (canceled || filePaths.length === 0) return null
    const out: ImageInput[] = []
    for (const p of filePaths) {
      out.push({ name: basename(p), bytes: new Uint8Array(await readFile(p)) })
    }
    return out
  })

  // "Speichern unter": schreibt die Bytes nie über das Original, sondern fragt
  // immer einen Zielpfad ab (verlustfreies Arbeitsprinzip).
  ipcMain.handle(
    IPC.savePdf,
    async (_e, payload: { bytes: Uint8Array; defaultName?: string }): Promise<SavedPdf | null> => {
      const { canceled, filePath } = await dialog.showSaveDialog({
        title: 'Speichern unter',
        defaultPath: payload.defaultName ?? 'dokument.pdf',
        filters: [{ name: 'PDF-Dokumente', extensions: ['pdf'] }]
      })
      if (canceled || !filePath) return null
      await writeAtomic(filePath, payload.bytes)
      ownFiles.add(fileKey(filePath))
      return { path: filePath, name: basename(filePath) }
    }
  )

  // "Speichern" ohne Dialog: nur in Dateien, die diese Sitzung selbst angelegt hat.
  ipcMain.handle(
    IPC.writePdfPath,
    async (_e, payload: { path: string; bytes: Uint8Array }): Promise<{ ok: true } | { ok: false; error: string }> => {
      if (typeof payload?.path !== 'string' || !ownFiles.has(fileKey(payload.path))) return { ok: false, error: 'Ziel unbekannt' }
      try {
        await writeAtomic(payload.path, payload.bytes)
        return { ok: true }
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) }
      }
    }
  )

  // Link aus einem PDF im Standardprogramm öffnen — nur Web- und Mail-Adressen, nie Dateien oder Programme.
  ipcMain.handle(IPC.openExternal, async (_e, raw: string): Promise<boolean> => {
    try {
      const u = new URL(String(raw))
      if (u.protocol !== 'http:' && u.protocol !== 'https:' && u.protocol !== 'mailto:') return false
      await shell.openExternal(u.href)
      return true
    } catch {
      return false
    }
  })

  // Batch-Export (z. B. Aufteilen in Einzelseiten): Zielordner wählen, alle schreiben.
  ipcMain.handle(
    IPC.savePdfBatch,
    async (_e, payload: { files: BatchFile[] }): Promise<SavedBatch | null> => {
      const { canceled, filePaths } = await dialog.showOpenDialog({
        title: 'Zielordner wählen',
        properties: ['openDirectory', 'createDirectory']
      })
      if (canceled || filePaths.length === 0) return null
      const dir = filePaths[0]
      for (const f of payload.files) {
        // Nur der Dateiname zählt — nie ein Pfad aus dem Ordner hinaus.
        await writeFile(join(dir, basename(f.name)), Buffer.from(f.bytes))
      }
      return { dir, count: payload.files.length }
    }
  )

  // Lizenztexte der enthaltenen Software (entstehen beim Bauen; in der Entwicklung evtl. nicht da).
  ipcMain.handle(IPC.licenses, async (): Promise<string | null> => {
    try {
      return await readFile(join(__dirname, '../renderer/THIRD-PARTY-LICENSES.txt'), 'utf8')
    } catch {
      return null
    }
  })

  // Ist ein Hilfsprogramm vorhanden (mitgeliefert: qpdf · installiert: LibreOffice, Ghostscript)?
  ipcMain.handle(IPC.toolAvailable, (_e, name: string): boolean => toolAvailable(name))

  // Verschlüsselung/Passwort/Berechtigungen via qpdf.
  ipcMain.handle(IPC.encryptPdf, async (_e, req: EncryptRequest): Promise<EncryptResult> => {
    if (!toolAvailable('qpdf')) return { ok: false, error: 'qpdf-missing' }
    const stamp = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`
    const inPath = join(tmpdir(), `jk3da-in-${stamp}.pdf`)
    const outPath = join(tmpdir(), `jk3da-out-${stamp}.pdf`)
    try {
      await writeFile(inPath, Buffer.from(req.bytes))
      const user = req.userPassword ?? ''
      const owner = req.ownerPassword || req.userPassword || ''
      const { print, modify, copy } = req.permissions
      const args = [
        '--encrypt',
        user,
        owner,
        '256',
        `--print=${print ? 'full' : 'none'}`,
        `--modify=${modify ? 'all' : 'none'}`,
        `--extract=${copy ? 'y' : 'n'}`,
        '--',
        inPath,
        outPath
      ]
      const res = await runBinary('qpdf', args)
      // qpdf: 0 = ok, 3 = ok mit Warnungen.
      if (!existsSync(outPath)) return { ok: false, error: res.stderr || `qpdf exit ${res.code}` }
      const out = await readFile(outPath)
      return { ok: true, bytes: new Uint8Array(out) }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    } finally {
      await rm(inPath, { force: true }).catch(() => undefined)
      await rm(outPath, { force: true }).catch(() => undefined)
    }
  })

  // Geschütztes PDF entschlüsseln (Öffnen-Passwort oder reiner Rechteschutz) via qpdf.
  // Das Passwort geht über stdin, nicht über die Kommandozeile.
  ipcMain.handle(IPC.unlockPdf, async (_e, req: UnlockRequest): Promise<UnlockResult> => {
    if (!toolAvailable('qpdf')) return { status: 'no-qpdf' }
    const stamp = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`
    const inPath = join(tmpdir(), `jk3da-unlock-in-${stamp}.pdf`)
    const outPath = join(tmpdir(), `jk3da-unlock-out-${stamp}.pdf`)
    const pw = req.password ?? ''
    const pwArgs = pw ? ['--password-file=-'] : []
    const stdin = pw ? `${pw}\n` : undefined
    try {
      await writeFile(inPath, Buffer.from(req.bytes))
      // 0 = Passwort nötig/falsch · 2 = nicht verschlüsselt · 3 = verschlüsselt, Passwort passt
      const check = await runBinary('qpdf', ['--requires-password', ...pwArgs, inPath], stdin)
      if (check.code === 2) return { status: 'plain' }
      if (check.code === 0) return { status: 'need-password' }
      if (check.code !== 3) return { status: 'error', error: check.stderr.trim() || `qpdf exit ${check.code}` }
      const res = await runBinary('qpdf', ['--decrypt', ...pwArgs, inPath, outPath], stdin)
      if (!existsSync(outPath)) return { status: 'error', error: res.stderr.trim() || `qpdf exit ${res.code}` }
      return { status: 'ok', bytes: new Uint8Array(await readFile(outPath)), protection: pw ? 'password' : 'restricted' }
    } catch (e) {
      return { status: 'error', error: e instanceof Error ? e.message : String(e) }
    } finally {
      await rm(inPath, { force: true }).catch(() => undefined)
      await rm(outPath, { force: true }).catch(() => undefined)
    }
  })

  // Windows-Systemschrift zum Einbetten lesen (nur Dateinamen aus der festen Liste).
  ipcMain.handle(IPC.systemFont, async (_e, file: string): Promise<Uint8Array | null> => {
    if (typeof file !== 'string' || !SYSTEM_FONT_FILES.includes(file)) return null
    try {
      const dir = join(process.env['WINDIR'] ?? process.env['SystemRoot'] ?? 'C:\\Windows', 'Fonts')
      return new Uint8Array(await readFile(join(dir, file)))
    } catch {
      return null
    }
  })

  // Komprimieren via Ghostscript.
  ipcMain.handle(
    IPC.compressPdf,
    async (_e, payload: { bytes: Uint8Array; quality: string }): Promise<CompressResult> => {
      if (!toolAvailable('gswin64c')) return { ok: false, error: 'gswin64c-missing' }
      const stamp = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`
      const inPath = join(tmpdir(), `jk3da-gs-in-${stamp}.pdf`)
      const outPath = join(tmpdir(), `jk3da-gs-out-${stamp}.pdf`)
      try {
        await writeFile(inPath, Buffer.from(payload.bytes))
        const quality = ['screen', 'ebook', 'printer', 'prepress'].includes(payload.quality) ? payload.quality : 'ebook'
        const res = await runBinary(
          'gswin64c',
          ['-sDEVICE=pdfwrite', '-dCompatibilityLevel=1.4', `-dPDFSETTINGS=/${quality}`, '-dNOPAUSE', '-dBATCH', '-dQUIET', '-dSAFER', `-sOutputFile=${outPath}`, inPath],
          undefined,
          15 * 60_000
        )
        if (!existsSync(outPath)) return { ok: false, error: res.stderr || `gs exit ${res.code}` }
        return { ok: true, bytes: new Uint8Array(await readFile(outPath)) }
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) }
      } finally {
        await rm(inPath, { force: true }).catch(() => undefined)
        await rm(outPath, { force: true }).catch(() => undefined)
      }
    }
  )

  // Office -> PDF via LibreOffice (soffice --headless).
  ipcMain.handle(IPC.convertOfficeToPdf, async (): Promise<OfficeResult> => {
    if (!toolAvailable('soffice')) return { ok: false, error: 'soffice-missing' }
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: 'Office-Datei wählen',
      properties: ['openFile'],
      filters: [{ name: 'Office', extensions: ['docx', 'doc', 'odt', 'rtf', 'xlsx', 'xls', 'ods', 'pptx', 'ppt', 'odp'] }]
    })
    if (canceled || filePaths.length === 0) return { ok: false, error: 'canceled' }
    const inPath = filePaths[0]
    const outDir = join(tmpdir(), `jk3da-office-${Date.now()}-${Math.floor(Math.random() * 1e6)}`)
    try {
      await mkdir(outDir, { recursive: true })
      // Eigenes, vorübergehendes Profil: so klappt die Umwandlung auch, während LibreOffice
      // gerade offen ist, und das Profil des Nutzers bleibt unberührt.
      const profile = pathToFileURL(join(outDir, 'profil')).href
      const res = await runBinary(
        'soffice',
        [`-env:UserInstallation=${profile}`, '--headless', '--norestore', '--convert-to', 'pdf', '--outdir', outDir, inPath],
        undefined,
        5 * 60_000
      )
      const outName = basename(inPath).replace(/\.[^.]+$/, '.pdf')
      const outPath = join(outDir, outName)
      if (!existsSync(outPath)) return { ok: false, error: res.stderr.trim() || 'LibreOffice hat keine PDF-Datei erzeugt.' }
      return { ok: true, bytes: new Uint8Array(await readFile(outPath)), name: outName }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    } finally {
      await rm(outDir, { recursive: true, force: true }).catch(() => undefined)
    }
  })
}

// Eine Instanz: Doppelklick auf eine weitere PDF landet im offenen Fenster.
const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', (_e, argv) => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
    const p = pdfArgFrom(argv)
    if (p) void openPathInWindow(mainWindow, p)
  })

  app.whenReady().then(() => {
    // Das Standardmenü des Browser-Kerns bringt Tastenkürzel mit, die in dieser App nichts
    // verloren haben: Strg+R lädt das Fenster neu (ungespeicherte Arbeit weg), Strg+M
    // minimiert, Strg+Plus/Minus vergrößert die ganze Oberfläche. Die App hat ihre eigene
    // Menüleiste. In der Entwicklung bleibt es (Entwicklerwerkzeuge, Neu laden).
    if (app.isPackaged) Menu.setApplicationMenu(null)

    // Die App braucht weder Kamera, Mikrofon, Standort noch Benachrichtigungen. Erlaubt ist
    // allein das Schreiben in die Zwischenablage (Kopieren-Knöpfe); alles andere wird abgelehnt.
    const allowed = new Set(['clipboard-sanitized-write'])
    session.defaultSession.setPermissionRequestHandler((_wc, permission, done) => done(allowed.has(permission)))
    session.defaultSession.setPermissionCheckHandler((_wc, permission) => allowed.has(permission))

    registerIpc()
    createWindow()
    // Claude-Steuerung (lokaler MCP-Server) — nur aktiv, wenn eingeschaltet.
    void initClaudeBridge(() => mainWindow)
    initClaudeChat(() => mainWindow)
    initChatHistory()

    // "Öffnen mit" / Doppelklick: Pfad aus den Startargumenten laden.
    const startupPdf = pdfArgFrom(process.argv)
    if (startupPdf && mainWindow) {
      const win = mainWindow
      win.webContents.once('did-finish-load', () => void openPathInWindow(win, startupPdf))
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })
}

app.on('will-quit', () => {
  shutdownClaudeChat()
  void shutdownClaudeBridge()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
