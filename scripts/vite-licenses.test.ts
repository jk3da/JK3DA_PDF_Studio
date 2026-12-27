import { describe, expect, it } from 'vitest'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { collectNotices, licenseOf, packageDirOf, renderNotices, resolveDependency, sourceOf } from './vite-licenses'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..').replace(/\\/g, '/')

describe('Lizenzliste: Paketordner aus Moduladressen', () => {
  it('einfaches Paket, mit Laufwerk und Rückstrichen', () => {
    expect(packageDirOf('E:\\App\\node_modules\\react\\index.js')).toBe('E:/App/node_modules/react')
    expect(packageDirOf('e:/App/node_modules/react/index.js')).toBe('e:/App/node_modules/react')
  })
  it('Paket mit Bereichsnamen', () => {
    expect(packageDirOf('/app/node_modules/@pdf-lib/fontkit/dist/fontkit.es.js')).toBe('/app/node_modules/@pdf-lib/fontkit')
  })
  it('verschachtelt: das innerste Paket zählt', () => {
    expect(packageDirOf('/app/node_modules/a/node_modules/b/x.js')).toBe('/app/node_modules/a/node_modules/b')
  })
  it('Vorsätze eigener Lader und Anhängsel stören nicht', () => {
    expect(packageDirOf('\0base64:E:/App/node_modules/@tesseract.js-data/deu/4.0.0_best_int/deu.traineddata.gz')).toBe('E:/App/node_modules/@tesseract.js-data/deu')
    expect(packageDirOf('E:/App/node_modules/tesseract.js/dist/worker.min.js?raw')).toBe('E:/App/node_modules/tesseract.js')
    expect(packageDirOf('\0E:/App/node_modules/pako/index.js?commonjs-module')).toBe('E:/App/node_modules/pako')
  })
  it('eigener Code und künstliche Module gehören zu keinem Paket', () => {
    expect(packageDirOf('E:/App/src/renderer/src/main.tsx')).toBeNull()
    expect(packageDirOf('\0vite/modulepreload-polyfill.js')).toBeNull()
  })
})

describe('Lizenzliste: Angaben aus der Paketbeschreibung', () => {
  it('Lizenz in allen üblichen Schreibweisen', () => {
    expect(licenseOf({ license: 'MIT' })).toBe('MIT')
    expect(licenseOf({ license: { type: 'Apache-2.0' } })).toBe('Apache-2.0')
    expect(licenseOf({ licenses: [{ type: 'MIT' }, { type: 'BSD-2-Clause' }] })).toBe('MIT OR BSD-2-Clause')
    expect(licenseOf({})).toBe('nicht angegeben')
  })
  it('Quelle: Startseite, sonst bereinigte Repository-Adresse', () => {
    expect(sourceOf({ homepage: 'https://example.org', repository: 'x' })).toBe('https://example.org')
    expect(sourceOf({ repository: { url: 'git+https://github.com/a/b.git' } })).toBe('https://github.com/a/b')
    expect(sourceOf({})).toBe('')
  })
})

describe('Lizenzliste: Abhängigkeiten finden wie Node', () => {
  it('sucht nach oben durch die node_modules-Ordner', () => {
    const have = new Set(['/app/node_modules/b/package.json', '/app/node_modules/a/node_modules/c/package.json'])
    const exists = (p: string): boolean => have.has(p)
    expect(resolveDependency('/app/node_modules/a', 'c', exists)).toBe('/app/node_modules/a/node_modules/c')
    expect(resolveDependency('/app/node_modules/a', 'b', exists)).toBe('/app/node_modules/b')
    expect(resolveDependency('/app/node_modules/a', 'fehlt', exists)).toBeNull()
  })
})

describe('Lizenzliste: echte Pakete dieses Projekts', () => {
  const dirs = ['pdf-lib', 'react-dom', 'tesseract.js'].map((n) => `${root}/node_modules/${n}`)
  const notices = collectNotices(dirs)
  const names = notices.map((n) => n.name)

  it('nimmt die Abhängigkeiten der Pakete mit', () => {
    expect(names).toContain('pdf-lib')
    expect(names).toContain('pako') // steckt in pdf-lib
    expect(names).toContain('scheduler') // steckt in react-dom
  })
  it('jedes Paket hat eine Lizenzangabe, die meisten den Text im Wortlaut', () => {
    expect(notices.every((n) => n.license !== 'nicht angegeben' || n.texts.length > 0)).toBe(true)
    expect(notices.find((n) => n.name === 'pdf-lib')?.texts[0]?.text).toMatch(/MIT License/i)
  })
  it('nennt jedes Paket nur einmal und sortiert nach Namen', () => {
    const keys = notices.map((n) => `${n.name}@${n.version}`)
    expect(new Set(keys).size).toBe(keys.length)
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
  })
  it('der fertige Text hat Übersicht, Pakete im Wortlaut und die beigelegten Programme', () => {
    const text = renderNotices(notices, [{ title: 'qpdf (Test)', texts: [{ file: 'qpdf-LICENSE.txt', text: 'Apache License' }] }])
    expect(text).toContain('Übersicht')
    expect(text).toContain('LICENSES.chromium.html')
    expect(text).toMatch(/pdf-lib \d+\.\d+\.\d+ — MIT/)
    expect(text).toContain('qpdf (Test)')
    expect(text.endsWith('\n')).toBe(true)
    expect(text).not.toMatch(/\n{3,}/)
  })
})
