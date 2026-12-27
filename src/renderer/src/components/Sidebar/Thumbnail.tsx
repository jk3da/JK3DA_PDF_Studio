import { useEffect, useRef } from 'react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { pdfjs } from '../../lib/pdf/pdfjs'

interface Props {
  pdf: PDFDocumentProxy
  pageNumber: number
  width: number
  /** Höhe, solange das Bild noch nicht steht. */
  height: number
  /** Meldet die echte Höhe der Miniatur, sobald die Seite gelesen ist. */
  onHeight: (h: number) => void
}

interface CancelableRender {
  cancel: () => void
  promise: Promise<void>
}

/** Zeichnet eine Seite als Miniatur. Wird nur für Seiten in Sichtweite eingehängt. */
export default function Thumbnail({ pdf, pageNumber, width, height, onHeight }: Props): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    let cancelled = false
    let task: CancelableRender | null = null
    void (async () => {
      const page = await pdf.getPage(pageNumber).catch(() => null)
      if (cancelled || !page) return
      const base = page.getViewport({ scale: 1 })
      const vp = page.getViewport({ scale: width / base.width })
      onHeight(vp.height)

      // Abseits zeichnen und erst das fertige Bild zeigen (kein Flackern beim Neuladen).
      const dpr = window.devicePixelRatio || 1
      const off = document.createElement('canvas')
      off.width = Math.max(1, Math.floor(vp.width * dpr))
      off.height = Math.max(1, Math.floor(vp.height * dpr))
      const offCtx = off.getContext('2d')
      if (!offCtx) return
      task = page.render({
        canvasContext: offCtx,
        viewport: vp,
        annotationMode: pdfjs.AnnotationMode.ENABLE,
        transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined
      }) as unknown as CancelableRender
      try {
        await task.promise
      } catch {
        off.width = 0
        return
      }
      const canvas = canvasRef.current
      const ctx = cancelled ? null : canvas?.getContext('2d')
      if (canvas && ctx) {
        canvas.width = off.width
        canvas.height = off.height
        ctx.drawImage(off, 0, 0)
      }
      off.width = 0
      off.height = 0
    })()
    return () => {
      cancelled = true
      task?.cancel()
    }
  }, [pdf, pageNumber, width, onHeight])

  // Beim Aushängen den Bildspeicher sofort freigeben.
  useEffect(() => {
    const canvas = canvasRef.current
    return () => {
      if (canvas) {
        canvas.width = 0
        canvas.height = 0
      }
    }
  }, [])

  return <canvas ref={canvasRef} className="block bg-white" style={{ width, height }} />
}
