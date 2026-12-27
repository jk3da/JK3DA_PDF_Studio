import { describe, it, expect } from 'vitest'
import { buildPrintHtml, printDpi, printScale, PRINT_MAX_PIXELS } from '../../../../shared/printHtml'

describe('Drucken', () => {
  it('ein Blatt je Seite, in der richtigen Reihenfolge', () => {
    const html = buildPrintHtml([{ file: 'seite-1.jpg' }, { file: 'seite-2.jpg' }, { file: 'seite-3.jpg' }])
    expect(html.match(/<div class="s">/g)).toHaveLength(3)
    expect(html.indexOf('seite-1.jpg')).toBeLessThan(html.indexOf('seite-2.jpg'))
    expect(html.indexOf('seite-2.jpg')).toBeLessThan(html.indexOf('seite-3.jpg'))
  })

  it('Dateinamen können das HTML nicht aufbrechen', () => {
    const html = buildPrintHtml([{ file: 'a"><script>x</script>.jpg' }])
    expect(html).not.toContain('<script>')
  })

  it('normale Seiten werden mit 200 dpi gerastert (vorher 108)', () => {
    expect(printScale(595, 842, printDpi(10)) * 72).toBeCloseTo(200, 5)
  })

  it('sehr lange Dokumente etwas gröber, Riesenformate bleiben unter der Pixelgrenze', () => {
    expect(printDpi(400)).toBe(150)
    const s = printScale(2384, 3370, 200) // A0
    expect(2384 * s * 3370 * s).toBeLessThanOrEqual(PRINT_MAX_PIXELS + 1)
    expect(s * 72).toBeGreaterThan(90)
  })
})
