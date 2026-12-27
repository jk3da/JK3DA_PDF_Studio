// Kostenlose Zusatzprogramme, die der App nicht beiliegen (zu groß oder andere Lizenz),
// die sie aber benutzt, wenn sie auf dem Rechner installiert sind. Gesucht wird nur an den
// üblichen Installationsorten unter »Programme« — dort kann nur ein Administrator schreiben.

export interface Probe {
  env: Record<string, string | undefined>
  /** Namen der Unterordner (leer, wenn es den Ordner nicht gibt). */
  listDirs: (dir: string) => string[]
  exists: (file: string) => boolean
}

/** Wofür ein Zusatzprogramm gebraucht wird und wo es herkommt (für Hinweise an den Nutzer). */
export const HELPER_INFO = {
  soffice: { name: 'LibreOffice', purpose: 'den Office-Import', url: 'https://www.libreoffice.org/download/download-libreoffice/' },
  gswin64c: { name: 'Ghostscript', purpose: 'das Komprimieren', url: 'https://ghostscript.com/releases/gsdnld.html' }
} as const

export type HelperProgram = keyof typeof HELPER_INFO

const join = (...parts: string[]): string => parts.map((p, i) => (i === 0 ? p.replace(/[\\/]+$/, '') : p.replace(/^[\\/]+|[\\/]+$/g, ''))).join('\\')

function programRoots(env: Probe['env']): string[] {
  const roots = [env['ProgramFiles'], env['ProgramW6432'], env['ProgramFiles(x86)']].filter((r): r is string => !!r)
  return [...new Set(roots.length ? roots : ['C:\\Program Files', 'C:\\Program Files (x86)'])]
}

/** »gs10.04.0« → [10, 4, 0] — zum Sortieren, neueste zuerst. */
export function versionParts(name: string): number[] {
  return (name.match(/\d+/g) ?? []).map(Number)
}

export function newestFirst(a: string, b: string): number {
  const x = versionParts(a)
  const y = versionParts(b)
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (y[i] ?? 0) - (x[i] ?? 0)
    if (d !== 0) return d
  }
  return 0
}

/** Pfad eines installierten Zusatzprogramms oder null. */
export function installedPath(name: string, probe: Probe): string | null {
  const key = name.toLowerCase().replace(/\.exe$/, '')
  const roots = programRoots(probe.env)
  if (key === 'soffice') {
    for (const root of roots) {
      const p = join(root, 'LibreOffice', 'program', 'soffice.exe')
      if (probe.exists(p)) return p
    }
    return null
  }
  if (key === 'gswin64c') {
    for (const exe of ['gswin64c.exe', 'gswin32c.exe']) {
      for (const root of roots) {
        const base = join(root, 'gs')
        for (const version of probe.listDirs(base).filter((d) => /^gs\d/i.test(d)).sort(newestFirst)) {
          const p = join(base, version, 'bin', exe)
          if (probe.exists(p)) return p
        }
      }
    }
    return null
  }
  return null
}
