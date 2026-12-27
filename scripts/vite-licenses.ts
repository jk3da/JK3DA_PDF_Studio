// Lizenzliste der enthaltenen Software — entsteht bei jedem Bau von selbst.
//
// Maßgeblich ist, was tatsächlich im Programm landet: alle Pakete, aus denen der
// Bündler Dateien übernimmt, dazu deren eigene Abhängigkeiten (fertig gebaute Pakete
// enthalten sie, ohne dass der Bündler sie einzeln sieht). Lieber ein Hinweis zu viel
// als einer zu wenig. Ergebnis: THIRD-PARTY-LICENSES.txt neben der Oberfläche.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Plugin } from 'vite'

export interface PackageNotice {
  name: string
  version: string
  license: string
  source: string
  /** Lizenz- und Hinweistexte, wie sie dem Paket beiliegen. */
  texts: { file: string; text: string }[]
}

const MARK = '/node_modules/'

/** Paketordner zu einer Moduladresse des Bündlers (das innerste node_modules zählt). */
export function packageDirOf(id: string): string | null {
  // Vorsätze eigener Lader (»\0base64:«) und Anhängsel (»?raw«, »?url«) gehören nicht zum Pfad.
  const path = id.replace(/^\0+/, '').replace(/^[a-z0-9-]{2,}:(?=[A-Za-z]:[\\/]|\/)/, '').replace(/[?#].*$/, '').replace(/\\/g, '/')
  const at = path.lastIndexOf(MARK)
  if (at < 0) return null
  const rest = path.slice(at + MARK.length).split('/')
  const name = rest[0].startsWith('@') ? rest.slice(0, 2).join('/') : rest[0]
  if (!name || name.startsWith('.')) return null
  return path.slice(0, at) + MARK + name
}

/** Wo Node ein Paket von einem Ordner aus findet (nach oben durch die node_modules-Ordner). */
export function resolveDependency(fromDir: string, name: string, exists: (p: string) => boolean = existsSync): string | null {
  let dir = fromDir.replace(/\\/g, '/')
  for (;;) {
    const candidate = `${dir}/node_modules/${name}`
    if (exists(`${candidate}/package.json`)) return candidate
    const up = dirname(dir).replace(/\\/g, '/')
    if (up === dir) return null
    dir = up
  }
}

interface Manifest {
  name?: string
  version?: string
  license?: string | { type?: string }
  licenses?: { type?: string }[]
  homepage?: string
  repository?: string | { url?: string }
  dependencies?: Record<string, string>
}

function readManifest(dir: string): Manifest | null {
  try {
    return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as Manifest
  } catch {
    return null
  }
}

export function licenseOf(m: Manifest): string {
  if (typeof m.license === 'string' && m.license) return m.license
  if (m.license && typeof m.license === 'object' && m.license.type) return m.license.type
  const many = (m.licenses ?? []).map((l) => l.type).filter(Boolean)
  return many.length ? many.join(' OR ') : 'nicht angegeben'
}

export function sourceOf(m: Manifest): string {
  const repo = typeof m.repository === 'string' ? m.repository : m.repository?.url
  const cleaned = repo?.replace(/^git\+/, '').replace(/^git:\/\//, 'https://').replace(/\.git$/, '')
  return m.homepage || cleaned || ''
}

const NOTICE_FILE = /^(licen[sc]e|copying|notice|third[-_ ]?party)/i

function noticeTexts(dir: string): { file: string; text: string }[] {
  let names: string[] = []
  try {
    names = readdirSync(dir)
  } catch {
    return []
  }
  return names
    .filter((n) => NOTICE_FILE.test(n) && statSync(join(dir, n)).isFile())
    .sort((a, b) => Number(/^notice|^third/i.test(a)) - Number(/^notice|^third/i.test(b)) || a.localeCompare(b))
    .map((file) => ({ file, text: readFileSync(join(dir, file), 'utf8').replace(/\r\n/g, '\n').trim() }))
    .filter((t) => t.text.length > 0)
}

/** Alle Pakete ab den gegebenen Ordnern, samt ihrer (verschachtelten) Abhängigkeiten. */
export function collectNotices(startDirs: Iterable<string>): PackageNotice[] {
  const seen = new Map<string, PackageNotice>()
  const todo = [...startDirs]
  const visited = new Set<string>()
  while (todo.length) {
    const dir = todo.pop() as string
    if (visited.has(dir)) continue
    visited.add(dir)
    const m = readManifest(dir)
    if (!m?.name) continue
    const key = `${m.name}@${m.version ?? ''}`
    if (!seen.has(key)) {
      seen.set(key, { name: m.name, version: m.version ?? '', license: licenseOf(m), source: sourceOf(m), texts: noticeTexts(dir) })
    }
    for (const dep of Object.keys(m.dependencies ?? {})) {
      const found = resolveDependency(dir, dep)
      if (found) todo.push(found)
    }
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))
}

const RULE = '='.repeat(78)

export interface Attached {
  title: string
  texts: { file: string; text: string }[]
}

/** Der fertige Text: Einleitung, Übersicht, dann jedes Paket mit seinem Lizenztext. */
export function renderNotices(packages: PackageNotice[], attached: Attached[] = []): string {
  const out: string[] = []
  out.push('JK3DA PDF Studio — Lizenzen der enthaltenen Software')
  out.push(RULE, '')
  out.push('JK3DA PDF Studio selbst steht unter der MIT-Lizenz (LICENSE.txt im Programmordner).')
  out.push('Das Programm enthält die unten aufgeführte Software anderer Autoren. Ihnen gilt Dank;')
  out.push('ihre Lizenz- und Urheberhinweise stehen hier im Wortlaut.')
  out.push('')
  out.push('Außerdem liegen im Programmordner bei:')
  out.push('  • Electron — LICENSE.electron.txt')
  out.push('  • Chromium und seine Bestandteile — LICENSES.chromium.html')
  out.push('')
  out.push('Übersicht', '---------')
  for (const a of attached) out.push(`  ${a.title}`)
  for (const p of packages) out.push(`  ${p.name} ${p.version} — ${p.license}`)
  out.push('')
  for (const a of attached) {
    out.push(RULE, a.title, RULE, '')
    for (const t of a.texts) out.push(`--- ${t.file} ---`, '', t.text, '')
  }
  for (const p of packages) {
    out.push(RULE, `${p.name} ${p.version}`, RULE)
    out.push(`Lizenz: ${p.license}`)
    if (p.source) out.push(`Quelle: ${p.source}`)
    out.push('')
    if (p.texts.length === 0) out.push('(Dem Paket liegt kein eigener Lizenztext bei; es gilt die oben genannte Lizenz.)', '')
    for (const t of p.texts) out.push(`--- ${t.file} ---`, '', t.text, '')
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n'
}

/** Lizenztexte der mitgelieferten Hilfsprogramme (liegen neben den Programmen). */
export function attachedFrom(dir: string): Attached[] {
  let names: string[] = []
  try {
    names = readdirSync(dir)
  } catch {
    return []
  }
  const pick = (re: RegExp): { file: string; text: string }[] =>
    names
      .filter((n) => re.test(n))
      .sort()
      .map((file) => ({ file, text: readFileSync(join(dir, file), 'utf8').replace(/\r\n/g, '\n').trim() }))
  const out: Attached[] = []
  const tesseract = pick(/^tesseract-.*\.(txt|md)$/i)
  if (tesseract.length) out.push({ title: 'Tesseract (Texterkennung: Erkennungskern und Sprachdaten)', texts: tesseract })
  const qpdf = pick(/^qpdf-.*\.(txt|md)$/i)
  if (qpdf.length) out.push({ title: 'qpdf (Passwortschutz, mitgeliefertes Hilfsprogramm)', texts: qpdf })
  return out
}

export const NOTICES_FILE = 'THIRD-PARTY-LICENSES.txt'

/** Schreibt die Lizenzliste beim Bauen der Oberfläche in deren Ausgabeordner. */
export function thirdPartyLicenses(options: { attachedDir: string }): Plugin {
  return {
    name: 'jk3da-third-party-licenses',
    apply: 'build',
    generateBundle() {
      const dirs = new Set<string>()
      for (const id of this.getModuleIds()) {
        const dir = packageDirOf(id)
        if (dir) dirs.add(dir)
      }
      const packages = collectNotices(dirs)
      if (packages.length === 0) this.error('Lizenzliste: keine enthaltenen Pakete gefunden — das kann nicht stimmen.')
      const without = packages.filter((p) => p.license === 'nicht angegeben' && p.texts.length === 0)
      if (without.length) this.warn(`Lizenzliste: ohne Lizenzangabe: ${without.map((p) => p.name).join(', ')}`)
      this.emitFile({ type: 'asset', fileName: NOTICES_FILE, source: renderNotices(packages, attachedFrom(options.attachedDir)) })
    }
  }
}
