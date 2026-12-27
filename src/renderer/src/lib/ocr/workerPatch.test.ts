import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { patchWorkerSource } from './workerPatch'

// Das Hintergrund-Skript genau der Bibliotheksversion, die der App beiliegt.
const shipped = readFileSync(resolve(process.cwd(), 'node_modules/tesseract.js/dist/worker.min.js'), 'utf8')

describe('Berichtigung des Hintergrund-Skripts der Texterkennung', () => {
  it('passt auf die beigelegte Bibliothek und ändert genau eine Stelle', () => {
    const fixed = patchWorkerSource(shipped)
    expect(fixed.length).toBe(shipped.length)
    let differing = 0
    for (let i = 0; i < fixed.length; i++) if (fixed[i] !== shipped[i]) differing++
    // "data" → "code": vier Zeichen an einer Stelle.
    expect(differing).toBe(4)
    expect(fixed).toContain('return"string"==typeof t?t:t.code})).join("+")')
    expect(fixed).not.toContain('return"string"==typeof t?t:t.data})).join("+")')
  })

  it('bricht ab, wenn die Stelle fehlt (andere Bibliotheksversion)', () => {
    expect(() => patchWorkerSource('var a=1;')).toThrow(/Bibliotheksversion/)
  })

  it('bricht ab, wenn die Stelle mehrfach vorkommt', () => {
    const spot = 'return"string"==typeof t?t:t.data})).join("+")'
    expect(() => patchWorkerSource(`${spot};${spot}`)).toThrow(/Bibliotheksversion/)
  })
})
