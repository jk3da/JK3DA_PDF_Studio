import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent
} from 'react'
import { usePdfStore } from '../../lib/state/store'
import { CURSORS } from '../../lib/cursors'
import {
  annotationBounds,
  moveAnnotation,
  resizeAnnotation,
  FONT_CSS,
  TEXT_LINE_HEIGHT,
  TEXT_PAD,
  type Annotation,
  type ResizeHandle,
  type TextAnnotation
} from '../../lib/annotations/types'

interface Props {
  pageNumber: number
  baseWidth: number
  zoom: number
}

const NOTE_COLOR = '#ffd400'

const TOOL_CURSOR: Record<string, string> = {
  select: CURSORS.select,
  hand: CURSORS['hand-pan'],
  text: CURSORS.text,
  draw: CURSORS.freehand,
  highlight: CURSORS.highlight,
  line: CURSORS.line,
  arrow: CURSORS.arrow,
  measure: CURSORS['measure-distance'],
  measureArea: CURSORS['measure-area'],
  rectangle: CURSORS.rectangle,
  ellipse: CURSORS.ellipse,
  redact: CURSORS.redaction,
  crop: 'crosshair',
  note: CURSORS.note,
  stamp: CURSORS.stamp
}

const newId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `a-${Date.now()}-${Math.round(Math.random() * 1e6)}`

type Gesture =
  | { kind: 'move'; id: string; orig: Annotation; startX: number; startY: number }
  | { kind: 'resize'; id: string; orig: Annotation; handle: ResizeHandle; startX: number; startY: number }
  | { kind: 'box'; startX: number; startY: number }
  | { kind: 'textbox'; startX: number; startY: number }
  | { kind: 'line'; startX: number; startY: number }
  | { kind: 'draw'; points: Array<{ x: number; y: number }> }

const HANDLE_CURSOR: Record<ResizeHandle, string> = {
  nw: 'nwse-resize',
  se: 'nwse-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize',
  p1: 'move',
  p2: 'move'
}

/** Ab dieser Zugstrecke (pt) wird aus einem Klick ein aufgezogener Rahmen. */
const DRAG_MIN = 6

/** Griff-Positionen (in PDF-Punkten) für die ausgewählte Annotation. */
function handlesFor(a: Annotation): { id: ResizeHandle; x: number; y: number }[] {
  if (a.type === 'line') {
    return [
      { id: 'p1', x: a.x1, y: a.y1 },
      { id: 'p2', x: a.x2, y: a.y2 }
    ]
  }
  if (a.type === 'note' || (a.type === 'text' && a.w === undefined)) return []
  const b = annotationBounds(a)
  const corners: { id: ResizeHandle; x: number; y: number }[] = [
    { id: 'nw', x: b.x, y: b.y },
    { id: 'ne', x: b.x + b.w, y: b.y },
    { id: 'se', x: b.x + b.w, y: b.y + b.h },
    { id: 'sw', x: b.x, y: b.y + b.h }
  ]
  if (a.type === 'draw' || a.type === 'signature') return corners
  return [
    ...corners,
    { id: 'n', x: b.x + b.w / 2, y: b.y },
    { id: 'e', x: b.x + b.w, y: b.y + b.h / 2 },
    { id: 's', x: b.x + b.w / 2, y: b.y + b.h },
    { id: 'w', x: b.x, y: b.y + b.h / 2 }
  ]
}

/** Eck-Griff mit festem Seitenverhältnis: dx/dy so anpassen, dass w:h bleibt. */
function keepAspect(handle: ResizeHandle, b: { w: number; h: number }, dx: number, dy: number): { dx: number; dy: number } {
  if (!['nw', 'ne', 'se', 'sw'].includes(handle) || b.w <= 0 || b.h <= 0) return { dx, dy }
  const sx = handle.includes('w') ? -1 : 1
  const sy = handle.includes('n') ? -1 : 1
  const scale = Math.max((b.w + sx * dx) / b.w, (b.h + sy * dy) / b.h)
  return { dx: sx * (b.w * scale - b.w), dy: sy * (b.h * scale - b.h) }
}

