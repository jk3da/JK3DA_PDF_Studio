// Farbwähler für Format-Leiste und Eigenschaften: Farbfelder, „Keine“,
// Hex-Eingabe und System-Farbdialog. Klicks nehmen einem gerade bearbeiteten
// Textfeld nicht den Fokus weg (mousedown → preventDefault).
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Icon } from '../ui/icons'

export const SWATCHES = [
  '#1b1f24', '#5b6470', '#9aa3af', '#ffffff',
  '#e11d2a', '#f97316', '#f59e0b', '#ffd400',
  '#15a34a', '#14b8a6', '#3b82f6', '#1d4ed8',
  '#7c3aed', '#db2777', '#92400e', '#000080'
]

const HEX = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i
function normHex(v: string): string | null {
  const m = HEX.exec(v.trim())
  if (!m) return null
  const h = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1]
  return `#${h.toLowerCase()}`
}

/** Verhindert, dass ein Klick den Fokus (z. B. aus dem Text-Editor) stiehlt. */
export const keepFocus = (e: { preventDefault: () => void }): void => e.preventDefault()

export function Swatch({ color, size = 16 }: { color: string | null; size?: number }): JSX.Element {
  return (
    <span
      className="relative inline-block shrink-0 overflow-hidden rounded border border-black/40"
      style={{ width: size, height: size, background: color ?? '#ffffff' }}
    >
      {color === null && <span className="absolute left-1/2 top-[-20%] h-[140%] w-[1.5px] -translate-x-1/2 rotate-45 bg-danger" />}
    </span>
  )
}

interface Props {
  value: string | null
  onChange: (c: string | null) => void
  allowNone?: boolean
  title: string
  /** Icon links im Knopf (z. B. stroke-color, fill-color, text). */
  icon?: string
  align?: 'left' | 'right'
  children?: ReactNode
}

export default function ColorPicker({ value, onChange, allowNone, title, icon, align = 'left' }: Props): JSX.Element {
  const [open, setOpen] = useState(false)
  const [hex, setHex] = useState(value ?? '')
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => setHex(value ?? ''), [value])
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', esc)
    }
  }, [open])

  const pick = (c: string | null): void => {
    onChange(c)
    setOpen(false)
  }

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        title={title}
        aria-label={title}
        onMouseDown={keepFocus}
        onClick={() => setOpen((o) => !o)}
        className={`flex h-7 items-center gap-1.5 rounded-control border px-1.5 text-ink ${open ? 'border-primary bg-chrome-600' : 'border-chrome-600 bg-chrome-800 hover:bg-chrome-600'}`}
      >
        {icon && <Icon name={icon} size={15} />}
        <Swatch color={value} />
        <Icon name="field-dropdown" size={12} />
      </button>
      {open && (
        <div
          className={`absolute top-9 z-50 w-[188px] rounded-panel border border-chrome-600 bg-chrome-700 p-2.5 shadow-menu ${align === 'right' ? 'right-0' : 'left-0'}`}
          onMouseDown={(e) => {
            // Nur Knöpfe dürfen keinen Fokus nehmen; Eingabefelder schon.
            if (!(e.target instanceof HTMLInputElement)) e.preventDefault()
          }}
        >
          <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">{title}</div>
          <div className="grid grid-cols-4 gap-2">
            {SWATCHES.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => pick(c)}
                title={c}
                className={`h-[26px] w-[34px] rounded-[5px] border ${value?.toLowerCase() === c ? 'border-white ring-2 ring-primary' : 'border-black/40 hover:scale-105'}`}
                style={{ background: c }}
              />
            ))}
          </div>
          {allowNone && (
            <button
              type="button"
              onClick={() => pick(null)}
              className={`mt-2 flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-ui-sm hover:bg-chrome-600 ${value === null ? 'text-primary' : 'text-ink'}`}
            >
              <Swatch color={null} /> Keine
            </button>
          )}
          <div className="mt-2 flex items-center gap-1.5">
            <input
              value={hex}
              onChange={(e) => setHex(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  const h = normHex(hex)
                  if (h) pick(h)
                }
                e.stopPropagation()
              }}
              placeholder="#rrggbb"
              spellCheck={false}
              className="h-7 min-w-0 flex-1 rounded-control border border-chrome-600 bg-chrome-900 px-1.5 font-mono text-ui-sm text-ink outline-none focus:border-primary"
            />
            <label title="Eigene Farbe (Farbdialog)" className="grid h-7 w-7 cursor-pointer place-items-center rounded-control border border-chrome-600 bg-chrome-800 text-ink hover:bg-chrome-600">
              <Icon name="color-swatch" size={15} />
              <input
                type="color"
                value={value ?? '#000000'}
                onChange={(e) => onChange(e.target.value)}
                className="sr-only"
              />
            </label>
          </div>
        </div>
      )}
    </div>
  )
}
