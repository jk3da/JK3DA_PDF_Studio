import { changeDocument, marksOnly } from './applyOp'
import { flattenAnnotations } from './flatten'

const MISSING = 'Ghostscript (gswin64c.exe) fehlt in resources/bin/win/.'

export type CompressQuality = 'screen' | 'ebook' | 'printer' | 'prepress'

export function compressDocument(quality: CompressQuality): Promise<boolean> {
  return changeDocument('Komprimieren', async ({ bytes, annotations }) => {
    const flat = await flattenAnnotations(bytes, annotations)
    const res = await window.jk3da.compressPdf(flat, quality)
    if (!res.ok) return res.error === 'gswin64c-missing' ? MISSING : `Fehler: ${res.error}`
    const mb = (n: number): string => (n / 1e6).toFixed(1)
    return { bytes: res.bytes, annotations: marksOnly(annotations), status: `Komprimiert: ${mb(flat.length)} → ${mb(res.bytes.length)} MB` }
  })
}
