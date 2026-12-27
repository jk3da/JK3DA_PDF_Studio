import { changeDocument, marksOnly } from './applyOp'
import { flattenAnnotations } from './flatten'
import { explainMissingHelper } from '../app/helperHint'
import { usePdfStore } from '../state/store'

export type CompressQuality = 'screen' | 'ebook' | 'printer' | 'prepress'

/** Verkleinert das Dokument (über ein installiertes Ghostscript). */
export async function compressDocument(quality: CompressQuality): Promise<boolean> {
  // Erst prüfen, dann arbeiten: fehlt das Programm, soll nichts am Dokument angefasst werden.
  if (!(await window.jk3da.toolAvailable('gswin64c'))) {
    usePdfStore.getState().setStatus(await explainMissingHelper('gswin64c'))
    return false
  }
  return changeDocument('Komprimieren', async ({ bytes, annotations }) => {
    const flat = await flattenAnnotations(bytes, annotations)
    const res = await window.jk3da.compressPdf(flat, quality)
    if (!res.ok) return res.error === 'gswin64c-missing' ? 'Ghostscript ist nicht installiert.' : `Komprimieren fehlgeschlagen: ${res.error}`
    const mb = (n: number): string => (n / 1e6).toFixed(1)
    return { bytes: res.bytes, annotations: marksOnly(annotations), status: `Komprimiert: ${mb(flat.length)} → ${mb(res.bytes.length)} MB` }
  })
}
