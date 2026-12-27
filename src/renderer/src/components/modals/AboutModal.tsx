import { useEffect, useState } from 'react'
import { Icon } from '../ui/icons'
import Modal from '../ui/Modal'
import { usePdfStore } from '../../lib/state/store'

const PROJECT_URL = 'https://github.com/jk3da/JK3DA_PDF_Studio'

export default function AboutModal(): JSX.Element {
  const setModal = usePdfStore((s) => s.setModal)
  const [version, setVersion] = useState('')
  useEffect(() => {
    window.jk3da?.getVersion().then(setVersion).catch(() => setVersion(''))
  }, [])

  const openProject = (): void => {
    if (window.confirm(`Projektseite im Browser öffnen?\n\n${PROJECT_URL}`)) void window.jk3da.openExternal(PROJECT_URL)
  }
  const link = 'rounded-control px-2 py-1 text-ui-sm text-primary hover:bg-chrome-700 focus-visible:outline focus-visible:outline-1 focus-visible:outline-primary'

  return (
    <Modal title="Über JK3DA PDF Studio" onClose={() => setModal(null)} width={440}>
      <div className="flex flex-col items-center gap-3 text-center" data-testid="about">
        <span className="text-primary"><Icon name="app-logo" size={44} /></span>
        <div>
          <div className="text-ui-lg font-semibold text-ink">JK3DA PDF Studio</div>
          <div className="text-ui-sm text-ink-muted" data-testid="about-version">Version {version || '…'}</div>
        </div>
        <p className="max-w-[42ch] text-ui text-ink-muted">
          Bearbeiten, organisieren, signieren, schwärzen und schützen — lokal auf deinem Rechner.
          Kostenlos und ohne Konto, Cloud oder Telemetrie.
        </p>
        <p className="max-w-[42ch] text-ui-sm text-ink-muted">
          Die App selbst sendet nichts ins Netz. Nur wenn du die Claude-Funktion einschaltest, geht
          das, was Claude liest, an Claude.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-1">
          <button type="button" className={link} onClick={() => setModal('licenses')} data-testid="about-licenses">
            Lizenzen der enthaltenen Software
          </button>
          <button type="button" className={link} onClick={openProject} data-testid="about-project">
            Quellcode &amp; neue Versionen
          </button>
        </div>
        <div className="mt-1 text-ui-sm text-chrome-500">© 2026 JK3DA · Open Source (MIT-Lizenz)</div>
      </div>
    </Modal>
  )
}
