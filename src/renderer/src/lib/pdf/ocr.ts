import type { PDFPageProxy } from 'pdfjs-dist'
import { pdfjs as pdfjsLib } from './pdfjs'
import { usePdfStore } from '../state/store'
import { changeDocument } from './applyOp'
import { OCR_DPI, openOcr, type OcrLang } from '../ocr/engine'
import { addTextLayer, countWords, dropCovered, type Box, type OcrLine } from '../ocr/textLayer'

const LABEL = 'Texterkennung'
/** Obergrenze je Seitenbild (sehr große Seiten werden etwas gröber gerastert). */
const MAX_PIXELS = 16_000_000

/** Wo die Seite schon echten Text hat (Bildpunkte im Raster der Erkennung). */
async function existingText(page: PDFPageProxy, transform: number[], scale: number): Promise<Box[]> {
  const out: Box[] = []
  const tc = await page.getTextContent()
  for (const it of tc.items as { str?: string; transform?: number[]; width?: number }[]) {
    if (!it.str || !it.str.trim() || !it.transform) continue
    const t = pdfjsLib.Util.transform(transform, it.transform) as number[]
    const height = Math.hypot(t[2], t[3])
    const width = (it.width ?? 0) * scale
    if (!(height > 0) || !(width > 0)) continue
    // Richtung der Grundlinie und "nach oben" (Bildschirm: y nach unten).
    const len = Math.hypot(t[0], t[1]) || 1
    const ux = t[0] / len
    const uy = t[1] / len
    const corners = [
      [t[4] - uy * 0.25 * height, t[5] + ux * 0.25 * height],
      [t[4] + ux * width - uy * 0.25 * height, t[5] + uy * width + ux * 0.25 * height],
      [t[4] + uy * height, t[5] - ux * height],
      [t[4] + ux * width + uy * height, t[5] + uy * width - ux * height]
    ]
    out.push({
      x0: Math.min(...corners.map((c) => c[0])),
      y0: Math.min(...corners.map((c) => c[1])),
      x1: Math.max(...corners.map((c) => c[0])),
      y1: Math.max(...corners.map((c) => c[1]))
    })
  }
  return out
}

/** Enthält die Seite Bilder? (Nur dann kann dort Text stecken, den es noch nicht als Text gibt.) */
async function hasImages(page: PDFPageProxy): Promise<boolean> {
  const O = pdfjsLib.OPS
  const image = new Set<number>([O.paintImageXObject, O.paintInlineImageXObject, O.paintImageMaskXObject, O.paintImageXObjectRepeat, O.paintImageMaskXObjectRepeat, O.paintImageMaskXObjectGroup])
  const ops = await page.getOperatorList()
  return ops.fnArray.some((fn) => image.has(fn))
}

/**
 * Macht das Dokument durchsuchbar: Jede Seite wird als Bild gelesen, der erkannte
 * Text unsichtbar darübergelegt. Die Seiten selbst bleiben, wie sie sind — Bilder,
 * Formular, Lesezeichen, Links und Anmerkungen bleiben erhalten.
 */
export function runOcr(lang: OcrLang): Promise<boolean> {
  return changeDocument(LABEL, async ({ bytes }) => {
    const store = usePdfStore.getState
    let cancelled = false
    const doc = await pdfjsLib.getDocument({ data: bytes.slice(0), isEvalSupported: false }).promise
    const total = doc.numPages
    let done = 0
    const report = (): void => store().setTask({ label: LABEL, done, total, cancel: () => (cancelled = true) })
    report()
    store().setStatus(`${LABEL} wird vorbereitet …`)

    let engine: Awaited<ReturnType<typeof openOcr>> | null = null
    try {
      // Mehrere Seiten gleichzeitig, wenn der Rechner es hergibt (jede Erkennung braucht einen Kern und Speicher).
      const cores = navigator.hardwareConcurrency || 2
      engine = await openOcr(lang, total >= 4 && cores >= 8 ? 3 : total >= 2 && cores >= 4 ? 2 : 1)
      const found = new Map<number, OcrLine[]>()
      let skipped = 0

      const one = async (n: number): Promise<void> => {
        const page = await doc.getPage(n)
        const base = page.getViewport({ scale: 1 })
        const scale = Math.min(OCR_DPI / 72, Math.sqrt(MAX_PIXELS / Math.max(1, base.width * base.height)))
        const vp = page.getViewport({ scale })
        const existing = await existingText(page, vp.transform, scale)
        // Reine Textseite ohne Bilder: dort gibt es nichts zu erkennen.
        if (existing.length > 0 && !(await hasImages(page))) {
          skipped++
          return
        }
        const canvas = document.createElement('canvas')
        canvas.width = Math.ceil(vp.width)
        canvas.height = Math.ceil(vp.height)
        const ctx = canvas.getContext('2d')
        // Nie eine Seite stillschweigend auslassen.
        if (!ctx) throw new Error(`Seite ${n} konnte nicht gerendert werden.`)
        try {
          ctx.fillStyle = '#ffffff'
          ctx.fillRect(0, 0, canvas.width, canvas.height)
          // Ohne Formularwerte: sie sind schon echter Text des Formulars und sollen nicht verdoppelt werden.
          await page.render({ canvasContext: ctx, viewport: vp, annotationMode: pdfjsLib.AnnotationMode.DISABLE }).promise
          if (cancelled || !engine) return
          const lines = dropCovered(
            await engine.recognize(canvas, scale),
            existing.map((b) => ({ x0: b.x0 / scale, y0: b.y0 / scale, x1: b.x1 / scale, y1: b.y1 / scale }))
          )
          if (lines.length > 0) found.set(n - 1, lines)
        } finally {
          canvas.width = 0
          canvas.height = 0
          page.cleanup()
        }
      }

      // Seiten der Reihe nach verteilen; so viele gleichzeitig, wie die Erkennung Threads hat.
      let next = 1
      const lane = async (): Promise<void> => {
        while (!cancelled && next <= total) {
          const n = next++
          try {
            await one(n)
          } catch (e) {
            // Die anderen Seiten nicht weiterlaufen lassen, wenn eine scheitert.
            cancelled = true
            throw e
          }
          done++
          report()
          store().setStatus(`${LABEL}: Seite ${done} von ${total} …`)
        }
      }
      await Promise.all(Array.from({ length: engine.size }, lane))

      if (cancelled) {
        store().setStatus(`${LABEL} abgebrochen — nichts geändert.`)
        return null
      }
      const words = [...found.values()].reduce((n, l) => n + countWords(l), 0)
      if (words === 0) {
        return skipped === total
          ? `${LABEL}: Das Dokument enthält schon überall Text — nichts zu tun.`
          : `${LABEL}: Kein weiterer Text gefunden — nichts geändert.`
      }
      store().setStatus(`${LABEL}: Text wird eingefügt …`)
      const res = await addTextLayer(bytes, found)
      if (res.words === 0) return `${LABEL}: Der erkannte Text ließ sich nicht einfügen — nichts geändert.`
      return {
        bytes: res.bytes,
        status: `${LABEL} fertig · ${res.words} Wörter auf ${found.size} Seite${found.size === 1 ? '' : 'n'} · Dokument ist durchsuchbar`
      }
    } finally {
      store().setTask(null)
      await engine?.close()
      await doc.destroy()
    }
  })
}
