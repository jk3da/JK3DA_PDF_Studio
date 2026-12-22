import { useEffect, useRef, useState } from 'react'
import { Icon } from '../ui/icons'
import { usePdfStore } from '../../lib/state/store'
import ColorPicker, { keepFocus } from './ColorPicker'
import {
  STYLE_FIELDS,
  styleKindForAnnotation,
  styleKindForTool,
  styleOf,
  toAnnotationPatch,
  type ToolStyle
} from '../../lib/annotations/styles'
import type { FontFamily, TextAlign } from '../../lib/annotations/types'

const WIDTHS = [0.5, 1, 2, 3, 5, 8, 12]
const SIZES = [6, 8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 60, 72]
const STAMP_PRESETS = ['GENEHMIGT', 'ABGELEHNT', 'ENTWURF', 'VERTRAULICH', 'BEZAHLT', 'ERLEDIGT', 'KOPIE']
const FONTS: { id: FontFamily; label: string; css: string }[] = [
  { id: 'sans', label: 'Helvetica / Arial', css: 'Arial, sans-serif' },
  { id: 'serif', label: 'Times', css: '"Times New Roman", serif' },
  { id: 'mono', label: 'Courier', css: '"Courier New", monospace' }
]

const COLOR_TITLE: Record<string, { title: string; icon: string }> = {
  text: { title: 'Schriftfarbe', icon: 'text' },
  shape: { title: 'Konturfarbe', icon: 'stroke-color' },
  line: { title: 'Linienfarbe', icon: 'stroke-color' },
  draw: { title: 'Stiftfarbe', icon: 'freehand' },
  highlight: { title: 'Markierfarbe', icon: 'highlight' },
  stamp: { title: 'Stempelfarbe', icon: 'stamp' }
}

/** Nach Auswahl in einer Liste zurück ins Textfeld, damit man weitertippen kann. */
function refocusEditor(): void {
  if (!usePdfStore.getState().editingId) return
  setTimeout(() => document.querySelector<HTMLTextAreaElement>('[data-text-editor]')?.focus(), 0)
}

