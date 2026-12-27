// Claude-Steuerung: führt die MCP-Tools (shared/claudeTools.ts) im Renderer aus.
// Alles läuft über den normalen Store — der Nutzer sieht jede Änderung live,
// kann mit Strg+Z rückgängig machen, und es gelten dieselben Schutzregeln
// wie bei der Bedienung von Hand (Original nie überschreiben, Schwärzen
// nur mit Bestätigung).

import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { ClaudeToolContent, ClaudeToolRequest, ClaudeToolResponse } from '../../../../shared/types'
import { usePdfStore } from '../state/store'
import type { Annotation } from '../annotations/types'
import { pdfjs } from '../pdf/pdfjs'
import { flattenAnnotations } from '../pdf/flatten'
import { readFieldLayout, fillFields, flattenForm } from '../pdf/forms'
import { applyRedactionToDoc } from '../pdf/redactApply'
import { changeDocument } from '../pdf/applyOp'
import { loadSignatures } from '../signatures'
import { openPdfBytes } from '../pdf/open'
import { useClaudeStore } from './state'
import { showPage as goToPageInView } from '../view/navigate'
import { DECLINED_REPLY, READ_ONLY_REPLY, gateTool } from './chat'

type Args = Record<string, unknown>
type Result = { content: ClaudeToolContent[]; isError?: boolean }

class ToolError extends Error {}

const text = (t: string): Result => ({ content: [{ type: 'text', text: t }] })
const json = (v: unknown): Result => text(JSON.stringify(v, null, 2))
const store = (): ReturnType<typeof usePdfStore.getState> => usePdfStore.getState()

const genId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `c-${Date.now()}-${Math.round(Math.random() * 1e6)}`

function num(args: Args, key: string, fallback?: number): number {
  const v = args[key]
  if (v === undefined || v === null) {
    if (fallback !== undefined) return fallback
    throw new ToolError(`Missing number "${key}".`)
  }
  const n = typeof v === 'number' ? v : Number(v)
  if (!Number.isFinite(n)) throw new ToolError(`"${key}" must be a number.`)
  return n
}

function requireBytes(): Uint8Array {
  const b = store().bytes
  if (!b) throw new ToolError('No document is open. Use open_document first.')
  return b
}

/** Eigenes pdf.js-Dokument (unabhängig vom Canvas), gecacht pro Bytes-Stand. */
let cache: { bytes: Uint8Array; doc: PDFDocumentProxy } | null = null
async function pdfDoc(bytes: Uint8Array): Promise<PDFDocumentProxy> {
  if (cache?.bytes === bytes) return cache.doc
  const doc = await pdfjs.getDocument({ data: bytes.slice(0), isEvalSupported: false }).promise
  void cache?.doc.destroy()
  cache = { bytes, doc }
  return doc
}

async function checkPage(doc: PDFDocumentProxy, p: number): Promise<void> {
  if (!Number.isInteger(p) || p < 1 || p > doc.numPages) {
    throw new ToolError(`Page ${p} does not exist (document has ${doc.numPages} pages).`)
  }
}

/** Seiten-Navigation wie in der App (Einzelseite blättert, sonst scrollen). */
const showPage = (p: number): void => goToPageInView(p, { smooth: true })

// ------------------------------------------------------------------ Tools

async function getDocumentInfo(): Promise<Result> {
  const st = store()
  if (!st.bytes) return json({ open: false })
  const doc = await pdfDoc(st.bytes)
  const sizes: { page: number; w: number; h: number }[] = []
  for (let i = 1; i <= Math.min(doc.numPages, 60); i++) {
    const v = (await doc.getPage(i)).getViewport({ scale: 1 })
    sizes.push({ page: i, w: Math.round(v.width), h: Math.round(v.height) })
  }
  let formFields = 0
  try {
    formFields = (await readFieldLayout(st.bytes)).length
  } catch {
    /* verschlüsselt/defekt — ignorieren */
  }
  return json({
    open: true,
    name: st.name,
    path: st.path,
    pages: doc.numPages,
    currentPage: st.currentPage,
    pageSizes: sizes,
    unsavedChanges: st.dirty,
    annotations: st.annotations.length,
    redactionMarks: st.annotations.filter((a) => a.type === 'redact').length,
    formFields,
    savedSignatures: loadSignatures().length
  })
}

