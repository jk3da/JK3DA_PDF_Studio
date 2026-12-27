import { useEffect, useRef, useState } from 'react'
import { Icon } from '../ui/icons'
import { usePdfStore } from '../../lib/state/store'
import ClaudeChat from './ClaudeChat'
import { annotationBounds, moveAnnotation, type Annotation } from '../../lib/annotations/types'
import { STYLE_FIELDS, styleKindForAnnotation, styleOf, toAnnotationPatch, type ToolStyle } from '../../lib/annotations/styles'
import { runAnnoAction } from '../../lib/annotations/actions'
import ColorPicker from './ColorPicker'

function meta(a: Annotation): { icon: string; label: string } {
  switch (a.type) {
    case 'rect': return { icon: 'rectangle', label: 'Rechteck-Anmerkung' }
    case 'ellipse': return { icon: 'ellipse', label: 'Ellipse' }
    case 'line': return a.arrow ? { icon: 'arrow', label: 'Pfeil' } : { icon: 'line', label: 'Linie' }
    case 'highlight': return { icon: 'highlight', label: 'Markierung' }
    case 'redact': return { icon: 'redaction', label: 'Schwärzung' }
    case 'crop': return { icon: 'crop', label: 'Zuschneiden' }
    case 'measure-area': return { icon: 'measure-area', label: 'Fläche' }
    case 'text': return { icon: 'text', label: 'Text' }
    case 'note': return { icon: 'note', label: 'Notiz' }
    case 'draw':
    case 'signature': return { icon: 'freehand', label: 'Freihand' }
    case 'stamp': return { icon: 'stamp', label: 'Stempel' }
    case 'image': return { icon: 'insert-image', label: 'Bild / Signatur' }
  }
}

// Breite des Claude-Fensters: verstellbar und pro Nutzer gemerkt.
const WIDTH_KEY = 'jk3da.claude.width'
const WIDTH_DEFAULT = 400
const WIDTH_MIN = 320
const maxWidth = (): number => Math.max(WIDTH_MIN, Math.min(900, window.innerWidth - 520))
const clampWidth = (w: number): number => Math.round(Math.min(maxWidth(), Math.max(WIDTH_MIN, w)))
function storedWidth(): number {
  try {
    const w = Number(localStorage.getItem(WIDTH_KEY))
    return Number.isFinite(w) && w > 0 ? clampWidth(w) : WIDTH_DEFAULT
  } catch {
    return WIDTH_DEFAULT
  }
}

/** Griff am linken Rand: ziehen ändert die Breite, Doppelklick stellt zurück. */
function ResizeGrip({ width, onChange }: { width: number; onChange: (w: number, done: boolean) => void }): JSX.Element {
  const drag = useRef<{ x: number; w: number } | null>(null)
  return (
    <div
      data-testid="claude-resize"
      role="separator"
      aria-orientation="vertical"
      aria-label="Breite des Claude-Fensters"
      aria-valuenow={width}
      tabIndex={0}
      title="Ziehen: Breite ändern · Doppelklick: Standardbreite"
      onPointerDown={(e) => {
        e.preventDefault()
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = { x: e.clientX, w: width }
      }}
      onPointerMove={(e) => {
        if (drag.current) onChange(drag.current.w + (drag.current.x - e.clientX), false)
      }}
      onPointerUp={(e) => {
        if (!drag.current) return
        onChange(drag.current.w + (drag.current.x - e.clientX), true)
        drag.current = null
      }}
      onPointerCancel={() => {
        drag.current = null
      }}
      onDoubleClick={() => onChange(WIDTH_DEFAULT, true)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') onChange(width + 24, true)
        if (e.key === 'ArrowRight') onChange(width - 24, true)
      }}
      className="absolute -left-[3px] top-0 z-20 h-full w-[6px] cursor-col-resize outline-none hover:bg-primary/50 focus-visible:bg-primary/60 active:bg-primary/70"
    />
  )
}