/** Linie mit Shift auf 0/45/90°-Schritte einrasten. */
function snap45(x0: number, y0: number, x: number, y: number): { x: number; y: number } {
  const ang = Math.round(Math.atan2(y - y0, x - x0) / (Math.PI / 4)) * (Math.PI / 4)
  const len = Math.hypot(x - x0, y - y0)
  return { x: x0 + Math.cos(ang) * len, y: y0 + Math.sin(ang) * len }
}

/** CSS für Text — Bildschirm, Editor und gespeicherte PDF sollen gleich aussehen. */
export function textStyle(a: TextAnnotation, zoom: number): CSSProperties {
  const box = a.w !== undefined
  const bw = a.borderColor ? (a.borderWidth ?? 1) : 0
  return {
    left: a.x * zoom,
    top: a.y * zoom,
    width: box ? a.w! * zoom : undefined,
    minHeight: box && a.h ? a.h * zoom : undefined,
    padding: box ? TEXT_PAD * zoom : 0,
    boxSizing: 'border-box',
    color: a.color,
    fontSize: a.fontSize * zoom,
    lineHeight: TEXT_LINE_HEIGHT,
    fontFamily: FONT_CSS[a.font ?? 'sans'],
    fontWeight: a.bold ? 700 : 400,
    fontStyle: a.italic ? 'italic' : 'normal',
    textAlign: a.align ?? 'left',
    whiteSpace: box ? 'pre-wrap' : 'pre',
    overflowWrap: 'break-word',
    background: a.fill ?? 'transparent',
    // Rahmenlinie mittig auf der Kante (wie im PDF), ohne den Textfluss zu verschieben.
    outline: bw ? `${bw * zoom}px solid ${a.borderColor}` : undefined,
    outlineOffset: bw ? `${(-bw * zoom) / 2}px` : undefined,
    opacity: a.opacity ?? 1
  }
}

