import { app } from 'electron'
import { join } from 'node:path'
import { existsSync, readdirSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { installedPath, type Probe } from '../../shared/helperPrograms'

/**
 * Verzeichnis der mitgelieferten Hilfsprogramme.
 * Dev: <projectRoot>/resources/bin/win · Paket: <resources>/bin/win
 */
function binDir(): string {
  if (app.isPackaged) return join(process.resourcesPath, 'bin', 'win')
  return join(app.getAppPath(), 'resources', 'bin', 'win')
}

const probe: Probe = {
  env: process.env,
  exists: existsSync,
  listDirs: (dir) => {
    try {
      return readdirSync(dir, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
    } catch {
      return []
    }
  }
}

/**
 * Vollständiger Pfad zum Hilfsprogramm oder null. Zuerst das mitgelieferte; für
 * LibreOffice und Ghostscript sonst eine normale Installation auf dem Rechner.
 */
export function resolveBinary(name: string): string | null {
  const exe = name.toLowerCase().endsWith('.exe') ? name : `${name}.exe`
  const p = join(binDir(), exe)
  if (existsSync(p)) return p
  return installedPath(name, probe)
}

export function toolAvailable(name: string): boolean {
  return resolveBinary(name) !== null
}

export interface RunResult {
  code: number
  stdout: string
  stderr: string
  /** true, wenn das Programm wegen Zeitüberschreitung beendet wurde. */
  timedOut?: boolean
}

/**
 * Führt ein Hilfsprogramm aus und sammelt stdout/stderr. `stdin` wird (falls gesetzt)
 * hineingeschrieben. Mit `timeoutMs` wird ein hängendes Programm samt seiner
 * Unterprozesse beendet, statt für immer im Hintergrund zu bleiben.
 */
export function runBinary(name: string, args: string[], stdin?: string, timeoutMs?: number): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const bin = resolveBinary(name)
    if (!bin) {
      reject(new Error(`Hilfsprogramm nicht gefunden: ${name}`))
      return
    }
    const child = spawn(bin, args, { windowsHide: true })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    const timer = timeoutMs
      ? setTimeout(() => {
          timedOut = true
          // /T: auch Unterprozesse (LibreOffice startet einen eigenen Arbeitsprozess).
          if (child.pid) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }).on('error', () => child.kill())
          else child.kill()
        }, timeoutMs)
      : null
    child.stdout.on('data', (d: Buffer) => (stdout += d.toString()))
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString()))
    child.on('error', (e) => {
      if (timer) clearTimeout(timer)
      reject(e)
    })
    // Fehler beim Schreiben (Prozess schon beendet) nicht als unbehandelte Ausnahme durchreichen.
    child.stdin.on('error', () => undefined)
    child.stdin.end(stdin ?? '')
    child.on('close', (code) => {
      if (timer) clearTimeout(timer)
      resolve({ code: code ?? -1, stdout, stderr: timedOut ? 'Zeitüberschreitung — das Programm hat nicht geantwortet.' : stderr, timedOut })
    })
  })
}
