/** Eine zu druckende Seite als Bilddatei (Pfad relativ zur HTML-Datei). */
export interface PrintSheet {
  file: string
}

/**
 * HTML für den Druck: ein Bild je Blatt, vollständig aufs Blatt eingepasst und
 * zentriert. Passt das Seitenformat zum Papier (A4 auf A4), wird in Originalgröße
 * gedruckt; sonst wird verkleinert statt abgeschnitten oder auf ein zweites Blatt
 * umbrochen. Alle Bilder kommen hochkant an (Querformat-Seiten dreht der Aufrufer).
 */
export function buildPrintHtml(sheets: PrintSheet[]): string {
  const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
  return (
    '<!doctype html><html><head><meta charset="utf-8"><style>' +
    '@page{margin:0}' +
    'html,body{margin:0;padding:0}' +
    // Einen Hauch niedriger als das Blatt: Rundung darf nie ein leeres Folgeblatt erzeugen.
    '.s{width:100vw;height:calc(100vh - 1px);display:flex;align-items:center;justify-content:center;overflow:hidden;break-inside:avoid;break-after:page}' +
    '.s:last-child{break-after:auto}' +
    'img{display:block;max-width:100%;max-height:100%}' +
    '</style></head><body>' +
    sheets.map((s) => `<div class="s"><img src="${esc(s.file)}"></div>`).join('') +
    '</body></html>'
  )
}

/** Druckauflösung in dpi; lange Dokumente etwas gröber, damit der Auftrag handlich bleibt. */
export function printDpi(pageCount: number): number {
  return pageCount > 150 ? 150 : 200
}

/** Obergrenze je Seite (Pixel) — schützt bei Plänen und Postern vor Speichermangel. */
export const PRINT_MAX_PIXELS = 20_000_000

/** Maßstab fürs Rastern einer Seite (Punkt → Pixel). */
export function printScale(widthPt: number, heightPt: number, dpi: number): number {
  return Math.min(dpi / 72, Math.sqrt(PRINT_MAX_PIXELS / Math.max(1, widthPt * heightPt)))
}