export default function FormatBar(): JSX.Element {
  const tool = usePdfStore((s) => s.tool)
  const styles = usePdfStore((s) => s.styles)
  const setStyle = usePdfStore((s) => s.setStyle)
  const patchAnnotation = usePdfStore((s) => s.patchAnnotation)
  const sel = usePdfStore((s) => s.annotations.find((a) => a.id === (s.editingId ?? s.selectedId)))
  const stampLabel = usePdfStore((s) => s.stampLabel)
  const setStampLabel = usePdfStore((s) => s.setStampLabel)
  const stampWithDate = usePdfStore((s) => s.stampWithDate)
  const setStampWithDate = usePdfStore((s) => s.setStampWithDate)
  const removeAnnotation = usePdfStore((s) => s.removeAnnotation)
  const duplicateAnnotation = usePdfStore((s) => s.duplicateAnnotation)
  const bringToFront = usePdfStore((s) => s.bringToFront)
  const sendToBack = usePdfStore((s) => s.sendToBack)

  const kind = sel ? styleKindForAnnotation(sel) : styleKindForTool(tool)
  const defaults = styles[kind]
  const cur: ToolStyle = sel ? styleOf(sel, defaults) : defaults
  const has = (f: keyof ToolStyle): boolean => STYLE_FIELDS[kind].includes(f)

  /** Wirkt auf die Auswahl (mit Rückgängig) und merkt es als Vorgabe fürs Werkzeug. */
  const apply = (patch: Partial<ToolStyle>): void => {
    setStyle(kind, patch)
    if (sel) patchAnnotation(sel.id, toAnnotationPatch(kind, patch))
  }

  const stampCtx = tool === 'stamp' || sel?.type === 'stamp'
  const applyStampLabel = (v: string): void => {
    setStampLabel(v)
    if (sel?.type === 'stamp') patchAnnotation(sel.id, { label: v })
  }
  const curLabel = sel?.type === 'stamp' ? sel.label : stampLabel
  const ct = COLOR_TITLE[kind]

  return (
    <div data-keep-edit className="flex min-h-[42px] shrink-0 flex-wrap items-center gap-1.5 border-b border-chrome-900 bg-chrome-700 px-2 py-1">
      <span className="pr-0.5 text-ui-sm font-semibold text-ink-muted">FORMAT</span>
      {!sel && !stampCtx && STYLE_FIELDS[kind].length === 0 && (
        <span className="text-ui-sm text-ink-muted">Werkzeug wählen oder Anmerkung anklicken, um Farbe, Stärke, Deckkraft und Schrift einzustellen.</span>
      )}

      {stampCtx && (
        <>
          <span className="text-ink"><Icon name="stamp" size={17} /></span>
          <select
            value={STAMP_PRESETS.includes(curLabel) ? curLabel : '__custom'}
            onChange={(e) => {
              if (e.target.value !== '__custom') applyStampLabel(e.target.value)
            }}
            className="h-7 rounded-control border border-chrome-600 bg-chrome-800 px-1.5 text-ui-sm text-ink outline-none"
          >
            {STAMP_PRESETS.map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
            <option value="__custom">Eigener Text…</option>
          </select>
          <input
            value={curLabel}
            onChange={(e) => applyStampLabel(e.target.value)}
            placeholder="Stempeltext"
            className="h-7 w-[150px] rounded-control border border-chrome-600 bg-chrome-800 px-2 text-ui-sm text-ink outline-none focus:border-primary"
          />
          <label className="flex items-center gap-1.5 text-ui-sm text-[#c8ccd2]">
            <input type="checkbox" checked={stampWithDate} onChange={(e) => setStampWithDate(e.target.checked)} className="h-3.5 w-3.5 accent-primary" />
            Datum
          </label>
          <Divider />
        </>
      )}

      {kind === 'text' && (
        <>
          <select
            title="Schriftart"
            value={cur.font}
            onChange={(e) => {
              apply({ font: e.target.value as FontFamily })
              refocusEditor()
            }}
            className="h-7 rounded-control border border-chrome-600 bg-chrome-800 px-1.5 text-ui-sm text-ink outline-none"
          >
            {FONTS.map((f) => (
              <option key={f.id} value={f.id} style={{ fontFamily: f.css }}>{f.label}</option>
            ))}
          </select>
          <select
            title="Schriftgröße"
            value={cur.fontSize}
            onChange={(e) => {
              apply({ fontSize: Number(e.target.value) })
              refocusEditor()
            }}
            className="h-7 w-[58px] rounded-control border border-chrome-600 bg-chrome-800 px-1.5 text-ui-sm text-ink outline-none"
          >
            {[...new Set([...SIZES, cur.fontSize])].sort((a, b) => a - b).map((n) => (
              <option key={n} value={n}>{n}</option>
            ))}
          </select>
          <Toggle icon="bold" title="Fett (Strg+B)" active={cur.bold} onClick={() => apply({ bold: !cur.bold })} />
          <Toggle icon="italic" title="Kursiv (Strg+I)" active={cur.italic} onClick={() => apply({ italic: !cur.italic })} />
          <div className="inline-flex gap-0.5 rounded-control border border-chrome-600 bg-chrome-800 p-0.5">
            {(['left', 'center', 'right'] as TextAlign[]).map((a) => (
              <Toggle
                key={a}
                small
                icon={`align-${a}`}
                title={{ left: 'Linksbündig (Strg+L)', center: 'Zentriert (Strg+E)', right: 'Rechtsbündig (Strg+R)' }[a]}
                active={cur.align === a}
                onClick={() => apply({ align: a })}
              />
            ))}
          </div>
          <Divider />
        </>
      )}

      {has('color') && ct && <ColorPicker title={ct.title} icon={ct.icon} value={cur.color} onChange={(c) => c && apply({ color: c })} />}

      {has('strokeWidth') && (
        <WidthPicker title={kind === 'shape' ? 'Konturstärke' : 'Linienstärke'} value={cur.strokeWidth} onChange={(w) => apply({ strokeWidth: w })} />
      )}

      {has('fill') && (
        <ColorPicker
          title={kind === 'text' ? 'Hintergrund' : 'Füllfarbe'}
          icon="fill-color"
          allowNone
          value={cur.fill}
          onChange={(c) => apply({ fill: c })}
        />
      )}

      {has('borderColor') && (
        <>
          <ColorPicker title="Rahmenlinie" icon="rectangle" allowNone value={cur.borderColor} onChange={(c) => apply({ borderColor: c })} />
          {cur.borderColor && <WidthPicker title="Rahmenstärke" value={cur.borderWidth} onChange={(w) => apply({ borderWidth: w })} />}
        </>
      )}

      {has('opacity') && (
        <>
          <Divider />
          <span title="Deckkraft" className="text-ink"><Icon name="opacity" size={17} /></span>
          <input
            type="range"
            title="Deckkraft"
            min={5}
            max={100}
            value={Math.round(cur.opacity * 100)}
            onChange={(e) => apply({ opacity: Number(e.target.value) / 100 })}
            onPointerUp={refocusEditor}
            className="w-24 accent-primary"
          />
          <span className="w-9 text-ui-sm tabular-nums text-[#9aa3af]">{Math.round(cur.opacity * 100)}%</span>
        </>
      )}

      {sel && (
        <>
          <Divider />
          <IconBtn icon="bring-front" title="In den Vordergrund (Strg+Umschalt+↑)" onClick={() => bringToFront(sel.id)} />
          <IconBtn icon="send-back" title="In den Hintergrund (Strg+Umschalt+↓)" onClick={() => sendToBack(sel.id)} />
          <IconBtn icon="duplicate" title="Duplizieren (Strg+D)" onClick={() => duplicateAnnotation(sel.id)} />
          <IconBtn icon="delete" title="Löschen (Entf)" danger onClick={() => removeAnnotation(sel.id)} />
        </>
      )}
    </div>
  )
}

function IconBtn({ icon, title, onClick, danger }: { icon: string; title: string; onClick: () => void; danger?: boolean }): JSX.Element {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onMouseDown={keepFocus}
      onClick={onClick}
      className={`grid h-7 w-7 place-items-center rounded-control hover:bg-chrome-600 ${danger ? 'text-danger' : 'text-ink'}`}
    >
      <Icon name={icon} size={17} />
    </button>
  )
}

