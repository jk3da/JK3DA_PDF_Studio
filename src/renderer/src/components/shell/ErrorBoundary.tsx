import { Component, type ErrorInfo, type ReactNode } from 'react'
import { usePdfStore } from '../../lib/state/store'
import { saveCurrentDocument } from '../../lib/pdf/save'

interface State {
  error: Error | null
  /** Wie oft die Anzeige hintereinander wiederhergestellt wurde, ohne dass es half. */
  attempts: number
}

/**
 * Fängt Fehler in der Anzeige ab. Ohne diese Klammer verschwände bei einem einzigen
 * Darstellungsfehler die ganze Oberfläche — samt ungesicherter Arbeit. Das Dokument
 * selbst liegt außerhalb der Anzeige und bleibt erhalten: es lässt sich weiterverwenden
 * oder als Kopie speichern.
 */
export default class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null, attempts: 0 }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Fehler in der Anzeige:', error, info.componentStack)
  }

  private recover = (): void => {
    // Auswahl und laufende Eingaben verwerfen (häufigste Auslöser) — das Dokument bleibt.
    const s = usePdfStore.getState()
    s.selectAnnotation(null)
    s.setEditingId(null)
    s.setPending(null)
    this.setState((st) => ({ error: null, attempts: st.attempts + 1 }))
  }

  private undoAndRecover = (): void => {
    usePdfStore.getState().undo()
    this.recover()
  }

  render(): ReactNode {
    if (!this.state.error) return this.props.children
    const s = usePdfStore.getState()
    const hasDoc = s.bytes !== null
    const btn = 'rounded-control border border-chrome-500 px-3 py-1.5 text-ui text-ink hover:bg-chrome-700'
    return (
      <div className="flex h-screen flex-col bg-chrome-900 text-ink" data-testid="error-screen">
        <div className="app-drag flex h-9 shrink-0 items-center justify-end border-b border-chrome-800 px-2.5">
          <button type="button" className="app-no-drag rounded px-2 py-1 text-ui text-ink-muted hover:bg-chrome-700 hover:text-ink" onClick={() => void window.jk3da.winClose()}>
            Schließen
          </button>
        </div>
        <div className="grid flex-1 place-items-center p-6">
          <div className="max-w-[520px]">
            <h1 className="text-[18px] font-semibold">Die Anzeige ist auf einen Fehler gestoßen</h1>
            <p className="mt-2 text-ui text-[#c8ccd2]">
              {hasDoc
                ? 'Dein Dokument ist nicht verloren: Es ist weiterhin geladen. Du kannst die Anzeige wiederherstellen oder den aktuellen Stand als Kopie sichern.'
                : 'Du kannst die Anzeige wiederherstellen.'}
            </p>
            {this.state.attempts > 0 && (
              <p className="mt-2 text-ui text-[#c8ccd2]">
                Der Fehler ist erneut aufgetreten. Sichere am besten eine Kopie und nimm den letzten Schritt zurück.
              </p>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" className="rounded-control bg-primary px-3 py-1.5 text-ui font-semibold text-white hover:bg-primary-hover" onClick={this.recover}>
                Anzeige wiederherstellen
              </button>
              {hasDoc && (
                <button type="button" className={btn} onClick={() => void saveCurrentDocument({ as: true })}>
                  Kopie speichern …
                </button>
              )}
              {hasDoc && s.past.length > 0 && (
                <button type="button" className={btn} onClick={this.undoAndRecover}>
                  Letzten Schritt zurücknehmen
                </button>
              )}
            </div>
            <p className="mt-4 break-words font-mono text-[11px] text-ink-muted">{this.state.error.message}</p>
          </div>
        </div>
      </div>
    )
  }
}
