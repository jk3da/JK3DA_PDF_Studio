// Release-Helfer (nach `npm run package:win`):
//   node scripts/release.mjs [--site <pfad-zum-website-repo>]
//
// 1. Packt dist/JK3DA-PDF-Studio-<major.minor>.zip (Installation/ + Portable/ + LIESMICH.txt)
// 2. Berechnet SHA-256 für Setup, Portable und ZIP
// 3. Schreibt release/RELEASE-SHA256.txt (für die Release-Beschreibung)
// 4. Mit --site: zieht Download-Links, Version und Prüfsummen in der Website nach
//    (app/apps/pdf-studio/page.tsx, lib/software.ts, Seed-Route der /apps-Karte)
//    und ersetzt das Bildschirmfoto der Seite durch docs/screenshot.png, wenn es sich geändert hat.
//
// Die Website-Ersetzungen sind reine Regex-Updates — Texte/Features bleiben unberührt.

import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync, copyFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'

const root = resolve(import.meta.dirname, '..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const version = pkg.version
const short = version.split('.').slice(0, 2).join('.')
const product = 'JK3DA PDF Studio'

const setup = join(root, 'release', `${product}-${version}-Setup.exe`)
const portable = join(root, 'release', `${product}-${version}-Portable.exe`)
for (const f of [setup, portable]) {
  if (!existsSync(f)) {
    console.error(`Fehlt: ${f}\n→ zuerst \`npm run package:win\` ausführen.`)
    process.exit(1)
  }
}

// ---- 1. ZIP
const stageName = `JK3DA-PDF-Studio-${short}`
const stage = join(root, 'dist', stageName)
const zip = join(root, 'dist', `${stageName}.zip`)
rmSync(stage, { recursive: true, force: true })
rmSync(zip, { force: true })
mkdirSync(join(stage, 'Installation'), { recursive: true })
mkdirSync(join(stage, 'Portable'), { recursive: true })
copyFileSync(setup, join(stage, 'Installation', `${product}-${version}-Setup.exe`))
copyFileSync(portable, join(stage, 'Portable', `${product}-${version}-Portable.exe`))
copyFileSync(join(root, 'build', 'LIESMICH.txt'), join(stage, 'LIESMICH.txt'))
execFileSync('powershell.exe', [
  '-NoProfile',
  '-Command',
  `Compress-Archive -Path '${stage.replace(/'/g, "''")}' -DestinationPath '${zip.replace(/'/g, "''")}' -Force`
], { stdio: 'inherit' })

// ---- 2. Prüfsummen
const sha = (f) => createHash('sha256').update(readFileSync(f)).digest('hex').toUpperCase()
const sums = { setup: sha(setup), portable: sha(portable), zip: sha(zip) }
const shaText = `${sums.setup}  Setup.exe\n${sums.portable}  Portable.exe\n${sums.zip}  ZIP\n`
writeFileSync(join(root, 'release', 'RELEASE-SHA256.txt'), shaText)
console.log(`\nVersion ${version}\n${shaText}`)
console.log(`ZIP: ${zip}`)

// ---- 3. Website
const siteIdx = process.argv.indexOf('--site')
if (siteIdx > 0) {
  const site = resolve(process.argv[siteIdx + 1] ?? '')
  const tag = `v${version}`
  const edits = [
    [/releases\/download\/v\d+\.\d+\.\d+\/JK3DA\.PDF\.Studio-\d+\.\d+\.\d+-/g, `releases/download/${tag}/JK3DA.PDF.Studio-${version}-`],
    [/releases\/download\/v\d+\.\d+\.\d+\/JK3DA-PDF-Studio-\d+\.\d+\.zip/g, `releases/download/${tag}/JK3DA-PDF-Studio-${short}.zip`],
    [/\/\/ GitHub-Release-Assets \(Direkt-Download — v\d+\.\d+\.\d+\)/g, `// GitHub-Release-Assets (Direkt-Download — ${tag})`],
    [/const SHA_SETUP = "[0-9A-F]{64}"/g, `const SHA_SETUP = "${sums.setup}"`],
    [/const SHA_PORTABLE = "[0-9A-F]{64}"/g, `const SHA_PORTABLE = "${sums.portable}"`],
    [/const SHA_ZIP = "[0-9A-F]{64}"/g, `const SHA_ZIP = "${sums.zip}"`],
    [/Version \d+\.\d+\.\d+ · /g, `Version ${version} · `]
  ]
  const files = ['app/apps/pdf-studio/page.tsx', 'lib/software.ts', 'app/api/admin/seed-pdf-studio/route.ts']
  for (const rel of files) {
    const p = join(site, rel)
    if (!existsSync(p)) {
      console.warn(`Website: ${rel} nicht gefunden — übersprungen`)
      continue
    }
    const before = readFileSync(p, 'utf8')
    let after = before
    for (const [re, to] of edits) after = after.replace(re, to)
    if (after !== before) {
      writeFileSync(p, after)
      console.log(`Website: ${rel} aktualisiert`)
    } else console.log(`Website: ${rel} unverändert`)
  }

  // Bildschirmfoto: Landing-Page und /apps-Karte zeigen dieselbe Datei.
  const shotFrom = join(root, 'docs', 'screenshot.png')
  const shotRel = 'public/apps/pdf-studio/screenshot.png'
  const shotTo = join(site, shotRel)
  if (!existsSync(shotFrom) || !existsSync(shotTo)) {
    console.warn(`Website: ${shotRel} oder docs/screenshot.png nicht gefunden — übersprungen`)
  } else if (sha(shotFrom) !== sha(shotTo)) {
    copyFileSync(shotFrom, shotTo)
    console.log(`Website: ${shotRel} aktualisiert`)
  } else console.log(`Website: ${shotRel} unverändert`)
}
