import { pdfjs } from './pdfjs'
import { usePdfStore } from '../state/store'
import { flattenAnnotations } from './flatten'
import { printDpi, printScale } from '../../../../shared/printHtml'

const toJpeg = (canvas: HTMLCanvasElement): Promise<Uint8Array> =>
  new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) reject(new Error('Seite konnte nicht als Bild erzeugt werden.'))
        else void blob.arrayBuffer().then((b) => resolve(new Uint8Array(b)), reject)
      },
      'image/jpeg',
      0.92
    )
  })

/**
 * Echtes Drucken: Seiten (inkl. Annotationen und Formularwerten) mit 200 dpi
 * rastern und über ein unsichtbares Fenster an den System-Druckdialog geben —
 * statt die dunkle App-UI mit window.print() zu drucken. Querformat-Seiten werden
 * gedreht, damit sie das Blatt füllen (wie "automatisch drehen" in anderen Programmen).
 */
export async function printDocument(): Promise<void> {
  const store = usePdfStore.getState()
  const { bytes, annotations } = store
  if (!bytes) return
  store.setStatus('Bereite Druck vor …')
  let job: string | null = null
  try {
    const flat = await flattenAnnotations(bytes, annotations)
    const doc = await pdfjs.getDocument({ data: flat.slice(0), isEvalSupported: false }).promise
    try {
      job = await window.jk3da.printBegin()
      const dpi = printDpi(doc.numPages)
      for (let i = 1; i <= doc.numPages; i++) {
        const page = await doc.getPage(i)
        const vp1 = page.getViewport({ scale: 1 })
        const vp = page.getViewport({ scale: printScale(vp1.width, vp1.height, dpi) })
        const canvas = document.createElement('canvas')
        canvas.width = Math.ceil(vp.width)
        canvas.height = Math.ceil(vp.height)
        const ctx = canvas.getContext('2d')
        // Nie eine Seite stillschweigend auslassen — sie würde im Ausdruck fehlen.
        if (!ctx) throw new Error(`Seite ${i} konnte nicht gerendert werden.`)
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        // ENABLE: Formularfelder samt Werten mitzeichnen (Default ENABLE_FORMS lässt sie weg).
        await page.render({ canvasContext: ctx, viewport: vp, annotationMode: pdfjs.AnnotationMode.ENABLE }).promise

        let sheet = canvas
        if (canvas.width > canvas.height) {
          // Querformat: um 90° drehen, damit jedes Blatt hochkant ankommt.
          sheet = document.createElement('canvas')
          sheet.width = canvas.height
          sheet.height = canvas.width
          const r = sheet.getContext('2d')
          if (!r) throw new Error(`Seite ${i} konnte nicht gedreht werden.`)
          r.translate(sheet.width, 0)
          r.rotate(Math.PI / 2)
          r.drawImage(canvas, 0, 0)
        }
        const sent = await window.jk3da.printPage(job, await toJpeg(sheet))
        if (!sent) throw new Error('Der Druckauftrag wurde unterbrochen.')
        // Speicher der Zeichenflächen sofort freigeben.
        canvas.width = canvas.height = 0
        sheet.width = sheet.height = 0
        page.cleanup()
        store.setStatus(`Bereite Druck vor … Seite ${i}/${doc.numPages}`)
      }
    } finally {
      await doc.destroy()
    }
    const id = job
    job = null
    const ok = await window.jk3da.printRun(id, true)
    store.setStatus(ok ? 'Druckauftrag gesendet' : 'Drucken abgebrochen')
  } catch (e) {
    if (job) void window.jk3da.printRun(job, false)
    store.setStatus(`Fehler beim Drucken: ${e instanceof Error ? e.message : String(e)}`)
  }
}
