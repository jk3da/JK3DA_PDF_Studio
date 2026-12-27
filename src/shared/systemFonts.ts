/**
 * Windows-Systemschriften, die die App fürs Einbetten lesen darf (nur diese
 * Dateinamen, nie freie Pfade). Reihenfolge je Familie: normal, fett, kursiv, fett+kursiv.
 */
export const SYSTEM_FONTS = {
  sans: ['arial.ttf', 'arialbd.ttf', 'ariali.ttf', 'arialbi.ttf'],
  serif: ['times.ttf', 'timesbd.ttf', 'timesi.ttf', 'timesbi.ttf'],
  mono: ['cour.ttf', 'courbd.ttf', 'couri.ttf', 'courbi.ttf']
} as const

/** Ersatzschriften für Zeichen, die die Hauptschrift nicht hat (Symbole, Chinesisch/Japanisch, Koreanisch). */
export const FALLBACK_FONTS = ['seguisym.ttf', 'msyh.ttc', 'msgothic.ttc', 'malgun.ttf', 'simhei.ttf'] as const

export const SYSTEM_FONT_FILES: readonly string[] = [...Object.values(SYSTEM_FONTS).flat(), ...FALLBACK_FONTS]