async function openDocument(args: Args): Promise<Result> {
  const path = String(args['path'] ?? '')
  if (!path) throw new ToolError('Missing "path".')
  const f = await window.jk3da.openPdfPath(path)
  if (!f) throw new ToolError(`Could not open "${path}".`)
  // Geschützte PDFs: der Nutzer wird in der App nach dem Passwort gefragt.
  if (!(await openPdfBytes(f.bytes, f.name, f.path))) throw new ToolError(`"${f.name}" is password-protected and the user cancelled the password prompt.`)
  const doc = await pdfDoc(requireBytes())
  return text(`Opened ${f.name} (${doc.numPages} pages) in its own tab.`)
}

function listDocuments(): Result {
  const s = store()
  return json(
    s.tabs.map((t) => {
      const active = t.id === s.activeTabId
      return { id: t.id, name: active ? s.name : t.name, path: active ? s.path : t.path, active, unsavedChanges: active ? s.dirty : t.dirty }
    })
  )
}

async function switchDocument(args: Args): Promise<Result> {
  const s = store()
  const names = (t: { id: string; name: string | null }): string => ((t.id === s.activeTabId ? s.name : t.name) ?? '').toLowerCase()
  let id = typeof args['id'] === 'string' ? args['id'] : ''
  if (!id && typeof args['name'] === 'string') {
    const q = args['name'].toLowerCase()
    const hits = s.tabs.filter((t) => names(t).includes(q))
    if (hits.length !== 1) throw new ToolError(hits.length ? `"${args['name']}" matches ${hits.length} tabs — use the id.` : `No open document matches "${args['name']}".`)
    id = hits[0].id
  }
  if (!s.tabs.some((t) => t.id === id)) throw new ToolError('Unknown document id. Use list_documents.')
  s.switchTab(id)
  return text(`Active document: ${store().name}`)
}

async function getPageText(args: Args): Promise<Result> {
  const doc = await pdfDoc(requireBytes())
  const p = num(args, 'page')
  await checkPage(doc, p)
  const page = await doc.getPage(p)
  const vp = page.getViewport({ scale: 1 })
  const tc = await page.getTextContent()

  interface Item { s: string; x: number; y: number; w: number; h: number }
  const items: Item[] = []
  for (const it of tc.items) {
    if (!('str' in it) || !it.str.trim()) continue
    const [, , c, d, e, f] = it.transform as number[]
    const [vx, vy] = vp.convertToViewportPoint(e, f)
    const h = Math.hypot(c, d) || 10
    items.push({ s: it.str, x: vx, y: vy - h, w: it.width, h })
  }
  // In Zeilen gruppieren (gleiche Grundlinie ± halbe Zeilenhöhe).
  items.sort((a, b) => a.y - b.y || a.x - b.x)
  const lines: Item[][] = []
  for (const it of items) {
    const last = lines[lines.length - 1]
    if (last && Math.abs(last[0].y - it.y) < Math.max(3, it.h * 0.5)) last.push(it)
    else lines.push([it])
  }
  const positions = args['positions'] === true
  const out = lines.map((ln) => {
    ln.sort((a, b) => a.x - b.x)
    const str = ln.map((i) => i.s).join(' ').replace(/\s+/g, ' ').trim()
    if (!positions) return str
    const x = Math.min(...ln.map((i) => i.x))
    const y = Math.min(...ln.map((i) => i.y))
    const r = Math.max(...ln.map((i) => i.x + i.w))
    const h = Math.max(...ln.map((i) => i.h))
    return `[${Math.round(x)} ${Math.round(y)} ${Math.round(r - x)} ${Math.round(h)}] ${str}`
  })
  const header = `Page ${p}/${doc.numPages} · ${Math.round(vp.width)} x ${Math.round(vp.height)} pt`
  if (out.length === 0) return text(`${header}\n(no text layer — probably a scan; use render_page to look at it)`)
  return text(`${header}${positions ? ' · [x y w h] top-left pt' : ''}\n${out.join('\n')}`)
}

