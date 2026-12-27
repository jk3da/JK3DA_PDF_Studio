import Modal from '../ui/Modal'
import { usePdfStore } from '../../lib/state/store'

interface Row {
  keys: string[]
  label: string
}

const GROUPS: { title: string; rows: Row[] }[] = [
  {
    title: 'Datei',
    rows: [
      { keys: ['Strg', 'O'], label: 'Öffnen' },
      { keys: ['Strg', 'S'], label: 'Speichern' },
      { keys: ['Strg', 'Umschalt', 'S'], label: 'Speichern unter' },
      { keys: ['Strg', 'P'], label: 'Drucken' },
      { keys: ['Strg', 'W'], label: 'Tab schließen' },
      { keys: ['Strg', 'Tab'], label: 'Nächster Tab' }
    ]
  },
  {
    title: 'Bearbeiten',
    rows: [
      { keys: ['Strg', 'Z'], label: 'Rückgängig' },
      { keys: ['Strg', 'Y'], label: 'Wiederholen' },
      { keys: ['Strg', 'C'], label: 'Anmerkung kopieren' },
      { keys: ['Strg', 'X'], label: 'Ausschneiden' },
      { keys: ['Strg', 'V'], label: 'Einfügen (aktuelle Seite)' },
      { keys: ['Strg', 'D'], label: 'Duplizieren' },
      { keys: ['Entf'], label: 'Auswahl löschen' },
      { keys: ['Tab'], label: 'Nächste Anmerkung auswählen' },
      { keys: ['Enter'], label: 'Text/Notiz bearbeiten' },
      { keys: ['Pfeiltasten'], label: 'Verschieben (Umschalt = 10 pt)' },
      { keys: ['Strg', 'Umschalt', '↑/↓'], label: 'Ganz nach vorne / hinten' },
      { keys: ['Rechtsklick'], label: 'Kontextmenü' },
      { keys: ['Esc'], label: 'Abwählen / Zeichnen abbrechen' }
    ]
  },
  {
    title: 'Ansicht & Zoom',
    rows: [
      { keys: ['Strg', 'Mausrad'], label: 'Zoomen' },
      { keys: ['Strg', '+/−'], label: 'Vergrößern / Verkleinern' },
      { keys: ['Strg', '0'], label: 'Ganze Seite' },
      { keys: ['Strg', '1'], label: 'Originalgröße (100 %)' },
      { keys: ['Strg', '2'], label: 'Seitenbreite' },
      { keys: ['F11'], label: 'Vollbild' }
    ]
  },
  {
    title: 'Navigation',
    rows: [
      { keys: ['Bild ↑/↓'], label: 'Vorherige / nächste Seite' },
      { keys: ['Pos1 / Ende'], label: 'Erste / letzte Seite' },
      { keys: ['Strg', 'F'], label: 'Im Dokument suchen' },
      { keys: ['Enter'], label: 'Nächster Suchtreffer (im Suchfeld)' },
      { keys: ['Umschalt', 'Enter'], label: 'Vorheriger Suchtreffer' },
      { keys: ['F3'], label: 'Nächster Treffer (Umschalt = vorheriger)' },
      { keys: ['Klick auf Link'], label: 'Link folgen (Web-Adressen nach Rückfrage)' }
    ]
  },
  {
    title: 'Text bearbeiten',
    rows: [
      { keys: ['Ziehen'], label: 'Textrahmen aufziehen (Klick = freier Text)' },
      { keys: ['Strg', 'B'], label: 'Fett' },
      { keys: ['Strg', 'I'], label: 'Kursiv' },
      { keys: ['Strg', 'L/E/R'], label: 'Links / zentriert / rechts' },
      { keys: ['Strg', 'Enter'], label: 'Fertig (oder Esc)' }
    ]
  },
  {
    title: 'Zeichnen',
    rows: [
      { keys: ['Umschalt'], label: 'Quadrat / Kreis / 45°-Linie' },
      { keys: ['Umschalt', 'Ecke ziehen'], label: 'Seitenverhältnis halten' },
      { keys: ['Umschalt', 'Verschieben'], label: 'Nur waagerecht/senkrecht' },
      { keys: ['Doppelklick'], label: 'Text bearbeiten' }
    ]
  },
  {
    title: 'Werkzeuge',
    rows: [
      { keys: ['Leertaste halten'], label: 'Temporär verschieben (Hand)' },
      { keys: ['Mittlere Maustaste'], label: 'Verschieben (Panning)' },
      { keys: ['V'], label: 'Auswählen' },
      { keys: ['H'], label: 'Hand' },
      { keys: ['T'], label: 'Text' },
      { keys: ['N'], label: 'Notiz' },
      { keys: ['F'], label: 'Freihand' },
      { keys: ['M'], label: 'Markieren' },
      { keys: ['L'], label: 'Linie' },
      { keys: ['P'], label: 'Pfeil' },
      { keys: ['R'], label: 'Rechteck' },
      { keys: ['E'], label: 'Ellipse' },
      { keys: ['S'], label: 'Stempel' },
      { keys: ['X'], label: 'Schwärzen' }
    ]
  }
]

export default function ShortcutsModal(): JSX.Element {
  const setModal = usePdfStore((s) => s.setModal)
  return (
    <Modal title="Tastenkürzel" onClose={() => setModal(null)} width={560}>
      <div className="grid max-h-[62vh] grid-cols-2 gap-x-6 gap-y-4 overflow-y-auto pr-1">
        {GROUPS.map((g) => (
          <section key={g.title}>
            <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">{g.title}</h3>
            <div className="flex flex-col gap-1.5">
              {g.rows.map((r) => (
                <div key={r.label} className="flex items-center justify-between gap-3 text-ui">
                  <span className="text-[#c8ccd2]">{r.label}</span>
                  <span className="flex shrink-0 items-center gap-1">
                    {r.keys.map((key) => (
                      <kbd
                        key={key}
                        className="grid h-5 min-w-[20px] place-items-center rounded border border-chrome-600 bg-chrome-900 px-1.5 text-[11px] font-medium text-ink-muted"
                      >
                        {key}
                      </kbd>
                    ))}
                  </span>
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>
    </Modal>
  )
}
