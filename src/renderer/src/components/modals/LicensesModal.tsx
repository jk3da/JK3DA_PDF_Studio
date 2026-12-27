import { useEffect, useState } from 'react'
import Modal from '../ui/Modal'
import { usePdfStore } from '../../lib/state/store'

/** Lizenz- und Urheberhinweise der enthaltenen Software, im Wortlaut. */
export default function LicensesModal(): JSX.Element {
  const setModal = usePdfStore((s) => s.setModal)
  const [text, setText] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    let alive = true
    window.jk3da
      .licenses()
      .then((t) => alive && setText(t))
      .catch(() => alive && setText(null))
    return () => {
      alive = false
    }
  }, [])

  return (
    <Modal title="Lizenzen der enthaltenen Software" onClose={() => setModal(null)} width={760}>
      {text === undefined && <p className="text-ui text-ink-muted">Wird geladen …</p>}
      {text === null && (
        <p className="text-ui text-ink-muted" data-testid="licenses-missing">
          Die Lizenzliste liegt dieser Fassung nicht bei. Im installierten Programm steht sie hier und als
          Datei THIRD-PARTY-LICENSES.txt im Programmordner.
        </p>
      )}
      {typeof text === 'string' && (
        <>
          <p className="mb-2 text-ui-sm text-ink-muted">
            Dieselbe Liste liegt als Datei THIRD-PARTY-LICENSES.txt im Programmordner.
          </p>
          <pre
            data-testid="licenses-text"
            tabIndex={0}
            className="max-h-[62vh] select-text overflow-auto whitespace-pre-wrap break-words rounded-control border border-chrome-700 bg-chrome-900 p-3 font-mono text-[11px] leading-relaxed text-ink-muted"
          >
            {text}
          </pre>
        </>
      )}
    </Modal>
  )
}