async function renderPage(args: Args): Promise<Result> {
  const bytes = requireBytes()
  const p = num(args, 'page')
  const includeAnn = args['include_annotations'] !== false
  const anns = store().annotations
  let src = bytes
  // Vorschau inkl. Anmerkungen = genau das, was beim Speichern herauskäme
  // (nicht angewendete Schwärzungen werden vom Flatten bewusst NICHT eingebrannt).
  if (includeAnn && anns.some((a) => a.page === p)) src = await flattenAnnotations(bytes, anns)
  const doc = src === bytes ? await pdfDoc(bytes) : await pdfjs.getDocument({ data: src.slice(0), isEvalSupported: false }).promise
  try {
    await checkPage(doc, p)
    const page = await doc.getPage(p)
    const base = page.getViewport({ scale: 1 })
    let scale = Math.min(3, Math.max(0.5, num(args, 'scale', 1.5)))
    scale = Math.min(scale, 2200 / Math.max(base.width, base.height))
    const vp = page.getViewport({ scale })
    const canvas = document.createElement('canvas')
    canvas.width = Math.ceil(vp.width)
    canvas.height = Math.ceil(vp.height)
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new ToolError('Canvas not available.')
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    await page.render({ canvasContext: ctx, viewport: vp, annotationMode: pdfjs.AnnotationMode.ENABLE }).promise
    const data = canvas.toDataURL('image/png').split(',')[1]
    showPage(p)
    return {
      content: [
        { type: 'image', data, mimeType: 'image/png' },
        {
          type: 'text',
          text: `Page ${p}: ${Math.round(base.width)} x ${Math.round(base.height)} pt, image ${canvas.width} x ${canvas.height} px (1 pt = ${scale.toFixed(2)} px).`
        }
      ]
    }
  } finally {
    if (src !== bytes) void doc.destroy()
  }
}

async function listFormFields(): Promise<Result> {
  const fields = await readFieldLayout(requireBytes())
  if (fields.length === 0) return text('This PDF has no interactive form fields. Use get_page_text/render_page and add_annotations (type "text") to fill it.')
  return json(fields)
}

async function fillFormFields(args: Args): Promise<Result> {
  const bytes = requireBytes()
  const values = args['values']
  if (!values || typeof values !== 'object' || Array.isArray(values)) throw new ToolError('"values" must be an object.')
  const flatten = args['flatten'] === true
  let r: Awaited<ReturnType<typeof fillFields>> = { bytes, applied: [], errors: [] }
  // Annotationen bleiben erhalten; das Ausfüllen ist ein eigener Rückgängig-Schritt.
  const ok = await changeDocument('Claude: Formular ausfüllen', async (doc) => {
    r = await fillFields(doc.bytes, values as Record<string, unknown>)
    const out = flatten && r.applied.length ? await flattenForm(r.bytes) : r.bytes
    return { bytes: out, status: `Claude: ${r.applied.length} Formularfeld(er) ausgefüllt${flatten ? ' & festgeschrieben' : ''}` }
  })
  if (!ok) throw new ToolError(store().status || 'The form could not be filled.')
  return {
    content: [{ type: 'text', text: JSON.stringify({ applied: r.applied, errors: r.errors, flattened: args['flatten'] === true }, null, 2) }],
    isError: r.applied.length === 0 && r.errors.length > 0
  }
}

function imageSize(dataUrl: string): Promise<{ w: number; h: number }> {
  return new Promise((ok) => {
    const img = new Image()
    img.onload = () => ok({ w: img.naturalWidth || 1, h: img.naturalHeight || 1 })
    img.onerror = () => ok({ w: 3, h: 1 })
    img.src = dataUrl
  })
}