export default function AnnotationLayer({ pageNumber, baseWidth, zoom }: Props): JSX.Element {
  const tool = usePdfStore((s) => s.tool)
  const textSelect = usePdfStore((s) => s.textSelect)
  const styles = usePdfStore((s) => s.styles)
  const selectedId = usePdfStore((s) => s.selectedId)
  const editingId = usePdfStore((s) => s.editingId)
  const annotations = usePdfStore((s) => s.annotations)
  const pending = usePdfStore((s) => s.pending)
  const addAnnotation = usePdfStore((s) => s.addAnnotation)
  const updateAnnotation = usePdfStore((s) => s.updateAnnotation)
  const selectAnnotation = usePdfStore((s) => s.selectAnnotation)
  const beginHistory = usePdfStore((s) => s.beginHistory)
  const setTool = usePdfStore((s) => s.setTool)
  const setPending = usePdfStore((s) => s.setPending)
  const setEditingId = usePdfStore((s) => s.setEditingId)
  const setCtxMenu = usePdfStore((s) => s.setCtxMenu)

  const layerRef = useRef<HTMLDivElement>(null)
  const gesture = useRef<Gesture | null>(null)
  const [draft, setDraft] = useState<Annotation | null>(null)
  const editorRef = useRef<HTMLTextAreaElement>(null)
  /** Für welche Annotation wurde beim Tippen schon ein Rückgängig-Schritt angelegt? */
  const historyFor = useRef<string | null>(null)

  const pageAnnos = annotations.filter((a) => a.page === pageNumber)
  const editing = editingId ? pageAnnos.find((a) => a.id === editingId) : undefined

  // Editor öffnet → fokussieren, Cursor ans Ende.
  useEffect(() => {
    const el = editorRef.current
    if (!editing || !el) return
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing?.id])

  // Textrahmen wächst beim Tippen in der Höhe mit (Breite bleibt).
  useLayoutEffect(() => {
    const el = editorRef.current
    if (!el || !editing || editing.type !== 'text' || editing.w === undefined) return
    const needed = el.offsetHeight / zoom
    if (needed > (editing.h ?? 0) + 0.5) updateAnnotation(editing.id, { h: needed })
  })

  // Esc während Ziehen/Zeichnen: Geste abbrechen (vor dem globalen Esc-Kürzel).
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const g = gesture.current
      if (e.key !== 'Escape' || !g) return
      e.stopImmediatePropagation()
      e.preventDefault()
      gesture.current = null
      setDraft(null)
      if (g.kind === 'move' || g.kind === 'resize') updateAnnotation(g.id, g.orig)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [updateAnnotation])

  const toPoints = (clientX: number, clientY: number): { x: number; y: number } => {
    const rect = layerRef.current!.getBoundingClientRect()
    return { x: (clientX - rect.left) / zoom, y: (clientY - rect.top) / zoom }
  }

  const hitTest = (x: number, y: number): Annotation | null => {
    const pad = 6
    for (let i = pageAnnos.length - 1; i >= 0; i--) {
      const b = annotationBounds(pageAnnos[i])
      if (x >= b.x - pad && x <= b.x + b.w + pad && y >= b.y - pad && y <= b.y + b.h + pad) {
        return pageAnnos[i]
      }
    }
    return null
  }

  const stampText = (): string => {
    const s = usePdfStore.getState()
    return s.stampWithDate ? `${s.stampLabel} · ${new Date().toLocaleDateString('de-DE')}` : s.stampLabel
  }

  const opt = (o: number): { opacity?: number } => (o < 1 ? { opacity: o } : {})

  const makeShape = (bx: number, by: number, bw: number, bh: number): Annotation => {
    const sh = styles.shape
    const base = { id: 'draft', page: pageNumber, x: bx, y: by, w: bw, h: bh }
    if (tool === 'stamp') return { ...base, type: 'stamp', label: stampText(), color: styles.stamp.color, ...opt(styles.stamp.opacity) }
    if (tool === 'highlight') return { ...base, type: 'highlight', color: styles.highlight.color, strokeWidth: 1, opacity: styles.highlight.opacity }
    if (tool === 'redact') return { ...base, type: 'redact', color: '#111111', strokeWidth: 1 }
    if (tool === 'crop') return { ...base, type: 'crop', color: '#3b82f6', strokeWidth: 1 }
    if (tool === 'measureArea') return { ...base, type: 'measure-area', color: sh.color, strokeWidth: sh.strokeWidth, ...opt(sh.opacity) }
    const fill = sh.fill ? { fill: sh.fill } : {}
    if (tool === 'ellipse') return { ...base, type: 'ellipse', color: sh.color, strokeWidth: sh.strokeWidth, ...opt(sh.opacity), ...fill }
    return { ...base, type: 'rect', color: sh.color, strokeWidth: sh.strokeWidth, ...opt(sh.opacity), ...fill }
  }

  const makeLine = (x1: number, y1: number, x2: number, y2: number): Annotation => ({
    id: 'draft',
    page: pageNumber,
    type: 'line',
    x1,
    y1,
    x2,
    y2,
    color: styles.line.color,
    strokeWidth: styles.line.strokeWidth,
    arrow: tool === 'arrow',
    measure: tool === 'measure',
    ...opt(styles.line.opacity)
  })

  const makeText = (x: number, y: number, w?: number, h?: number): TextAnnotation => {
    const st = styles.text
    return {
      id: newId(),
      page: pageNumber,
      type: 'text',
      x,
      y,
      text: '',
      color: st.color,
      fontSize: st.fontSize,
      ...(w !== undefined ? { w, h } : {}),
      ...(st.font !== 'sans' ? { font: st.font } : {}),
      ...(st.bold ? { bold: true } : {}),
      ...(st.italic ? { italic: true } : {}),
      ...(st.align !== 'left' ? { align: st.align } : {}),
      ...opt(st.opacity),
      ...(st.fill ? { fill: st.fill } : {}),
      ...(st.borderColor ? { borderColor: st.borderColor, borderWidth: st.borderWidth } : {})
    }
  }

  /** Bearbeiten beenden; leerer neuer Text verschwindet spurlos. */
  const endEdit = (): void => {
    const s = usePdfStore.getState()
    const id = s.editingId
    if (!id) return
    const a = s.annotations.find((x) => x.id === id)
    s.setEditingId(null)
    if (a?.type === 'text' && a.text.trim() === '') s.discardAnnotation(id)
  }

  /** Neuen Text/Notiz anlegen und sofort tippen lassen. */
  const startNewEdit = (a: Annotation): void => {
    setTool('select')
    addAnnotation(a)
    historyFor.current = a.id // addAnnotation hat den Rückgängig-Schritt schon angelegt
    selectAnnotation(a.id)
    setEditingId(a.id)
  }

  const boxFrom = (g: { startX: number; startY: number }, x: number, y: number, square: boolean): { bx: number; by: number; bw: number; bh: number } => {
    let dx = x - g.startX
    let dy = y - g.startY
    if (square) {
      const m = Math.max(Math.abs(dx), Math.abs(dy))
      dx = Math.sign(dx || 1) * m
      dy = Math.sign(dy || 1) * m
    }
    return { bx: Math.min(g.startX, g.startX + dx), by: Math.min(g.startY, g.startY + dy), bw: Math.abs(dx), bh: Math.abs(dy) }
  }

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0 || tool === 'hand') return
    // Klick neben den Editor beendet das Tippen (und wirkt danach normal weiter).
    if (usePdfStore.getState().editingId) endEdit()
    const { x, y } = toPoints(e.clientX, e.clientY)

    if (pending) {
      addAnnotation({ id: newId(), page: pageNumber, type: 'image', x: x - pending.w / 2, y: y - pending.h / 2, w: pending.w, h: pending.h, dataUrl: pending.dataUrl })
      setPending(null)
      setTool('select')
      return
    }

    layerRef.current?.setPointerCapture(e.pointerId)

    if (tool === 'select') {
      const hit = hitTest(x, y)
      selectAnnotation(hit ? hit.id : null)
      if (hit) {
        beginHistory()
        gesture.current = { kind: 'move', id: hit.id, orig: hit, startX: x, startY: y }
      }
      return
    }

    if (tool === 'text') {
      gesture.current = { kind: 'textbox', startX: x, startY: y }
      return
    }

    if (tool === 'note') {
      startNewEdit({ id: newId(), page: pageNumber, type: 'note', x, y, text: '', color: NOTE_COLOR })
      return
    }

    if (tool === 'draw') {
      gesture.current = { kind: 'draw', points: [{ x, y }] }
      return
    }

    if (tool === 'line' || tool === 'arrow' || tool === 'measure') {
      gesture.current = { kind: 'line', startX: x, startY: y }
      return
    }

    gesture.current = { kind: 'box', startX: x, startY: y }
  }

  const squareTool = tool === 'rectangle' || tool === 'ellipse' || tool === 'measureArea'

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const g = gesture.current
    if (!g) return
    let { x, y } = toPoints(e.clientX, e.clientY)

    if (g.kind === 'move') {
      let dx = x - g.startX
      let dy = y - g.startY
      // Shift beim Verschieben: nur waagerecht oder senkrecht.
      if (e.shiftKey) {
        if (Math.abs(dx) > Math.abs(dy)) dy = 0
        else dx = 0
      }
      updateAnnotation(g.id, moveAnnotation(g.orig, dx, dy))
    } else if (g.kind === 'resize') {
      let dx = x - g.startX
      let dy = y - g.startY
      const fixedRatio = e.shiftKey || g.orig.type === 'image' || g.orig.type === 'signature'
      if (fixedRatio) ({ dx, dy } = keepAspect(g.handle, annotationBounds(g.orig), dx, dy))
      if (g.orig.type === 'line' && e.shiftKey) {
        const o = g.orig
        const fixed = g.handle === 'p1' ? { x: o.x2, y: o.y2 } : { x: o.x1, y: o.y1 }
        const moving = g.handle === 'p1' ? { x: o.x1 + dx, y: o.y1 + dy } : { x: o.x2 + dx, y: o.y2 + dy }
        const p = snap45(fixed.x, fixed.y, moving.x, moving.y)
        updateAnnotation(g.id, g.handle === 'p1' ? { x1: p.x, y1: p.y } : { x2: p.x, y2: p.y })
        return
      }
      updateAnnotation(g.id, resizeAnnotation(g.orig, g.handle, dx, dy))
    } else if (g.kind === 'draw') {
      g.points.push({ x, y })
      const d = styles.draw
      setDraft({ id: 'draft', page: pageNumber, type: 'draw', points: [...g.points], color: d.color, strokeWidth: d.strokeWidth, ...opt(d.opacity) })
    } else if (g.kind === 'line') {
      if (e.shiftKey) ({ x, y } = snap45(g.startX, g.startY, x, y))
      setDraft(makeLine(g.startX, g.startY, x, y))
    } else if (g.kind === 'textbox') {
      const { bx, by, bw, bh } = boxFrom(g, x, y, false)
      if (bw < DRAG_MIN && bh < DRAG_MIN) return setDraft(null)
      setDraft({ ...makeText(bx, by, bw, bh), id: 'draft' })
    } else {
      const { bx, by, bw, bh } = boxFrom(g, x, y, e.shiftKey && squareTool)
      setDraft(makeShape(bx, by, bw, bh))
    }
  }

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const g = gesture.current
    gesture.current = null
    const layer = layerRef.current
    if (layer?.hasPointerCapture(e.pointerId)) layer.releasePointerCapture(e.pointerId)
    setDraft(null)
    if (!g) return
    let { x, y } = toPoints(e.clientX, e.clientY)

    if (g.kind === 'textbox') {
      const { bx, by, bw, bh } = boxFrom(g, x, y, false)
      const minH = styles.text.fontSize * TEXT_LINE_HEIGHT + 2 * TEXT_PAD
      // Nur geklickt → freier Text, der mitwächst; aufgezogen → Rahmen mit Umbruch.
      const a = bw < DRAG_MIN && bh < DRAG_MIN ? makeText(g.startX, g.startY) : makeText(bx, by, Math.max(24, bw), Math.max(minH, bh))
      startNewEdit(a)
    } else if (g.kind === 'box') {
      let { bx, by, bw, bh } = boxFrom(g, x, y, e.shiftKey && squareTool)
      if (tool === 'stamp' && bw < 8) {
        bw = Math.max(120, stampText().length * 8.5 + 24)
        bh = 38
        bx = g.startX
        by = g.startY
      }
      if (bw < 4 || bh < 4) return
      addAnnotation({ ...makeShape(bx, by, bw, bh), id: newId() })
    } else if (g.kind === 'line') {
      if (e.shiftKey) ({ x, y } = snap45(g.startX, g.startY, x, y))
      if (Math.hypot(x - g.startX, y - g.startY) < 4) return
      addAnnotation({ ...makeLine(g.startX, g.startY, x, y), id: newId() })
    } else if (g.kind === 'draw') {
      if (g.points.length < 2) return
      const d = styles.draw
      addAnnotation({ id: newId(), page: pageNumber, type: 'draw', points: g.points, color: d.color, strokeWidth: d.strokeWidth, ...opt(d.opacity) })
    }
  }

  const onDoubleClick = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const { x, y } = toPoints(e.clientX, e.clientY)
    const hit = hitTest(x, y)
    if (hit && (hit.type === 'text' || hit.type === 'note')) {
      selectAnnotation(hit.id)
      setEditingId(hit.id)
    }
  }

  // Resize-Griffe: stopPropagation, damit die Auswahl-Logik nicht anspringt.
  const startResize = (e: ReactPointerEvent<HTMLDivElement>, a: Annotation, handle: ResizeHandle): void => {
    if (e.button !== 0) return
    e.stopPropagation()
    const { x, y } = toPoints(e.clientX, e.clientY)
    beginHistory()
    gesture.current = { kind: 'resize', id: a.id, orig: a, handle, startX: x, startY: y }
    layerRef.current?.setPointerCapture(e.pointerId)
  }

  // Rechtsklick: Kontextmenü — auf einer Anmerkung oder (Einfügen) auf leerer Stelle.
  const onContextMenu = (e: ReactMouseEvent<HTMLDivElement>): void => {
    e.preventDefault()
    if (usePdfStore.getState().editingId) endEdit()
    const { x, y } = toPoints(e.clientX, e.clientY)
    const hit = hitTest(x, y)
    if (hit) selectAnnotation(hit.id)
    setCtxMenu({ x: e.clientX, y: e.clientY, id: hit ? hit.id : null, page: pageNumber })
  }

  const selAnno = tool === 'select' && !draft && !editing ? pageAnnos.find((a) => a.id === selectedId) : undefined
  const cursor = pending ? 'copy' : (TOOL_CURSOR[tool] ?? 'crosshair')

  return (
    <div
      ref={layerRef}
      className="absolute inset-0"
      style={{ cursor, touchAction: 'none', pointerEvents: textSelect ? 'none' : undefined }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
    >
      {pageAnnos.map((a) => (
        <AnnotationView key={a.id} a={a} zoom={zoom} selected={a.id === selectedId} hidden={a.id === editingId} />
      ))}
      {draft && <AnnotationView a={draft} zoom={zoom} selected={false} hidden={false} isDraft />}

      {selAnno &&
        handlesFor(selAnno).map((h) => (
          <div
            key={h.id}
            onPointerDown={(e) => startResize(e, selAnno, h.id)}
            className="absolute z-10 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-[2px] border-[1.5px] border-white bg-primary shadow"
            style={{ left: h.x * zoom, top: h.y * zoom, cursor: HANDLE_CURSOR[h.id] }}
          />
        ))}

      {editing?.type === 'text' && (
        <textarea
          ref={editorRef}
          data-text-editor
          value={editing.text}
          spellCheck={false}
          placeholder="Text eingeben …"
          onChange={(ev) => {
            if (historyFor.current !== editing.id) {
              beginHistory()
              historyFor.current = editing.id
            }
            updateAnnotation(editing.id, { text: ev.target.value })
          }}
          onBlur={(ev) => {
            // Fokus wandert in die Format-Leiste (Schriftgröße, Farbe …) → weiter bearbeiten.
            const to = ev.relatedTarget
            if (to instanceof Element && to.closest('[data-keep-edit]')) return
            endEdit()
          }}
          onKeyDown={(ev) => {
            const ctrl = ev.ctrlKey || ev.metaKey
            if (ev.key === 'Escape' || (ctrl && ev.key === 'Enter')) {
              ev.preventDefault()
              ev.stopPropagation()
              endEdit()
              return
            }
            if (!ctrl) return
            const k = ev.key.toLowerCase()
            const st = usePdfStore.getState()
            const toggle = (field: 'bold' | 'italic'): void => {
              const v = !(editing[field] === true)
              st.patchAnnotation(editing.id, { [field]: v || undefined } as Partial<Annotation>)
              st.setStyle('text', { [field]: v })
            }
            const align = (a: 'left' | 'center' | 'right'): void => {
              st.patchAnnotation(editing.id, { align: a === 'left' ? undefined : a } as Partial<Annotation>)
              st.setStyle('text', { align: a })
            }
            const map: Record<string, () => void> = {
              b: () => toggle('bold'),
              i: () => toggle('italic'),
              l: () => align('left'),
              e: () => align('center'),
              r: () => align('right')
            }
            if (map[k]) {
              ev.preventDefault()
              map[k]()
            }
          }}
          onPointerDown={(ev) => ev.stopPropagation()}
          onContextMenu={(ev) => ev.stopPropagation()}
          className="absolute z-20 resize-none overflow-hidden placeholder:text-black/35"
          style={
            {
              ...textStyle(editing, zoom),
              opacity: Math.max(0.35, editing.opacity ?? 1),
              minWidth: editing.w === undefined ? 4 * editing.fontSize * zoom : undefined,
              fieldSizing: 'content',
              border: 'none',
              borderRadius: 0,
              boxShadow: '0 0 0 1px rgba(59,130,246,0.9)',
              caretColor: editing.color === '#ffffff' ? '#3b82f6' : undefined
            } as CSSProperties
          }
        />
      )}

      {editing?.type === 'note' && (
        <textarea
          ref={editorRef}
          data-text-editor
          value={editing.text}
          placeholder="Notiz …"
          onChange={(ev) => {
            if (historyFor.current !== editing.id) {
              beginHistory()
              historyFor.current = editing.id
            }
            updateAnnotation(editing.id, { text: ev.target.value })
          }}
          onBlur={(ev) => {
            const to = ev.relatedTarget
            if (to instanceof Element && to.closest('[data-keep-edit]')) return
            endEdit()
          }}
          onKeyDown={(ev) => {
            if (ev.key === 'Escape' || ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter')) {
              ev.preventDefault()
              ev.stopPropagation()
              endEdit()
            }
          }}
          onPointerDown={(ev) => ev.stopPropagation()}
          className="absolute z-20 resize-none rounded border border-primary bg-[#fff8d6] p-1.5 text-black shadow-lg outline-none"
          style={{
            left: editing.x * zoom,
            top: (editing.y + 26) * zoom,
            width: Math.max(160, baseWidth * 0.35) * zoom,
            minHeight: 60,
            fontSize: 12 * zoom,
            lineHeight: 1.25
          }}
        />
      )}
    </div>
  )
}