function Toggle({ icon, title, active, onClick, small }: { icon: string; title: string; active: boolean; onClick: () => void; small?: boolean }): JSX.Element {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={active}
      onMouseDown={keepFocus}
      onClick={onClick}
      className={`grid ${small ? 'h-6 w-[26px]' : 'h-7 w-7'} place-items-center rounded-control ${active ? 'bg-primary/25 text-primary' : 'text-ink hover:bg-chrome-600'}`}
    >
      <Icon name={icon} size={small ? 16 : 17} />
    </button>
  )
}

function WidthPicker({ title, value, onChange }: { title: string; value: number; onChange: (w: number) => void }): JSX.Element {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        title={title}
        onMouseDown={keepFocus}
        onClick={() => setOpen((o) => !o)}
        className={`flex h-7 items-center gap-1.5 rounded-control border px-1.5 text-ink ${open ? 'border-primary bg-chrome-600' : 'border-chrome-600 bg-chrome-800 hover:bg-chrome-600'}`}
      >
        <Icon name="stroke-width" size={15} />
        <span className="text-ui-sm tabular-nums">{value.toString().replace('.', ',')} pt</span>
        <Icon name="field-dropdown" size={12} />
      </button>
      {open && (
        <div className="absolute left-0 top-9 z-50 flex w-[120px] flex-col gap-0.5 rounded-panel border border-chrome-600 bg-chrome-700 p-1.5 shadow-menu" onMouseDown={keepFocus}>
          <div className="px-1.5 pb-1 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">{title}</div>
          {WIDTHS.map((w) => (
            <button
              key={w}
              type="button"
              onClick={() => {
                onChange(w)
                setOpen(false)
              }}
              className={`flex items-center gap-2 rounded px-2 py-1 text-left text-ui hover:bg-chrome-600 ${value === w ? 'text-primary' : 'text-ink'}`}
            >
              <span className="w-8 rounded bg-current" style={{ height: Math.max(1, Math.min(w, 8)) }} /> {w.toString().replace('.', ',')} pt
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function Divider(): JSX.Element {
  return <div className="mx-0.5 h-[22px] w-px bg-chrome-600" />
}
