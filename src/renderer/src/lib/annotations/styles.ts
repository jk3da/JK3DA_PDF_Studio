// Darstellungs-Vorgaben pro Werkzeugart (wie in Acrobat: Text, Formen,
// Linien, Markieren … merken sich ihre Farbe/Stärke/Deckkraft getrennt).
// Feldnamen = Annotationsfelder, damit ein Stil-Patch direkt auf eine
// ausgewählte Annotation angewendet werden kann.

import type { Annotation, FontFamily, TextAlign } from './types'
import type { ToolId } from '../state/store'

export type StyleKind = 'text' | 'shape' | 'line' | 'draw' | 'highlight' | 'stamp' | 'image' | 'none'

export interface ToolStyle {
  color: string
  strokeWidth: number
  opacity: number
  /** Füllung (Formen) bzw. Hintergrund (Text); null = keine. */
  fill: string | null
  fontSize: number
  font: FontFamily
  bold: boolean
  italic: boolean
  align: TextAlign
  /** Rahmen um Textrahmen; null = keiner. */
  borderColor: string | null
  borderWidth: number
}

const BASE: ToolStyle = {
  color: '#e11d2a',
  strokeWidth: 2,
  opacity: 1,
  fill: null,
  fontSize: 14,
  font: 'sans',
  bold: false,
  italic: false,
  align: 'left',
  borderColor: null,
  borderWidth: 1
}

export const DEFAULT_STYLES: Record<StyleKind, ToolStyle> = {
  text: { ...BASE, color: '#1b1f24' },
  shape: { ...BASE },
  line: { ...BASE },
  draw: { ...BASE, color: '#1d4ed8' },
  highlight: { ...BASE, color: '#ffd400', opacity: 0.35 },
  stamp: { ...BASE },
  image: { ...BASE },
  none: { ...BASE }
}

/** Welche Stil-Felder für eine Art sinnvoll sind (steuert die Format-Leiste). */
export const STYLE_FIELDS: Record<StyleKind, (keyof ToolStyle)[]> = {
  text: ['color', 'opacity', 'fill', 'fontSize', 'font', 'bold', 'italic', 'align', 'borderColor', 'borderWidth'],
  shape: ['color', 'strokeWidth', 'opacity', 'fill'],
  line: ['color', 'strokeWidth', 'opacity'],
  draw: ['color', 'strokeWidth', 'opacity'],
  highlight: ['color', 'opacity'],
  stamp: ['color', 'opacity'],
  image: ['opacity'],
  none: []
}

export function styleKindForTool(tool: ToolId): StyleKind {
  switch (tool) {
    case 'text':
      return 'text'
    case 'rectangle':
    case 'ellipse':
    case 'measureArea':
      return 'shape'
    case 'line':
    case 'arrow':
    case 'measure':
      return 'line'
    case 'draw':
      return 'draw'
    case 'highlight':
      return 'highlight'
    case 'stamp':
      return 'stamp'
    default:
      return 'none'
  }
}

export function styleKindForAnnotation(a: Annotation): StyleKind {
  switch (a.type) {
    case 'text':
      return 'text'
    case 'rect':
    case 'ellipse':
    case 'measure-area':
      return 'shape'
    case 'line':
      return 'line'
    case 'draw':
      return 'draw'
    case 'highlight':
      return 'highlight'
    case 'stamp':
      return 'stamp'
    case 'image':
    case 'signature':
      return 'image'
    default:
      return 'none'
  }
}

/** Aktuelle Stilwerte einer Annotation (fehlende Felder aus den Vorgaben). */
export function styleOf(a: Annotation, defaults: ToolStyle): ToolStyle {
  const r = a as unknown as Record<string, unknown>
  const pick = <K extends keyof ToolStyle>(k: K): ToolStyle[K] => (r[k] === undefined ? defaults[k] : (r[k] as ToolStyle[K]))
  return {
    color: pick('color'),
    strokeWidth: pick('strokeWidth'),
    opacity: typeof r['opacity'] === 'number' ? (r['opacity'] as number) : a.type === 'highlight' ? 0.35 : 1,
    fill: (r['fill'] as string | undefined) ?? null,
    fontSize: pick('fontSize'),
    font: pick('font'),
    bold: r['bold'] === true,
    italic: r['italic'] === true,
    align: pick('align'),
    borderColor: (r['borderColor'] as string | undefined) ?? null,
    borderWidth: pick('borderWidth')
  }
}

/** Stil-Patch → Annotations-Patch (null = Feld entfernen → undefined). */
export function toAnnotationPatch(kind: StyleKind, patch: Partial<ToolStyle>): Partial<Annotation> {
  const allowed = STYLE_FIELDS[kind]
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(patch)) {
    if (!allowed.includes(k as keyof ToolStyle)) continue
    out[k] = v === null ? undefined : v
  }
  return out as Partial<Annotation>
}