async function buildAnnotation(it: Args, numPages: number): Promise<Annotation> {
  const type = String(it['type'] ?? '')
  const page = num(it, 'page')
  if (!Number.isInteger(page) || page < 1 || page > numPages) throw new ToolError(`Page ${page} does not exist.`)
  const x = num(it, 'x')
  const y = num(it, 'y')
  const id = genId()
  const color = typeof it['color'] === 'string' && /^#[0-9a-f]{6}$/i.test(it['color']) ? it['color'] : undefined
  const sw = num(it, 'stroke_width', 2)
  const opacity = it['opacity'] === undefined ? undefined : Math.min(1, Math.max(0, num(it, 'opacity')))
  const txt = typeof it['text'] === 'string' ? it['text'] : ''
  const box = (): { w: number; h: number } => {
    const w = num(it, 'w')
    const h = num(it, 'h')
    if (w <= 0 || h <= 0) throw new ToolError('w and h must be > 0.')
    return { w, h }
  }

  switch (type) {
    case 'text':
      if (!txt) throw new ToolError('Text annotation needs "text".')
      {
        const fontSize = num(it, 'font_size', 11)
        const w = it['w'] !== undefined ? num(it, 'w') : undefined
        if (w !== undefined && w <= 0) throw new ToolError('w must be > 0.')
        const align = it['align'] === 'center' || it['align'] === 'right' ? it['align'] : undefined
        return {
          id, page, type: 'text', x, y, text: txt, color: color ?? '#000000', fontSize,
          ...(w !== undefined ? { w, h: fontSize * 1.2 + 6 } : {}),
          ...(it['bold'] === true ? { bold: true } : {}),
          ...(align && w !== undefined ? { align } : {})
        }
      }
    case 'note':
      return { id, page, type: 'note', x, y, text: txt, color: color ?? '#ffd400' }
    case 'highlight':
      return { id, page, type: 'highlight', x, y, ...box(), color: color ?? '#ffd400', strokeWidth: sw, opacity: opacity ?? 0.35 }
    case 'rect':
    case 'ellipse':
      return { id, page, type, x, y, ...box(), color: color ?? '#e11d2a', strokeWidth: sw, opacity }
    case 'redact':
      return { id, page, type: 'redact', x, y, ...box(), color: '#111111', strokeWidth: sw }
    case 'line':
    case 'arrow':
      return {
        id, page, type: 'line', x1: x, y1: y, x2: num(it, 'x2'), y2: num(it, 'y2'),
        color: color ?? '#e11d2a', strokeWidth: sw, arrow: type === 'arrow', opacity
      }
    case 'stamp': {
      const label = txt || 'GENEHMIGT'
      const w = it['w'] !== undefined ? num(it, 'w') : Math.max(80, label.length * 11 + 24)
      const h = it['h'] !== undefined ? num(it, 'h') : 36
      return { id, page, type: 'stamp', x, y, w, h, label, color: color ?? '#e11d2a' }
    }
    case 'signature': {
      const sigs = loadSignatures()
      if (sigs.length === 0) throw new ToolError('No saved signature. Ask the user to create one under Werkzeuge → Unterschrift.')
      const idx = Math.round(num(it, 'signature_index', 0))
      const dataUrl = sigs[idx]
      if (!dataUrl) throw new ToolError(`signature_index ${idx} out of range (0..${sigs.length - 1}).`)
      const nat = await imageSize(dataUrl)
      const w = num(it, 'w', 140)
      const h = it['h'] !== undefined ? num(it, 'h') : (w * nat.h) / nat.w
      return { id, page, type: 'image', x, y, w, h, dataUrl }
    }
    default:
      throw new ToolError(`Unknown annotation type "${type}".`)
  }
}

async function addAnnotations(args: Args): Promise<Result> {
  const doc = await pdfDoc(requireBytes())
  const items = args['items']
  if (!Array.isArray(items) || items.length === 0) throw new ToolError('"items" must be a non-empty array.')
  const list: Annotation[] = []
  for (let i = 0; i < items.length; i++) {
    try {
      list.push(await buildAnnotation(items[i] as Args, doc.numPages))
    } catch (e) {
      throw new ToolError(`items[${i}]: ${e instanceof Error ? e.message : String(e)} (nothing was added)`)
    }
  }
  store().addAnnotations(list)
  showPage(list[0].page)
  store().setStatus(`Claude: ${list.length} Anmerkung(en) hinzugefügt`)
  return json({ added: list.map((a) => ({ id: a.id, type: a.type, page: a.page })) })
}

function compact(a: Annotation): Record<string, unknown> {
  const { dataUrl: _omit, ...rest } = a as Annotation & { dataUrl?: string }
  void _omit
  const r: Record<string, unknown> = { ...rest }
  for (const k of Object.keys(r)) if (typeof r[k] === 'number') r[k] = Math.round((r[k] as number) * 10) / 10
  if ('points' in r) r['points'] = `${(a as { points: unknown[] }).points.length} points`
  return r
}

function listAnnotations(args: Args): Result {
  requireBytes()
  const p = args['page'] === undefined ? null : num(args, 'page')
  const list = store().annotations.filter((a) => p === null || a.page === p)
  return json(list.map(compact))
}

function removeAnnotations(args: Args): Result {
  const ids = Array.isArray(args['ids']) ? (args['ids'] as unknown[]).map(String) : []
  const st = store()
  const existing = new Set(st.annotations.map((a) => a.id))
  const removed = ids.filter((id) => existing.has(id))
  removed.forEach((id) => store().removeAnnotation(id))
  store().setStatus(`Claude: ${removed.length} Anmerkung(en) entfernt`)
  return json({ removed, notFound: ids.filter((id) => !existing.has(id)) })
}

function undo(): Result {
  const st = store()
  if (st.past.length === 0) return text('Nothing to undo.')
  st.undo()
  return text('Undone.')
}

async function goToPage(args: Args): Promise<Result> {
  const doc = await pdfDoc(requireBytes())
  const p = num(args, 'page')
  await checkPage(doc, p)
  showPage(p)
  return text(`Showing page ${p}.`)
}

