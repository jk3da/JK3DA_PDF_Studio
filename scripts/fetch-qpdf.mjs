// Holt qpdf (für Verschlüsselung/Passwortschutz) nach resources/bin/win/:
//   node scripts/fetch-qpdf.mjs        (npm run fetch-qpdf)
//
// Offizielles Release von github.com/qpdf/qpdf (msvc64), SHA-256 gegen die
// veröffentlichte Prüfsummendatei geprüft. Kopiert qpdf.exe + benötigte DLLs
// + Lizenztexte. Die Binaries sind gitignored; electron-builder packt sie über
// extraResources ins Installer-Paket.

import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync, copyFileSync, readdirSync, rmSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'

const VERSION = '12.4.4'
const BASE = `https://github.com/qpdf/qpdf/releases/download/v${VERSION}`
const ZIP = `qpdf-${VERSION}-msvc64.zip`
const RAW = `https://raw.githubusercontent.com/qpdf/qpdf/v${VERSION}`

const root = resolve(import.meta.dirname, '..')
const dest = join(root, 'resources', 'bin', 'win')

async function get(url) {
  const res = await fetch(url, { redirect: 'follow' })
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`)
  return Buffer.from(await res.arrayBuffer())
}

const work = join(tmpdir(), `jk3da-qpdf-${Date.now()}`)
mkdirSync(work, { recursive: true })
try {
  console.log(`Lade qpdf ${VERSION} …`)
  const [zip, sums] = await Promise.all([get(`${BASE}/${ZIP}`), get(`${BASE}/qpdf-${VERSION}.sha256`)])
  const want = sums.toString('utf8').split('\n').find((l) => l.includes(ZIP))?.split(/\s+/)[0]?.toLowerCase()
  const got = createHash('sha256').update(zip).digest('hex')
  if (!want || want !== got) throw new Error(`Prüfsumme falsch (erwartet ${want}, bekommen ${got})`)
  console.log('Prüfsumme OK')

  const zipPath = join(work, ZIP)
  writeFileSync(zipPath, zip)
  execFileSync('powershell.exe', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${zipPath}' -DestinationPath '${work}' -Force`])
  const bin = join(work, `qpdf-${VERSION}-msvc64`, 'bin')

  mkdirSync(dest, { recursive: true })
  // qpdf.exe + alle DLLs (qpdf30.dll + MSVC-Laufzeit), keine Zusatz-Tools.
  const files = readdirSync(bin).filter((f) => f === 'qpdf.exe' || f.toLowerCase().endsWith('.dll'))
  for (const f of files) copyFileSync(join(bin, f), join(dest, f))

  const [license, notice, artistic] = await Promise.all([
    get(`${RAW}/LICENSE.txt`),
    get(`${RAW}/NOTICE.md`),
    get(`${RAW}/Artistic-2.0`)
  ])
  writeFileSync(join(dest, 'qpdf-LICENSE.txt'), license)
  writeFileSync(join(dest, 'qpdf-NOTICE.md'), notice)
  writeFileSync(join(dest, 'qpdf-Artistic-2.0.txt'), artistic)
  writeFileSync(join(dest, 'qpdf-VERSION.txt'), `qpdf ${VERSION} (msvc64) — https://github.com/qpdf/qpdf/releases/tag/v${VERSION}\nSHA-256 ${ZIP}: ${got}\n`)

  const ver = execFileSync(join(dest, 'qpdf.exe'), ['--version']).toString().split('\n')[0]
  console.log(`${files.length} Dateien nach resources/bin/win kopiert · ${ver}`)
} finally {
  if (existsSync(work)) rmSync(work, { recursive: true, force: true })
}