export default function PropertiesPanel(): JSX.Element {
  const [claudeWidth, setClaudeWidth] = useState(storedWidth)
  const resize = (w: number, done: boolean): void => {
    const v = clampWidth(w)
    setClaudeWidth(v)
    if (!done) return
    try {
      localStorage.setItem(WIDTH_KEY, String(v))
    } catch {
      /* gilt dann nur für diese Sitzung */
    }
  }
  // Wird das Programmfenster schmaler, darf das Seitenfenster das Dokument nicht verdrängen.
  useEffect(() => {
    const fit = (): void => setClaudeWidth((w) => clampWidth(w))
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [])

  const rightTab = usePdfStore((s) => s.rightTab)
  const setRightTab = usePdfStore((s) => s.setRightTab)
  const annotations = usePdfStore((s) => s.annotations)
  const selectedId = usePdfStore((s) => s.selectedId)
  const patchAnnotation = usePdfStore((s) => s.patchAnnotation)
  const selectAnnotation = usePdfStore((s) => s.selectAnnotation)
  const setCtxMenu = usePdfStore((s) => s.setCtxMenu)

  const sel = annotations.find((a) => a.id === selectedId) ?? null

  const tabs: { id: 'properties' | 'comments' | 'claude'; label: string; icon: string }[] = [
    { id: 'properties', label: 'Eigenschaften', icon: 'settings' },
    { id: 'comments', label: 'Kommentare', icon: 'note' },
    { id: 'claude', label: 'Claude', icon: 'callout' }
  ]

  return (
    <aside
      data-testid="right-panel"
      className="relative flex shrink-0 flex-col border-l border-chrome-600 bg-chrome-800"
      style={{ width: rightTab === 'claude' ? claudeWidth : 296 }}
    >
      {rightTab === 'claude' && <ResizeGrip width={claudeWidth} onChange={resize} />}
      <div data-testid="right-tabs" className="flex h-[38px] items-center gap-0.5 whitespace-nowrap border-b border-chrome-600 px-1.5">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setRightTab(t.id)}
            className={`flex h-[37px] min-w-0 items-center gap-1.5 border-b-2 px-2 text-ui font-semibold ${
              rightTab === t.id ? 'border-primary text-ink' : 'border-transparent text-ink-muted hover:text-ink'
            }`}
          >
            {(rightTab === 'claude' || rightTab === t.id) && <Icon name={t.icon} size={16} />} {t.label}
          </button>
        ))}
      </div>

      {rightTab === 'properties' && (
        <div className="flex-1 overflow-y-auto p-3.5">
          {!sel && <p className="text-ui text-ink-muted">Keine Auswahl. Wähle eine Anmerkung mit dem Auswählen-Werkzeug.</p>}
          {sel && <PropsForm sel={sel} update={patchAnnotation} />}
        </div>
      )}

      {rightTab === 'claude' && <ClaudeChat />}

      {rightTab === 'comments' && (
        <div className="flex-1 overflow-y-auto p-3">
          {annotations.filter((a) => a.type === 'text' || a.type === 'note').length === 0 && (
            <p className="text-ui text-ink-muted">Keine Kommentare.</p>
          )}
          <div className="flex flex-col gap-2.5">
            {annotations
              .filter((a): a is Extract<Annotation, { type: 'text' | 'note' }> => a.type === 'text' || a.type === 'note')
              .map((c) => (
                <div
                  key={c.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => selectAnnotation(c.id)}
                  onDoubleClick={() => runAnnoAction('edit', c.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') runAnnoAction('edit', c.id)
                    if (e.key === 'Delete') runAnnoAction('delete', c.id)
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    selectAnnotation(c.id)
                    setCtxMenu({ x: e.clientX, y: e.clientY, id: c.id })
                  }}
                  title="Doppelklick: bearbeiten · Rechtsklick: Menü"
                  className={`group cursor-pointer rounded-panel border p-2.5 text-left outline-none focus-visible:border-primary ${selectedId === c.id ? 'border-primary bg-chrome-700' : 'border-chrome-600 bg-chrome-700/60 hover:border-chrome-500'}`}
                >
                  <div className="mb-1.5 flex items-center gap-2">
                    <span className="grid h-6 w-6 place-items-center rounded-full bg-primary text-[11px] font-bold text-white">Ich</span>
                    <span className="flex-1 text-ui-sm font-semibold text-ink">Ich</span>
                    <span className="inline-flex items-center gap-1 text-[10.5px] text-warning"><Icon name={c.type === 'note' ? 'note' : 'text'} size={13} />{c.type === 'note' ? 'Notiz' : 'Text'} · S. {c.page}</span>
                    <button
                      type="button"
                      title="Löschen"
                      onClick={(e) => {
                        e.stopPropagation()
                        runAnnoAction('delete', c.id)
                      }}
                      className="grid h-6 w-6 place-items-center rounded-control text-ink-muted opacity-0 hover:bg-chrome-600 hover:text-danger group-hover:opacity-100"
                    >
                      <Icon name="delete" size={14} />
                    </button>
                  </div>
                  <div className="whitespace-pre-wrap text-[12.5px] leading-relaxed text-[#c8ccd2]">{c.text || <span className="text-ink-muted">(leer)</span>}</div>
                </div>
              ))}
          </div>
        </div>
      )}
    </aside>
  )
}

