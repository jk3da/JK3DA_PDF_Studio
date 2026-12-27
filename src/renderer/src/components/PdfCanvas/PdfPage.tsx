import { memo, useEffect, useRef, useState } from 'react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { pdfjs } from '../../lib/pdf/pdfjs'
import AnnotationLayer from '../AnnotationLayer/AnnotationLayer'
import LinkLayer from './LinkLayer'
import { usePdfStore } from '../../lib/state/store'
import { textItems, useSearchStore } from '../../lib/search/search'
import { buildIndex, matchRanges, segmentsByItem, type PageIndex } from '../../lib/search/textIndex'
import { safeExternalUrl, type PageLink } from '../../lib/view/navigate'
import type { Watch } from '../../lib/view/nearWatch'

interface Props {
  pdf: PDFDocumentProxy
  pageNumber: number
  zoom: number
  /** Angenommene Seitengröße (Punkte), solange die echte noch nicht gelesen ist. */
  estimate: { w: number; h: number }
  watch: Watch
}

interface CancelableRender {
  cancel: () => void
  promise: Promise<void>
}

/** Obergrenze je Seitenbild: darüber wird gröber gerastert statt den Speicher zu sprengen. */
const MAX_CANVAS_PIXELS = 24_000_000

interface TextState {
  divs: HTMLElement[]
  strings: string[]
  eol: boolean[]
  index: PageIndex | null
  /** Textstücke, in denen gerade Treffer markiert sind. */
  touched: Set<number>
}

const NO_LINKS: PageLink[] = []
/** Der Sprung zum aktuellen Suchtreffer, der schon ausgeführt wurde (jeder Sprung scrollt genau einmal). */
let consumedJump = 0

const NAV_ACTIONS = new Set(['NextPage', 'PrevPage', 'FirstPage', 'LastPage'])

/** Link-Anmerkungen einer Seite in Ansichts-Koordinaten. */
async function readLinks(pdf: PDFDocumentProxy, pageNumber: number): Promise<PageLink[]> {
  const page = await pdf.getPage(pageNumber)
  const vp = page.getViewport({ scale: 1 })
  const out: PageLink[] = []
  for (const a of (await page.getAnnotations({ intent: 'display' })) as Record<string, unknown>[]) {
    if (a['subtype'] !== 'Link' || !Array.isArray(a['rect'])) continue
    const [x1, y1, x2, y2] = vp.convertToViewportRectangle(a['rect'] as number[])
    const box = { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) }
    if (!(box.w > 0 && box.h > 0)) continue
    const url = safeExternalUrl(a['url'])
    if (url) out.push({ ...box, url })
    else if (a['dest']) out.push({ ...box, dest: a['dest'] })
    else if (typeof a['action'] === 'string' && NAV_ACTIONS.has(a['action'])) out.push({ ...box, action: a['action'] })
    else if (a['unsafeUrl'] || a['url']) out.push({ ...box, blocked: true })
  }
  return out
}

