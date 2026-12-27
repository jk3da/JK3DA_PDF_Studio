import type { PDFDocumentProxy } from 'pdfjs-dist'
import { usePdfStore } from '../state/store'

/** Der scrollende Bereich mit den Seiten. */
export const SCROLL_ID = 'pdf-scroll'

const pageEl = (page: number): HTMLElement | null => document.getElementById(`pdf-page-${page}`)

export interface ShowOptions {
  /** Stelle auf der Seite, die oben stehen soll (Punkte ab Seitenoberkante). */
  top?: number | null
  smooth?: boolean
}

/**
 * Bringt eine Seite in den Blick — passend zum Layout (Einzelseite blättert,
 * sonst wird gescrollt). Mit `top` landet eine bestimmte Stelle oben.
 */
export function showPage(page: number, opts: ShowOptions = {}): void {
  const s = usePdfStore.getState()
  if (!s.bytes) return
  const n = Math.min(Math.max(1, Math.round(page)), s.numPages || 1)
  const top = typeof opts.top === 'number' && opts.top > 0 ? opts.top : 0

  const scroll = (): void => {
    const el = pageEl(n)
    const box = document.getElementById(SCROLL_ID)
    if (!el || !box) return
    const y = box.scrollTop + (el.getBoundingClientRect().top - box.getBoundingClientRect().top) + top * usePdfStore.getState().zoom - 8
    box.scrollTo({ top: Math.max(0, y), behavior: opts.smooth ? 'smooth' : 'auto' })
  }

  if (s.layoutMode === 'single') {
    if (s.currentPage !== n) s.setCurrentPage(n)
    // Erst nach dem Seitenwechsel steht die neue Seite im Dokument.
    requestAnimationFrame(() => requestAnimationFrame(scroll))
    return
  }
  scroll()
}

/**
 * Sprung aus einer Liste (Miniatur, Lesezeichen): zur Nachbarseite gleitet die
 * Ansicht, weitere Wege springen direkt — sonst rauschen hunderte Seiten vorbei.
 */
export function goToPage(page: number, top: number | null = null): void {
  const near = Math.abs(page - usePdfStore.getState().currentPage) <= 2
  showPage(page, { top, smooth: near })
}

export interface Destination {
  page: number
  /** Punkte ab Seitenoberkante, falls das Ziel eine Stelle nennt. */
  top: number | null
}

/** Löst ein PDF-Sprungziel (benannt oder ausgeschrieben) in Seite und Stelle auf. */
export async function resolveDest(pdf: PDFDocumentProxy, dest: unknown): Promise<Destination | null> {
  try {
    const d = typeof dest === 'string' ? await pdf.getDestination(dest) : dest
    if (!Array.isArray(d) || d.length === 0) return null
    const ref = d[0] as unknown
    let index: number
    if (typeof ref === 'number' && Number.isInteger(ref)) index = ref
    else if (ref && typeof ref === 'object') index = await pdf.getPageIndex(ref as { num: number; gen: number })
    else return null
    if (index < 0 || index >= pdf.numPages) return null

    const kind = (d[1] as { name?: string } | undefined)?.name
    let x: unknown = null
    let y: unknown = null
    if (kind === 'XYZ') {
      x = d[2]
      y = d[3]
    } else if (kind === 'FitH' || kind === 'FitBH') y = d[2]
    else if (kind === 'FitR') {
      x = d[2]
      y = d[5]
    }
    let top: number | null = null
    if (typeof y === 'number' && Number.isFinite(y)) {
      const vp = (await pdf.getPage(index + 1)).getViewport({ scale: 1 })
      const [, vy] = vp.convertToViewportPoint(typeof x === 'number' && Number.isFinite(x) ? x : 0, y)
      top = Math.min(Math.max(0, vy), vp.height)
    }
    return { page: index + 1, top }
  } catch {
    return null
  }
}

/** Ein Link auf einer Seite, in Ansichts-Koordinaten (Punkte, Ursprung oben links). */
export interface PageLink {
  x: number
  y: number
  w: number
  h: number
  /** Geprüfte Web-/Mail-Adresse. */
  url?: string
  /** Sprungziel im Dokument. */
  dest?: unknown
  /** Benannte Aktion (NextPage, PrevPage, FirstPage, LastPage). */
  action?: string
  /** Verweis auf etwas, das die App bewusst nicht öffnet (Datei, Programm). */
  blocked?: boolean
}

/** Nur diese Adressen werden nach außen gegeben. */
export function safeExternalUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  try {
    const u = new URL(raw)
    return u.protocol === 'http:' || u.protocol === 'https:' || u.protocol === 'mailto:' ? u.href : null
  } catch {
    return null
  }
}

export function linkTitle(l: PageLink): string {
  if (l.url) return l.url
  if (l.blocked) return 'Verweis auf eine Datei oder ein Programm — wird nicht geöffnet'
  if (l.action === 'NextPage') return 'Nächste Seite'
  if (l.action === 'PrevPage') return 'Vorherige Seite'
  if (l.action === 'FirstPage') return 'Erste Seite'
  if (l.action === 'LastPage') return 'Letzte Seite'
  return 'Zur verlinkten Stelle im Dokument springen'
}

/** Folgt einem Link: im Dokument springen oder — nach Rückfrage — im Browser öffnen. */
export async function followLink(pdf: PDFDocumentProxy, l: PageLink): Promise<void> {
  const s = usePdfStore.getState()
  if (l.url) {
    // Die echte Adresse zeigen: der sichtbare Linktext kann etwas anderes behaupten.
    const mail = l.url.startsWith('mailto:')
    if (!window.confirm(`${mail ? 'E-Mail-Programm öffnen?' : 'Diesen Link im Browser öffnen?'}\n\n${l.url}`)) return
    const ok = await window.jk3da.openExternal(l.url)
    s.setStatus(ok ? `Geöffnet: ${l.url}` : 'Der Link konnte nicht geöffnet werden.')
    return
  }
  if (l.blocked) {
    s.setStatus('Dieser Verweis führt zu einer Datei oder einem Programm und wird nicht geöffnet.')
    return
  }
  if (l.action) {
    const target =
      l.action === 'NextPage' ? s.currentPage + 1 : l.action === 'PrevPage' ? s.currentPage - 1 : l.action === 'FirstPage' ? 1 : l.action === 'LastPage' ? s.numPages : null
    if (target !== null) showPage(target)
    return
  }
  const d = await resolveDest(pdf, l.dest)
  if (!d) {
    s.setStatus('Das Ziel dieses Links gibt es im Dokument nicht.')
    return
  }
  showPage(d.page, { top: d.top })
  s.setStatus(`Seite ${d.page}`)
}
