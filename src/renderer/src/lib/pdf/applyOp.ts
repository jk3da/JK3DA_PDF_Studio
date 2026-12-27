import { usePdfStore, type DocState } from '../state/store'
import { flattenAnnotations } from './flatten'
import { loadPdf } from './doc'
import { pageGeometry } from './geometry'
import { arrangeBy } from './pages'
import type { Annotation, BoxAnnotation } from '../annotations/types'

/**
 * Was beim Anwenden einer Dokument-Operation mit den (noch editierbaren)
 * Annotationen geschieht. Grundsatz: so wenig wie möglich einbrennen.
 */
export type AnnotationPolicy =
  /** Alle einbrennen: der Seiteninhalt wird neu erzeugt (OCR, Komprimieren). */
  | { kind: 'flatten' }
  /** Seiten bleiben wie sie sind: Annotationen bleiben editierbar (Wasserzeichen, Anfügen). */
  | { kind: 'keep' }
  /** Leerseite an Index `at` (0-basiert) eingefügt. */
  | { kind: 'insert'; at: number }
  /** Seiten (0-basiert) gedreht: deren Annotationen werden eingebrannt, Schwärz-/Schnittmarken drehen mit. */
  | { kind: 'rotate'; pages: number[] | 'all'; delta: number }

const newId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `a-${Date.now()}-${Math.round(Math.random() * 1e6)}`

/** Marken, die nie eingebrannt werden (sie werden eigens angewendet). */
const isMark = (a: Annotation): a is BoxAnnotation => a.type === 'redact' || a.type === 'crop'

/** Was nach dem Einbrennen aller Annotationen editierbar bleibt: Schwärz- und Schnittmarken. */
export const marksOnly = (annotations: Annotation[]): Annotation[] => annotations.filter(isMark)

/** Annotationen auf eine neue Seitenreihenfolge umsetzen (`order` = Quellseiten, 0-basiert). */
export function remapToOrder(annotations: Annotation[], order: number[]): Annotation[] {
  const targets = new Map<number, number[]>()
  order.forEach((src, j) => {
    const list = targets.get(src + 1) ?? []
    list.push(j + 1)
    targets.set(src + 1, list)
  })
  const out: Annotation[] = []
  for (const a of annotations) {
    const pages = targets.get(a.page)
    if (!pages) continue
    pages.forEach((p, k) => {
      if (k === 0) out.push(a.page === p ? a : ({ ...a, page: p } as Annotation))
      else out.push({ ...a, page: p, id: newId() } as Annotation)
    })
  }
  return out
}

/** Rechteck in Ansichts-Koordinaten mit der Seite drehen (delta im Uhrzeigersinn, Vielfache von 90). */
export function rotateBox<T extends { x: number; y: number; w: number; h: number }>(b: T, delta: number, pageW: number, pageH: number): T {
  const d = (((delta % 360) + 360) % 360) as 0 | 90 | 180 | 270
  if (d === 90) return { ...b, x: pageH - (b.y + b.h), y: b.x, w: b.h, h: b.w }
  if (d === 180) return { ...b, x: pageW - (b.x + b.w), y: pageH - (b.y + b.h) }
  if (d === 270) return { ...b, x: b.y, y: pageW - (b.x + b.w), w: b.h, h: b.w }
  return b
}

// ------------------------------------------------------------ Ablaufsteuerung

const queues = new Map<string, Promise<unknown>>()

/** Vorgänge am selben Dokument laufen strikt nacheinander — nie überholt einer den anderen. */
function inTurn<T>(tabId: string, fn: () => Promise<T>): Promise<T> {
  const run = (queues.get(tabId) ?? Promise.resolve()).then(fn, fn)
  const tail = run.then(
    () => undefined,
    () => undefined
  )
  queues.set(tabId, tail)
  void tail.then(() => {
    if (queues.get(tabId) === tail) queues.delete(tabId)
  })
  return run
}

export interface DocChange {
  bytes: Uint8Array
  /** Neue Annotationen; ohne Angabe bleiben die bisherigen stehen. */
  annotations?: Annotation[]
  /** Eigene Erfolgsmeldung (Standard: "<Name> ✓"). */
  status?: string
}

/**
 * Der eine Weg, das geöffnete Dokument zu verändern. `work` bekommt den aktuellen
 * Stand und liefert den neuen — oder einen Text (Hinweis, nichts geändert) bzw.
 * null (abgebrochen).
 *
 * Garantien: Der Vorgang gehört dem Tab, in dem er gestartet wurde (auch wenn
 * inzwischen ein anderer Tab offen ist), läuft nach allen früheren Vorgängen dieses
 * Tabs, ist EIN Rückgängig-Schritt, und sein Ergebnis wird verworfen, falls das
 * Dokument währenddessen anderweitig geändert wurde.
 */