function PdfPage({ pdf, pageNumber, zoom, estimate, watch }: Props): JSX.Element {
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const textRef = useRef<HTMLDivElement>(null)
  const renderedOnce = useRef(false)
  const lastZoom = useRef(zoom)
  const textState = useRef<TextState | null>(null)
  const [base, setBase] = useState<{ w: number; h: number } | null>(null)
  const [near, setNear] = useState(false)
  /** Zählt fertig aufgebaute Textebenen — danach werden Suchtreffer (neu) markiert. */
  const [textVersion, setTextVersion] = useState(0)
  const [links, setLinks] = useState<PageLink[]>(NO_LINKS)
  const textSelect = usePdfStore((s) => s.textSelect)

  const query = useSearchStore((s) => s.query)
  const activeNth = useSearchStore((s) => {
    const h = s.active >= 0 ? s.hits[s.active] : undefined
    return h && h.page === pageNumber ? h.nth : -1
  })
  const jump = useSearchStore((s) => s.jump)

  // Nur Seiten nahe am sichtbaren Bereich werden wirklich gezeichnet.
  useEffect(() => {
    const el = wrapRef.current
    return el ? watch(el, setNear) : undefined
  }, [watch])

  // Außer Reichweite: Bild und Textebene freigeben (lange Dokumente bleiben so leicht).
  useEffect(() => {
    if (near) return
    const c = canvasRef.current
    if (c) {
      c.width = 0
      c.height = 0
    }
    const t = textRef.current
    if (t) {
      t.replaceChildren()
      delete t.dataset['ready']
    }
    textState.current = null
    renderedOnce.current = false
  }, [near])

  useEffect(() => {
    if (!near) return
    let cancelled = false
    let task: CancelableRender | null = null
    let layer: InstanceType<typeof pdfjs.TextLayer> | null = null

    const render = async (): Promise<void> => {
      const page = await pdf.getPage(pageNumber)
      if (cancelled) return
      const unscaled = page.getViewport({ scale: 1 })
      setBase((b) => (b && b.w === unscaled.width && b.h === unscaled.height ? b : { w: unscaled.width, h: unscaled.height }))

      const canvas = canvasRef.current
      if (!canvas) return
      const viewport = page.getViewport({ scale: zoom })
      const dpr = window.devicePixelRatio || 1
      const out = Math.min(dpr, Math.sqrt(MAX_CANVAS_PIXELS / Math.max(1, viewport.width * viewport.height)))
      const W = Math.max(1, Math.floor(viewport.width * out))
      const H = Math.max(1, Math.floor(viewport.height * out))

      // Abseits zeichnen und erst das fertige Bild zeigen: kein weißes Aufblitzen
      // beim Zoomen oder wenn das Dokument nach einer Änderung neu geladen wird.
      const off = document.createElement('canvas')
      off.width = W
      off.height = H
      const offCtx = off.getContext('2d')
      if (!offCtx) return
      task = page.render({
        canvasContext: offCtx,
        viewport,
        // Formularfelder (inkl. ausgefüllter Werte) mit auf den Canvas zeichnen —
        // der Default ENABLE_FORMS lässt sie weg (erwartet einen HTML-Formular-Layer).
        annotationMode: pdfjs.AnnotationMode.ENABLE,
        transform: out !== 1 ? [out, 0, 0, out, 0, 0] : undefined
      }) as unknown as CancelableRender
      try {
        await task.promise
      } catch {
        off.width = 0
        return
      }
      if (cancelled) {
        off.width = 0
        return
      }
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      canvas.width = W
      canvas.height = H
      ctx.drawImage(off, 0, 0)
      off.width = 0
      off.height = 0
      renderedOnce.current = true

      // Textebene (Markieren/Kopieren, Suchtreffer)
      const container = textRef.current
      if (!container) return
      try {
        const content = await page.getTextContent()
        if (cancelled) return
        textState.current = null
        container.replaceChildren()
        delete container.dataset['ready']
        container.style.setProperty('--scale-factor', String(zoom))
        container.style.setProperty('--total-scale-factor', String(zoom))
        layer = new pdfjs.TextLayer({ textContentSource: content, container, viewport })
        await layer.render()
        if (cancelled) return
        textState.current = { divs: layer.textDivs, ...textItems(content.items), index: null, touched: new Set() }
        container.dataset['ready'] = '1'
        setTextVersion((v) => v + 1)
      } catch {
        /* Text-Layer ist optional — Fehler ignorieren */
      }
    }

    // Beim Zoomen skaliert das alte Bild sofort per CSS; das scharfe
    // Neu-Rendern folgt entprellt, statt jeden Zoom-Tick voll zu rastern.
    // Seiten, die wirklich im Bild sind, zuerst: die in Reserve (ober-/unterhalb) warten kurz,
    // damit nach einem weiten Sprung nicht erst die Nachbarseiten gezeichnet werden.
    const inView = (): boolean => {
      const el = wrapRef.current
      const box = el?.parentElement
      if (!el || !box) return true
      const r = el.getBoundingClientRect()
      const b = box.getBoundingClientRect()
      return r.bottom > b.top && r.top < b.bottom
    }
    const delay = renderedOnce.current && lastZoom.current !== zoom ? 160 : inView() ? 0 : 90
    lastZoom.current = zoom
    const timer = window.setTimeout(() => void render().catch(() => undefined), delay)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
      task?.cancel()
      layer?.cancel()
    }
  }, [pdf, pageNumber, zoom, near])

  // Links der Seite (einmal je Dokumentstand, unabhängig vom Zoom).
  useEffect(() => {
    if (!near) return
    let alive = true
    readLinks(pdf, pageNumber)
      .then((l) => {
        if (alive) setLinks(l.length ? l : NO_LINKS)
      })
      .catch(() => {
        if (alive) setLinks(NO_LINKS)
      })
    return () => {
      alive = false
    }
  }, [pdf, pageNumber, near])

  // Suchtreffer in der Textebene markieren.
  useEffect(() => {
    const t = textState.current
    if (!t) return
    for (const i of t.touched) {
      const div = t.divs[i]
      if (div) div.textContent = t.strings[i]
    }
    t.touched.clear()
    if (!query) return
    t.index ??= buildIndex(t.strings, t.eol)
    const ranges = matchRanges(t.index, query)
    if (ranges.length === 0) return

    let activeEl: HTMLElement | null = null
    for (const [i, list] of segmentsByItem(ranges, t.strings)) {
      const div = t.divs[i]
      const s = t.strings[i]
      if (!div) continue
      const frag = document.createDocumentFragment()
      let pos = 0
      for (const [from, to, n] of list) {
        if (from > pos) frag.append(s.slice(pos, from))
        const span = document.createElement('span')
        span.className = n === activeNth ? 'hit active' : 'hit'
        span.textContent = s.slice(from, to)
        frag.append(span)
        if (n === activeNth && !activeEl) activeEl = span
        pos = to
      }
      if (pos < s.length) frag.append(s.slice(pos))
      div.replaceChildren(frag)
      t.touched.add(i)
    }
    if (activeEl && consumedJump !== jump) {
      consumedJump = jump
      activeEl.scrollIntoView({ block: 'center', inline: 'nearest' })
    }
  }, [textVersion, query, activeNth, jump])

  const size = base ?? estimate
  const wPx = size.w * zoom
  const hPx = size.h * zoom

  return (
    <div
      ref={wrapRef}
      id={`pdf-page-${pageNumber}`}
      data-page={pageNumber}
      className="relative mx-auto my-4 shrink-0 bg-white shadow-lg"
      style={{ width: wPx, height: hPx }}
    >
      <canvas ref={canvasRef} className="block" style={{ width: wPx, height: hPx }} />
      <div
        ref={textRef}
        className="textLayer"
        style={{ width: wPx, height: hPx, pointerEvents: textSelect ? 'auto' : 'none', cursor: textSelect ? 'text' : undefined }}
      />
      {near && base && <AnnotationLayer pageNumber={pageNumber} baseWidth={base.w} zoom={zoom} />}
      {near && links.length > 0 && <LinkLayer pdf={pdf} pageNumber={pageNumber} links={links} zoom={zoom} />}
    </div>
  )
}

export default memo(PdfPage)