function PropsForm({ sel, update }: { sel: Annotation; update: (id: string, p: Partial<Annotation>) => void }): JSX.Element {
  const m = meta(sel)
  const b = annotationBounds(sel)
  const hasWH = 'w' in sel && sel.w !== undefined
  const kind = styleKindForAnnotation(sel)
  const styles = usePdfStore((s) => s.styles)
  const setStyle = usePdfStore((s) => s.setStyle)
  const cur = styleOf(sel, styles[kind])
  const fields = STYLE_FIELDS[kind]
  const apply = (patch: Partial<ToolStyle>): void => {
    setStyle(kind, patch)
    update(sel.id, toAnnotationPatch(kind, patch))
  }

  const setX = (x: number): void => update(sel.id, moveAnnotation(sel, x - b.x, 0))
  const setY = (y: number): void => update(sel.id, moveAnnotation(sel, 0, y - b.y))

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2 text-ui text-ink">
        <span className="grid h-[26px] w-[26px] place-items-center rounded-control bg-danger/15 text-danger"><Icon name={m.icon} size={15} /></span>
        {m.label}
      </div>

      <div>
        <SectionTitle>Geometrie</SectionTitle>
        <div className="grid grid-cols-2 gap-2">
          <NumField label="X" value={Math.round(b.x)} onChange={setX} />
          <NumField label="Y" value={Math.round(b.y)} onChange={setY} />
          <NumField label="Breite" value={Math.round(b.w)} disabled={!hasWH} onChange={(w) => update(sel.id, { w } as Partial<Annotation>)} />
          <NumField label="Höhe" value={Math.round(b.h)} disabled={!hasWH} onChange={(h) => update(sel.id, { h } as Partial<Annotation>)} />
        </div>
      </div>

      <div>
        <SectionTitle>Darstellung</SectionTitle>
        <div className="flex flex-col gap-2.5">
          {fields.length === 0 && <p className="text-ui-sm text-ink-muted">Keine Darstellungs-Optionen.</p>}
          {fields.includes('color') && (
            <Row label={kind === 'text' ? 'Schriftfarbe' : kind === 'shape' ? 'Konturfarbe' : 'Farbe'}>
              <ColorPicker title={kind === 'text' ? 'Schriftfarbe' : kind === 'shape' ? 'Konturfarbe' : 'Farbe'} align="right" value={cur.color} onChange={(c) => c && apply({ color: c })} />
            </Row>
          )}
          {fields.includes('fill') && (
            <Row label={kind === 'text' ? 'Hintergrund' : 'Füllfarbe'}>
              <ColorPicker title={kind === 'text' ? 'Hintergrund' : 'Füllfarbe'} align="right" allowNone value={cur.fill} onChange={(c) => apply({ fill: c })} />
            </Row>
          )}
          {fields.includes('borderColor') && (
            <Row label="Rahmenlinie">
              <ColorPicker title="Rahmenlinie" align="right" allowNone value={cur.borderColor} onChange={(c) => apply({ borderColor: c })} />
            </Row>
          )}
          {fields.includes('strokeWidth') && (
            <Row label={kind === 'shape' ? 'Konturstärke' : 'Linienstärke'}>
              <input
                type="number"
                min={0.25}
                max={40}
                step={0.5}
                value={cur.strokeWidth}
                onChange={(e) => Number(e.target.value) > 0 && apply({ strokeWidth: Number(e.target.value) })}
                className="h-7 w-[72px] rounded-control border border-chrome-600 bg-chrome-700 px-2 text-right text-ui text-ink outline-none focus:border-primary"
              />
            </Row>
          )}
          {fields.includes('fontSize') && (
            <Row label="Schriftgröße">
              <input
                type="number"
                min={4}
                max={200}
                value={cur.fontSize}
                onChange={(e) => Number(e.target.value) >= 4 && apply({ fontSize: Number(e.target.value) })}
                className="h-7 w-[72px] rounded-control border border-chrome-600 bg-chrome-700 px-2 text-right text-ui text-ink outline-none focus:border-primary"
              />
            </Row>
          )}
          {fields.includes('opacity') && (
            <div>
              <div className="mb-1.5 flex justify-between text-ui text-[#c8ccd2]"><span>Deckkraft</span><span className="tabular-nums text-[#9aa3af]">{Math.round(cur.opacity * 100)}%</span></div>
              <input type="range" min={5} max={100} value={Math.round(cur.opacity * 100)} onChange={(e) => apply({ opacity: Number(e.target.value) / 100 })} className="w-full accent-primary" />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function Row({ label, children }: { label: string; children: JSX.Element }): JSX.Element {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-ui text-[#c8ccd2]">{label}</span>
      {children}
    </div>
  )
}

function SectionTitle({ children }: { children: string }): JSX.Element {
  return <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">{children}</div>
}

function NumField({ label, value, onChange, disabled }: { label: string; value: number; onChange: (n: number) => void; disabled?: boolean }): JSX.Element {
  return (
    <label className="text-ui-sm text-[#9aa3af]">
      {label}
      <input
        type="number"
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        className="mt-1 h-[34px] w-full rounded-control border border-chrome-600 bg-chrome-700 px-2 text-ui text-ink outline-none focus:border-primary disabled:opacity-40"
      />
    </label>
  )
}