async function applyRedactions(): Promise<Result> {
  requireBytes()
  if (!store().annotations.some((a) => a.type === 'redact')) return text('There are no redaction marks.')
  const applied = await applyRedactionToDoc() // fragt den Nutzer (window.confirm)
  return !applied
    ? { content: [{ type: 'text', text: `Redactions were NOT applied (${store().status || 'the user declined'}).` }], isError: true }
    : text('Redactions applied. Annotations and form fields on the redacted pages were baked into the page image; annotations on other pages stay editable.')
}

async function saveDocument(args: Args): Promise<Result> {
  const st = store()
  const bytes = requireBytes()
  if (st.annotations.some((a) => a.type === 'redact')) {
    throw new ToolError('Unapplied redaction marks exist. Call apply_redactions first or remove those marks — saving now would leave the content readable.')
  }
  const out = await flattenAnnotations(bytes, st.annotations)
  // Gespeichert wird genau dieser Stand des Tabs, in dem Claude gerade arbeitet.
  const tabId = st.activeTabId
  const expect = { bytes, annotations: st.annotations }
  const base = (st.name ?? 'dokument').replace(/\.pdf$/i, '')
  const path = typeof args['path'] === 'string' ? args['path'].trim() : ''
  if (!path) {
    st.setStatus('Claude möchte speichern — bitte Ziel wählen …')
    const saved = await window.jk3da.savePdf(out, `${base}-bearbeitet.pdf`)
    if (!saved) return { content: [{ type: 'text', text: 'The user cancelled the save dialog.' }], isError: true }
    if (tabId) store().markSaved(tabId, { savePath: saved.path, expect })
    store().setStatus(`Claude: gespeichert als ${saved.name}`)
    return text(`Saved to ${saved.path}`)
  }
  const r = await window.jk3da.claude.writePdf({ path, bytes: out, overwrite: args['overwrite'] === true, originalPath: st.path })
  if (!r.ok) throw new ToolError(r.error)
  if (tabId) store().markSaved(tabId, { expect })
  store().setStatus(`Claude: gespeichert als ${r.name}`)
  return text(`Saved to ${r.path}`)
}

// ---------------------------------------------------------------- Dispatch

const TOOLS: Record<string, (a: Args) => Promise<Result> | Result> = {
  get_document_info: getDocumentInfo,
  open_document: openDocument,
  list_documents: listDocuments,
  switch_document: switchDocument,
  get_page_text: getPageText,
  render_page: renderPage,
  list_form_fields: listFormFields,
  fill_form_fields: fillFormFields,
  add_annotations: addAnnotations,
  list_annotations: listAnnotations,
  remove_annotations: removeAnnotations,
  undo,
  go_to_page: goToPage,
  apply_redactions: applyRedactions,
  save_document: saveDocument
}

export async function runClaudeTool(req: ClaudeToolRequest): Promise<ClaudeToolResponse> {
  // Aufrufe aus dem Seitenfenster richten sich nach der dort gewählten Arbeitsweise:
  // sofort ändern, vorher fragen oder nur lesen.
  if (req.panel) {
    const gate = await gateTool(req.tool, req.args ?? {})
    if (gate !== 'allow') {
      return { id: req.id, isError: true, content: [{ type: 'text', text: gate === 'read-only' ? READ_ONLY_REPLY : DECLINED_REPLY }] }
    }
  }
  const ui = useClaudeStore.getState()
  ui.begin(req.tool)
  try {
    const fn = TOOLS[req.tool]
    if (!fn) throw new ToolError(`Unknown tool "${req.tool}".`)
    const r = await fn(req.args ?? {})
    useClaudeStore.getState().end(req.tool, !r.isError, '')
    return { id: req.id, ...r }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    useClaudeStore.getState().end(req.tool, false, msg)
    return { id: req.id, isError: true, content: [{ type: 'text', text: msg }] }
  }
}

/** Verbindet den Renderer mit der Brücke im Main-Prozess. Gibt Cleanup zurück. */
export function connectClaudeBridge(): () => void {
  const api = window.jk3da?.claude
  if (!api) return () => undefined
  void api.getStatus().then((s) => useClaudeStore.getState().setStatus(s))
  const offStatus = api.onStatus((s) => useClaudeStore.getState().setStatus(s))
  // Nacheinander abarbeiten: Claude-Aktionen sollen sich nicht überholen.
  let chain: Promise<void> = Promise.resolve()
  const offReq = api.onRequest((req) => {
    chain = chain.then(async () => api.respond(await runClaudeTool(req)))
  })
  api.ready()
  return () => {
    offStatus()
    offReq()
  }
}
