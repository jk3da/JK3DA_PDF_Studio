// Kleine, reine Helfer für das Claude-Fenster (Anzeige-Texte, ausgehende Nachricht).

/** Im Dokument markierte Stelle. */
export interface Quote {
  text: string
  page: number
}

export const MAX_QUOTE = 4000

/** Text, der tatsächlich an Claude geht: Frage plus markierte Stelle. */
export function composeOutgoing(text: string, quote: Quote | null, images = 0): string {
  const t = text.trim()
  const ask = t || (quote ? 'Was bedeutet die markierte Stelle?' : images > 0 ? 'Sieh dir das angehängte Bild an.' : '')
  if (!quote) return ask
  const q = quote.text.trim().slice(0, MAX_QUOTE)
  return `Der Nutzer hat im Dokument auf Seite ${quote.page} diese Stelle markiert:\n"""\n${q}\n"""\n\n${ask}`
}

/** „claude-sonnet-5-6“ → „Sonnet 5.6“. Unbekanntes bleibt, wie es ist. */
export function modelLabel(id: string | null | undefined): string {
  if (!id) return ''
  const core = id.replace(/\[.*?\]$/, '').replace(/^claude-/, '').replace(/-\d{8}$/, '')
  const parts = core.split('-').filter(Boolean)
  const words = parts.filter((p) => !/^\d+$/.test(p))
  const nums = parts.filter((p) => /^\d+$/.test(p))
  if (words.length === 0) return id
  const name = words.map((w) => w[0].toUpperCase() + w.slice(1)).join(' ')
  return nums.length ? `${name} ${nums.join('.')}` : name
}

/** 18400 → „18 Tsd.“, 1250000 → „1,3 Mio.“ */
export function tokensLabel(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace('.', ',')} Mio.`
  if (n >= 1000) return `${Math.round(n / 1000)} Tsd.`
  return String(Math.max(0, Math.round(n)))
}

/** Anteil des belegten Gesprächsspeichers in Prozent (0–100) oder null, wenn unbekannt. */
export function usagePercent(tokens: number, window: number | null): number | null {
  if (!window || window <= 0) return null
  return Math.min(100, Math.max(0, Math.round((tokens / window) * 100)))
}

export type DateGroup = 'Heute' | 'Gestern' | 'Letzte 7 Tage' | 'Letzte 30 Tage' | 'Älter'

export function dateGroup(ts: number, now: number = Date.now()): DateGroup {
  const day = (t: number): number => {
    const d = new Date(t)
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  }
  const diff = Math.round((day(now) - day(ts)) / 86_400_000)
  if (diff <= 0) return 'Heute'
  if (diff === 1) return 'Gestern'
  if (diff < 7) return 'Letzte 7 Tage'
  if (diff < 30) return 'Letzte 30 Tage'
  return 'Älter'
}

/** Liste in Datums-Gruppen aufteilen (Reihenfolge der Liste bleibt). */
export function groupByDate<T extends { updated: number }>(list: T[], now: number = Date.now()): { label: DateGroup; items: T[] }[] {
  const out: { label: DateGroup; items: T[] }[] = []
  for (const item of list) {
    const label = dateGroup(item.updated, now)
    const last = out[out.length - 1]
    if (last && last.label === label) last.items.push(item)
    else out.push({ label, items: [item] })
  }
  return out
}

/** Passt ein Chat zum Suchtext? (Titel und Dokumentname, Groß/Klein egal, alle Wörter müssen vorkommen) */
export function matchesQuery(entry: { title: string; doc: string | null }, query: string): boolean {
  const hay = `${entry.title} ${entry.doc ?? ''}`.toLowerCase()
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.includes(w))
}