export function changeDocument(label: string, work: (doc: DocState) => Promise<DocChange | string | null>): Promise<boolean> {
  const tabId = usePdfStore.getState().activeTabId
  if (!tabId) return Promise.resolve(false)
  return inTurn(tabId, async () => {
    const store = usePdfStore.getState()
    const before = store.tabDoc(tabId)
    if (!before) return false
    store.setStatus(`${label} …`)
    try {
      const res = await work(before)
      if (res === null) {
        // Abgebrochen: die Meldung "… läuft" nicht stehen lassen.
        if (usePdfStore.getState().status === `${label} …`) store.setStatus('Bereit')
        return false
      }
      if (typeof res === 'string') {
        store.setStatus(res)
        return false
      }
      // Unverändert zurückgegeben: kein leerer Rückgängig-Schritt.
      const same = res.bytes === before.bytes && (res.annotations === undefined || res.annotations === before.annotations)
      // Lässt der Vorgang die Anmerkungen stehen, darf der Nutzer währenddessen weiter anmerken:
      // dann zählt nur, dass das Dokument selbst noch dasselbe ist.
      const expect = res.annotations === undefined ? { bytes: before.bytes } : before
      const ok = same || usePdfStore.getState().commitBytes(res.bytes, { annotations: res.annotations, tabId, expect })
      store.setStatus(ok ? (res.status ?? `${label} ✓`) : `${label}: verworfen — das Dokument wurde währenddessen geändert oder geschlossen.`)
      return ok
    } catch (e) {
      store.setStatus(`Fehler: ${e instanceof Error ? e.message : String(e)}`)
      return false
    }
  })
}

/**
 * Liefert die aktuellen Bytes; vorhandene Annotationen werden zuerst
 * eingebacken (für Exporte wie Extrahieren oder Aufteilen).
 */
export async function currentFlatBytes(): Promise<Uint8Array | null> {
  const { bytes, annotations } = usePdfStore.getState()
  if (!bytes) return null
  return annotations.length > 0 ? flattenAnnotations(bytes, annotations) : bytes
}

/** Führt eine Dokument-Operation aus; was mit den Annotationen geschieht, sagt `policy`. */
export function applyToDocument(
  label: string,
  op: (bytes: Uint8Array) => Promise<Uint8Array>,
  policy: AnnotationPolicy = { kind: 'flatten' }
): Promise<boolean> {
  return changeDocument(label, async ({ bytes, annotations }) => {
    let input = bytes
    let next = annotations
    if (policy.kind === 'flatten') {
      input = await flattenAnnotations(bytes, annotations)
      next = marksOnly(annotations)
    } else if (policy.kind === 'insert') {
      next = annotations.map((a) => (a.page > policy.at ? ({ ...a, page: a.page + 1 } as Annotation) : a))
    } else if (policy.kind === 'rotate') {
      const pages = policy.pages
      const hit = (a: Annotation): boolean => pages === 'all' || pages.includes(a.page - 1)
      const onPage = annotations.filter(hit)
      if (onPage.some((a) => !isMark(a))) input = await flattenAnnotations(bytes, onPage)
      const marks = onPage.filter(isMark)
      const turned: Annotation[] = []
      if (marks.length > 0) {
        // Angezeigte Seitengröße VOR dem Drehen (aus dem Dokument selbst, nicht aus der Anzeige).
        const pdf = await loadPdf(bytes)
        for (const a of marks) {
          const page = pdf.getPages()[a.page - 1]
          if (!page) continue
          const g = pageGeometry(page)
          turned.push(rotateBox(a, policy.delta, g.width, g.height))
        }
      }
      next = [...annotations.filter((a) => !hit(a)), ...turned]
    }
    return { bytes: await op(input), annotations: next === annotations ? undefined : next }
  })
}

/**
 * Ordnet die Seiten neu (löschen, duplizieren, verschieben). `plan` bekommt die
 * tatsächliche Seitenzahl des Dokuments und nennt die neue Reihenfolge — oder
 * einen Hinweistext, wenn es nichts zu tun gibt. Annotationen wandern mit ihren Seiten.
 */
export function arrangeDocument(label: string, plan: (pageCount: number) => number[] | string): Promise<boolean> {
  return changeDocument(label, async ({ bytes, annotations }) => {
    let refusal: string | null = null
    let order: number[] = []
    const out = await arrangeBy(bytes, (n) => {
      const p = plan(n)
      if (typeof p === 'string') {
        refusal = p
        return null
      }
      order = p
      return p
    })
    if (out === null) return refusal
    return { bytes: out, annotations: remapToOrder(annotations, order) }
  })
}