interface ViewProps {
  a: Annotation
  zoom: number
  selected: boolean
  hidden: boolean
  isDraft?: boolean
}

function AnnotationView({ a, zoom, selected, hidden, isDraft }: ViewProps): JSX.Element | null {
  if (hidden) return null
  const ring = selected ? { outline: '1.5px dashed #3b82f6', outlineOffset: 2 } : undefined
  const box = (x: { x: number; y: number; w: number; h: number }): CSSProperties => ({
    left: x.x * zoom,
    top: x.y * zoom,
    width: x.w * zoom,
    height: x.h * zoom
  })

  switch (a.type) {
    case 'highlight':
      return <div className="absolute" style={{ ...box(a), background: a.color, opacity: a.opacity ?? 0.35, ...ring }} />
    case 'rect':
      return <div className="absolute" style={{ ...box(a), border: `${a.strokeWidth * zoom}px solid ${a.color}`, background: a.fill, opacity: a.opacity ?? 1, ...ring }} />
    case 'ellipse':
      return <div className="absolute" style={{ ...box(a), border: `${a.strokeWidth * zoom}px solid ${a.color}`, background: a.fill, borderRadius: '50%', opacity: a.opacity ?? 1, ...ring }} />
    case 'redact':
      return <div className="absolute" style={{ ...box(a), background: 'rgba(10,10,10,0.82)', border: '1.5px solid #e11d2a', ...ring }} title="Schwärzung (anwenden macht Inhalt unwiderruflich unlesbar)" />
    case 'crop':
      return <div className="absolute" style={{ ...box(a), border: '1.5px dashed #3b82f6', background: 'rgba(59,130,246,0.08)', ...ring }} title="Zuschneiden — in der Toolbar anwenden" />
    case 'measure-area': {
      const areaMm = Math.round((a.w / 72) * 25.4 * ((a.h / 72) * 25.4))
      const periMm = Math.round(2 * (((a.w + a.h) / 72) * 25.4))
      return (
        <div className="absolute" style={{ ...box(a), border: `${a.strokeWidth * zoom}px dashed ${a.color}`, opacity: a.opacity ?? 1, ...ring }}>
          <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded bg-black/70 px-1.5 py-0.5 text-[10px] text-white">
            {areaMm} mm² · {periMm} mm
          </div>
        </div>
      )
    }
    case 'stamp':
      return (
        <div className="absolute flex items-center justify-center font-bold uppercase tracking-wide" style={{ ...box(a), border: `2px solid ${a.color}`, color: a.color, background: `${a.color}14`, fontSize: Math.min(a.h * 0.45, 18) * zoom, opacity: a.opacity ?? 1, ...ring }}>
          {a.label}
        </div>
      )
    case 'text': {
      const empty = a.text === ''
      if (isDraft) {
        // Beim Aufziehen: gestrichelter Rahmen zeigt die künftige Textbox.
        return <div className="pointer-events-none absolute border border-dashed border-primary bg-primary/5" style={box({ x: a.x, y: a.y, w: a.w ?? 0, h: a.h ?? 0 })} />
      }
      return (
        <div className="absolute" style={{ ...textStyle(a, zoom), ...(selected ? { boxShadow: '0 0 0 1.5px #3b82f6' } : {}) }}>
          {empty ? (
            // Leerer Text (z. B. aus älterer Version): sichtbar halten, damit man ihn findet/löscht.
            <span className="rounded-sm border border-dashed border-primary/60 px-1 text-[11px] text-primary/70" style={{ fontFamily: 'inherit' }}>
              leer
            </span>
          ) : (
            a.text
          )}
        </div>
      )
    }
    case 'note':
      return (
        <div className="absolute grid place-items-center font-bold text-[#1b1f24]" style={{ left: a.x * zoom, top: a.y * zoom, width: 24 * zoom, height: 24 * zoom, background: '#f59e0b', borderRadius: `${6 * zoom}px ${6 * zoom}px ${6 * zoom}px ${2 * zoom}px`, ...ring }} title={a.text}>
          <span style={{ fontSize: 13 * zoom }}>!</span>
        </div>
      )
    case 'image':
      return <img src={a.dataUrl} alt="" draggable={false} className="absolute select-none" style={{ ...box(a), opacity: a.opacity ?? 1, ...ring }} />
    case 'line': {
      const b = annotationBounds(a)
      const arrowHead = (): JSX.Element | null => {
        if (!a.arrow) return null
        const ang = Math.atan2(a.y2 - a.y1, a.x2 - a.x1)
        const len = 10 + a.strokeWidth * 2
        const h1 = ang - Math.PI / 6
        const h2 = ang + Math.PI / 6
        const p1 = `${(a.x2 - len * Math.cos(h1)) * zoom},${(a.y2 - len * Math.sin(h1)) * zoom}`
        const p2 = `${(a.x2 - len * Math.cos(h2)) * zoom},${(a.y2 - len * Math.sin(h2)) * zoom}`
        return <polyline points={`${p1} ${a.x2 * zoom},${a.y2 * zoom} ${p2}`} fill="none" stroke={a.color} strokeWidth={a.strokeWidth * zoom} strokeLinecap="round" strokeLinejoin="round" />
      }
      const mx = ((a.x1 + a.x2) / 2) * zoom
      const my = ((a.y1 + a.y2) / 2) * zoom
      const mmLen = Math.round((Math.hypot(a.x2 - a.x1, a.y2 - a.y1) / 72) * 25.4)
      return (
        <svg className="pointer-events-none absolute inset-0 overflow-visible" style={{ opacity: a.opacity ?? 1 }}>
          {/* Eine Gruppe mit gemeinsamer Deckkraft: Linie + Spitze überlagern sich nicht dunkler */}
          <line x1={a.x1 * zoom} y1={a.y1 * zoom} x2={a.x2 * zoom} y2={a.y2 * zoom} stroke={a.color} strokeWidth={a.strokeWidth * zoom} strokeLinecap="round" />
          {arrowHead()}
          {a.measure && (
            <text x={mx} y={my - 5} textAnchor="middle" fontSize={11} fill={a.color} stroke="#fff" strokeWidth={3} style={{ paintOrder: 'stroke', fontWeight: 600 }}>
              {mmLen} mm
            </text>
          )}
          {selected && <rect x={b.x * zoom - 3} y={b.y * zoom - 3} width={b.w * zoom + 6} height={b.h * zoom + 6} fill="none" stroke="#3b82f6" strokeWidth={1} strokeDasharray="4 3" />}
        </svg>
      )
    }
    case 'draw':
    case 'signature': {
      const b = annotationBounds(a)
      const pts = a.points.map((p) => `${p.x * zoom},${p.y * zoom}`).join(' ')
      return (
        <svg className="pointer-events-none absolute inset-0 overflow-visible" style={{ opacity: a.opacity ?? 1 }}>
          <polyline points={pts} fill="none" stroke={a.color} strokeWidth={a.strokeWidth * zoom} strokeLinecap="round" strokeLinejoin="round" />
          {selected && <rect x={b.x * zoom} y={b.y * zoom} width={b.w * zoom} height={b.h * zoom} fill="none" stroke="#3b82f6" strokeWidth={1} strokeDasharray="4 3" />}
        </svg>
      )
    }
  }
}
