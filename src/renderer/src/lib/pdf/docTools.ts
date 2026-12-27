import { applyToDocument } from './applyOp'
import { addWatermark, addPageNumbers, addHeaderFooter } from './decorate'

export const docTools = {
  watermark: (opts: { text: string; opacity: number; fontSize: number }): Promise<boolean> =>
    applyToDocument('Wasserzeichen', (b) => addWatermark(b, opts), { kind: 'keep' }),
  pageNumbers: (): Promise<boolean> => applyToDocument('Seitenzahlen', (b) => addPageNumbers(b), { kind: 'keep' }),
  headerFooter: (opts: { header: string; footer: string }): Promise<boolean> =>
    applyToDocument('Kopf-/Fußzeile', (b) => addHeaderFooter(b, opts), { kind: 'keep' })
}
