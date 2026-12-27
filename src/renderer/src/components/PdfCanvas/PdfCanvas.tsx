import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react'
import { pdfjs as pdfjsLib } from '../../lib/pdf/pdfjs'
import PdfPage from './PdfPage'
import { usePdfStore } from '../../lib/state/store'
import { SCROLL_ID, showPage } from '../../lib/view/navigate'
import { useNearWatch } from '../../lib/view/nearWatch'

/** Solange die erste Seite noch nicht gelesen ist: A4 annehmen. */
const A4 = { w: 595, h: 842 }

export default function PdfCanvas(): JSX.Element {
  const bytes = usePdfStore((s) => s.bytes)
  const zoom = usePdfStore((s) => s.zoom)
  const doc = usePdfStore((s) => s.doc)
  const setDoc = usePdfStore((s) => s.setDoc)
  const setNumPages = usePdfStore((s) => s.setNumPages)
  const setStatus = usePdfStore((s) => s.setStatus)
  const setCurrentPage = usePdfStore((s) => s.setCurrentPage)
  const setPageSize = usePdfStore((s) => s.setPageSize)
  const pageSize = usePdfStore((s) => s.pageSize)
  const fitRequest = usePdfStore((s) => s.fitRequest)
  const requestFit = usePdfStore((s) => s.requestFit)
  const setZoom = usePdfStore((s) => s.setZoom)
  const layoutMode = usePdfStore((s) => s.layoutMode)
  const currentPage = usePdfStore((s) => s.currentPage)
  const tool = usePdfStore((s) => s.tool)

  const docRef = useRef<typeof doc>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const pan = useRef<{ x: number; y: number; sl: number; st: number; link: HTMLElement | null; button: number } | null>(null)
  /** Tab, dessen Dokument zuletzt angezeigt wurde (gleicher Tab = Ansicht behalten). */
  const shownTab = useRef<string | null>(null)

  // Ein gemeinsamer Beobachter sagt jeder Seite, ob sie nahe am sichtbaren Bereich liegt.
  // Eine Bildschirmhöhe Vorlauf nach oben und unten: beim Scrollen ist die Seite schon da.
  const watch = useNearWatch(containerRef, '100% 50%')

  useEffect(() => {
    if (!bytes) {
      setDoc(null)
      shownTab.current = null
      return
    }
    let cancelled = false
    // Nur beim Öffnen und beim Tab-Wechsel melden. Wird dasselbe Dokument nach einer
    // Änderung neu geladen, bleibt die Meldung des Vorgangs stehen ("… fertig", "Rückgängig").
    const announce = shownTab.current !== usePdfStore.getState().activeTabId
    if (announce) setStatus('Lade Dokument …')
    const task = pdfjsLib.getDocument({ data: bytes.slice(0), isEvalSupported: false })
    task.promise
      .then((loaded) => {
        if (cancelled) {
          void loaded.destroy()
          return
        }
        // Das bisherige Dokument bleibt sichtbar, bis das neue steht — und wird erst
        // freigegeben, wenn die Seiten umgestellt sind (kein leerer Zwischenzustand).
        const old = docRef.current
        docRef.current = loaded
        setDoc(loaded)
        if (old) window.setTimeout(() => void old.destroy(), 400)
        setNumPages(loaded.numPages)
        // Nach dem Löschen von Seiten kann die gemerkte Seite hinter dem Ende liegen.
        if (usePdfStore.getState().currentPage > loaded.numPages) setCurrentPage(loaded.numPages)
        if (announce) setStatus(`Bereit · ${loaded.numPages} Seite(n)`)
        void loaded.getPage(1).then((p) => {
          const v = p.getViewport({ scale: 1 })
          setPageSize({ w: v.width, h: v.height })
        })
      })
      .catch((e: unknown) => {
        if (!cancelled) setStatus(`Fehler: ${e instanceof Error ? e.message : String(e)}`)
      })
    return () => {
      cancelled = true
      void task.destroy()
    }
  }, [bytes, setDoc, setNumPages, setStatus, setCurrentPage, setPageSize])

  useEffect(() => {
    return () => {
      docRef.current?.destroy()
      docRef.current = null
    }
  }, [])

  // Tab-Wechsel: zur zuletzt angesehenen Seite zurück, sobald das Dokument steht.
  // Wird dasselbe Dokument nach einer Änderung neu geladen, bleibt die Ansicht, wo sie ist.
  useEffect(() => {
    if (!doc) return
    const st = usePdfStore.getState()
    const sameTab = shownTab.current === st.activeTabId
    shownTab.current = st.activeTabId
    const target = st.scrollToPage
    if (target) st.setScrollToPage(null)
    if (sameTab) return
    if (!target) {
      containerRef.current?.scrollTo({ top: 0 })
      return
    }
    const page = Math.min(target, doc.numPages)
    requestAnimationFrame(() => showPage(page))
  }, [doc])

  // Strg+Mausrad zoomt; im Einzelseiten-Modus blättert das Rad an den Seitenrändern.
  const flipAtRef = useRef(0)
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const onWheel = (e: WheelEvent): void => {
      const s = usePdfStore.getState()
      if (e.ctrlKey) {
        e.preventDefault()
        s.setZoom(s.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1))
        return
      }
      if (s.layoutMode !== 'single') return
      const now = Date.now()
      if (now - flipAtRef.current < 350) return
      const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 2
      const atTop = el.scrollTop <= 2
      if (e.deltaY > 0 && atBottom && s.currentPage < s.numPages) {
        flipAtRef.current = now
        s.setCurrentPage(s.currentPage + 1)
        el.scrollTop = 0
      } else if (e.deltaY < 0 && atTop && s.currentPage > 1) {
        flipAtRef.current = now
        s.setCurrentPage(s.currentPage - 1)
        el.scrollTop = el.scrollHeight
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  // Zoom einpassen (Seitenbreite / ganze Seite).
  useEffect(() => {
    if (!fitRequest) return
    const el = containerRef.current
    if (el && pageSize) {
      const availW = el.clientWidth - 48
      const availH = el.clientHeight - 48
      const z =
        fitRequest === 'page'
          ? Math.min(availW / pageSize.w, availH / pageSize.h)
          : availW / pageSize.w
      setZoom(z)
    }
    requestFit(null)
  }, [fitRequest, pageSize, setZoom, requestFit])

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    let frame = 0
    const measure = (): void => {
      frame = 0
      const mode = usePdfStore.getState().layoutMode
      if (mode === 'single') return
      const box = el.getBoundingClientRect()
      const mid = box.top + box.height / 2
      const pages = el.querySelectorAll<HTMLElement>('[data-page]')
      let found: HTMLElement | undefined
      if (mode === 'continuous') {
        // Seiten stehen untereinander: die erste, deren Unterkante die Mitte erreicht, ist die aktuelle.
        let lo = 0
        let hi = pages.length - 1
        while (lo < hi) {
          const m = (lo + hi) >> 1
          if (pages[m].getBoundingClientRect().bottom < mid) lo = m + 1
          else hi = m
        }
        found = pages[lo]
      } else {
        for (const p of pages) {
          const r = p.getBoundingClientRect()
          if (r.top <= mid && r.bottom >= mid) {
            found = p
            break
          }
        }
      }
      if (found) setCurrentPage(Number(found.dataset['page']))
    }
    // Höchstens einmal je Bild messen — auch bei sehr langen Dokumenten flüssig.
    const onScroll = (): void => {
      if (!frame) frame = requestAnimationFrame(measure)
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      el.removeEventListener('scroll', onScroll)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [setCurrentPage, doc])

  const pageNumbers =
    doc && layoutMode === 'single'
      ? [Math.min(Math.max(1, currentPage), doc.numPages)]
      : doc
        ? Array.from({ length: doc.numPages }, (_, i) => i + 1)
        : []

  const containerCls =
    layoutMode === 'spread'
      ? 'flex flex-row flex-wrap content-start justify-center gap-3'
      : 'flex flex-col items-center'

  // Hand-Werkzeug oder mittlere Maustaste: Ziehen scrollt den Canvas (Panning).
  const onPanDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const middle = e.button === 1
    if (!middle && (tool !== 'hand' || e.button !== 0)) return
    const el = containerRef.current
    if (!el) return
    if (middle) e.preventDefault()
    const link = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-pdf-link]') : null
    pan.current = { x: e.clientX, y: e.clientY, sl: el.scrollLeft, st: el.scrollTop, link, button: e.button }
    el.setPointerCapture(e.pointerId)
  }
  const onPanMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const p = pan.current
    const el = containerRef.current
    if (!p || !el) return
    el.scrollLeft = p.sl - (e.clientX - p.x)
    el.scrollTop = p.st - (e.clientY - p.y)
  }
  const onPanUp = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const p = pan.current
    pan.current = null
    const el = containerRef.current
    if (el?.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId)
    // Hand-Werkzeug: ein Klick ohne Ziehen auf einem Link folgt dem Link.
    if (p?.link && p.button === 0 && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 4) p.link.click()
  }

  return (
    <div
      ref={containerRef}
      className={`h-full w-full overflow-auto bg-canvas py-2 ${containerCls}`}
      style={tool === 'hand' ? { cursor: pan.current ? 'grabbing' : 'grab' } : undefined}
      onPointerDown={onPanDown}
      onPointerMove={onPanMove}
      onPointerUp={onPanUp}
      id={SCROLL_ID}
      data-testid="pdf-scroll"
    >
      {doc &&
        pageNumbers.map((n) => (
          <PdfPage key={`p${n}-of${doc.numPages}`} pdf={doc} pageNumber={n} zoom={zoom} estimate={pageSize ?? A4} watch={watch} />
        ))}
    </div>
  )
}
