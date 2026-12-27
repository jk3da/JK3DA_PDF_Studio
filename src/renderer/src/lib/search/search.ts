import { create } from 'zustand'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { usePdfStore } from '../state/store'
import { showPage } from '../view/navigate'
import { buildIndex, foldQuery, matchRanges, snippet } from './textIndex'

export interface SearchHit {
  page: number
  /** Wievielter Treffer auf dieser Seite (0-basiert). */
  nth: number
  before: string
  hit: string
  after: string
}

/** Mehr Treffer werden nicht gesammelt (die Anzeige sagt dann „1000+“). */
export const MAX_HITS = 1000
export const MIN_QUERY = 2

interface SearchState {
  /** Vereinheitlichter Suchtext, nach dem gerade markiert wird ('' = keine Suche). */
  query: string
  hits: SearchHit[]
  /** Aktueller Treffer (Index in `hits`), -1 = keiner. */
  active: number
  /** Zählt jeden Sprung: die Seite mit dem aktuellen Treffer scrollt dann dorthin. */
  jump: number
  busy: boolean
  capped: boolean
  /** Seiten, die schon durchsucht sind (für die Fortschrittsanzeige). */
  scanned: number
}

export const useSearchStore = create<SearchState>(() => ({ query: '', hits: [], active: -1, jump: 0, busy: false, capped: false, scanned: 0 }))

// Seitentext je Dokument: einmal gelesen, danach sofort da.
type PageStrings = { strings: string[]; eol: boolean[] }
const cache = new WeakMap<PDFDocumentProxy, Map<number, PageStrings>>()

/** Textstücke einer pdf.js-Textliste (ohne Strukturmarken). */
export function textItems(items: readonly unknown[]): PageStrings {
  const strings: string[] = []
  const eol: boolean[] = []
  for (const it of items) {
    const t = it as { str?: unknown; hasEOL?: unknown }
    if (typeof t.str !== 'string') continue
    strings.push(t.str)
    eol.push(t.hasEOL === true)
  }
  return { strings, eol }
}

async function pageStrings(doc: PDFDocumentProxy, n: number): Promise<PageStrings> {
  let map = cache.get(doc)
  if (!map) {
    map = new Map()
    cache.set(doc, map)
  }
  const hit = map.get(n)
  if (hit) return hit
  const page = await doc.getPage(n)
  const res = textItems((await page.getTextContent()).items)
  map.set(n, res)
  return res
}

let run = 0

export function clearSearch(): void {
  run++
  useSearchStore.setState({ query: '', hits: [], active: -1, busy: false, capped: false, scanned: 0 })
}

/**
 * Durchsucht das ganze Dokument; Treffer erscheinen laufend. Gesucht wird ab der
 * Seite, die der Nutzer gerade sieht (dann vorne weiter): der erste Treffer steht
 * so sofort da — auch in sehr langen Dokumenten — und liegt wie im Browser an oder
 * hinter der aktuellen Stelle. Die Trefferliste bleibt in Dokument-Reihenfolge.
 */
export async function runSearch(doc: PDFDocumentProxy | null, raw: string): Promise<void> {
  const query = foldQuery(raw)
  if (!doc || query.length < MIN_QUERY) {
    clearSearch()
    return
  }
  const mine = ++run
  const total = doc.numPages
  const startPage = Math.min(Math.max(1, usePdfStore.getState().currentPage), total)
  useSearchStore.setState({ query, hits: [], active: -1, busy: true, capped: false, scanned: 0 })

  /** Treffer vor der Startseite (kommen erst nach dem Umbruch dazu) und ab der Startseite. */
  const head: SearchHit[] = []
  const tail: SearchHit[] = []
  let capped = false
  let chosen = false
  let lastPush = performance.now()

  const publish = (done: boolean, scanned: number): void => {
    const all = head.concat(tail)
    let jumped = false
    useSearchStore.setState((s) => {
      // Der Nutzer kann schon weitergeblättert haben: sein aktueller Treffer bleibt es.
      const cur = s.active >= 0 ? s.hits[s.active] : undefined
      let active = cur ? all.indexOf(cur) : -1
      if (active < 0 && all.length > 0) {
        if (tail.length > 0) active = head.length
        else if (done) active = 0
        jumped = active >= 0
      }
      if (active >= 0) chosen = true
      return { hits: all, active, busy: !done, capped, scanned, jump: s.jump + (jumped ? 1 : 0) }
    })
    lastPush = performance.now()
    if (jumped) revealActive()
  }

  try {
    for (let k = 0; k < total; k++) {
      const n = ((startPage - 1 + k) % total) + 1
      const { strings, eol } = await pageStrings(doc, n)
      if (mine !== run) return
      const idx = buildIndex(strings, eol)
      const room = MAX_HITS - head.length - tail.length
      const ranges = matchRanges(idx, query, room + 1)
      const into = n >= startPage ? tail : head
      for (let m = 0; m < ranges.length; m++) {
        if (m >= room) {
          capped = true
          break
        }
        into.push({ page: n, nth: m, ...snippet(idx, ranges[m].at, query.length) })
      }
      if (capped) break
      if ((!chosen && tail.length > 0) || performance.now() - lastPush > 120) {
        publish(false, k + 1)
        // Der Oberfläche Luft lassen (lange Dokumente).
        await new Promise((r) => setTimeout(r, 0))
        if (mine !== run) return
      }
    }
  } catch {
    // Dokument wurde währenddessen ersetzt oder geschlossen.
    if (mine !== run) return
  }
  if (mine === run) publish(true, total)
}

/** Die Seite des aktuellen Treffers in den Blick holen (falls sie noch nicht dargestellt ist). */
function revealActive(): void {
  const s = useSearchStore.getState()
  const hit = s.hits[s.active]
  if (!hit) return
  const ready = document.querySelector(`#pdf-page-${hit.page} .textLayer[data-ready="1"]`)
  const single = usePdfStore.getState().layoutMode === 'single'
  if (!ready || (single && usePdfStore.getState().currentPage !== hit.page)) showPage(hit.page)
}

export function goToHit(index: number): void {
  const s = useSearchStore.getState()
  if (s.hits.length === 0) return
  const n = s.hits.length
  const active = ((index % n) + n) % n
  useSearchStore.setState({ active, jump: s.jump + 1 })
  revealActive()
}

/** Nächster (+1) oder vorheriger (-1) Treffer, am Ende geht es vorne weiter. */
export function stepHit(dir: 1 | -1): void {
  const s = useSearchStore.getState()
  if (s.hits.length === 0) return
  goToHit(s.active < 0 ? (dir === 1 ? 0 : s.hits.length - 1) : s.active + dir)
}
