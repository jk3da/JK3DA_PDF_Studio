import { useEffect, useState } from 'react'
import { Icon } from '../ui/icons'
import { usePdfStore } from '../../lib/state/store'
import { useClaudeStore } from '../../lib/claude/state'

function mm(pt: number): number {
  return Math.round((pt / 72) * 25.4)
}

export default function StatusBar(): JSX.Element {
  const status = usePdfStore((s) => s.status)
  const numPages = usePdfStore((s) => s.numPages)
  const currentPage = usePdfStore((s) => s.currentPage)
  const zoom = usePdfStore((s) => s.zoom)
  const hasDoc = usePdfStore((s) => s.bytes !== null)
  const dirty = usePdfStore((s) => s.dirty)
  const pageSize = usePdfStore((s) => s.pageSize)
  const protection = usePdfStore((s) => s.protection)
  const setModal = usePdfStore((s) => s.setModal)
  const claudeOn = useClaudeStore((s) => s.status?.running === true)
  const claudeBusy = useClaudeStore((s) => s.busyTool)

  const [version, setVersion] = useState('')
  useEffect(() => {
    window.jk3da?.getVersion().then(setVersion).catch(() => setVersion(''))
  }, [])

  return (
    <footer className="flex h-7 shrink-0 items-center gap-4 border-t border-chrome-600 bg-chrome-900 px-3 text-ui-sm text-ink-muted">
      {hasDoc && (
        <>
          <span className="flex items-center gap-1.5"><Icon name="panel-thumbnails" size={13} />Seite {currentPage} / {numPages}</span>
          <span>{Math.round(zoom * 100)}%</span>
          {pageSize && <span>{mm(pageSize.w)} × {mm(pageSize.h)} mm</span>}
        </>
      )}
      <span className="truncate">{status}</span>

      <div className="flex-1" />

      {claudeOn && (
        <button
          type="button"
          onClick={() => setModal('claude')}
          title={claudeBusy ? `Claude arbeitet: ${claudeBusy}` : 'Claude-Steuerung aktiv — klicken für Einstellungen'}
          className="flex items-center gap-1.5 rounded px-1.5 text-[#c8ccd2] hover:bg-chrome-700"
        >
          <span className={`h-2 w-2 rounded-full bg-success ${claudeBusy ? 'animate-ping' : ''}`} />
          {claudeBusy ? `Claude: ${claudeBusy}` : 'Claude-Steuerung'}
        </button>
      )}
      {protection && (
        <button
          type="button"
          onClick={() => setModal('security')}
          title={
            (protection === 'password'
              ? 'Das Original ist mit einem Passwort geschützt.'
              : 'Das Original ist mit Einschränkungen (z. B. Bearbeiten, Drucken) versehen — bitte die Rechte des Urhebers beachten.') +
            ' Die App arbeitet mit einer ungeschützten Kopie; gespeicherte Kopien sind ungeschützt. Klicken, um neu zu verschlüsseln.'
          }
          className="flex items-center gap-1.5 rounded px-1.5 text-[#c8ccd2] hover:bg-chrome-700"
        >
          <Icon name="encrypt-lock" size={13} />
          {protection === 'password' ? 'Original passwortgeschützt' : 'Original mit Einschränkungen'}
        </button>
      )}
      {dirty && (
        <span className="flex items-center gap-1.5 text-warning"><Icon name="dirty-indicator" size={9} />Nicht gespeicherte Änderungen</span>
      )}
      <span>Deutsch (DE)</span>
      <span className="text-chrome-500">v{version || '0.0.0'}</span>
    </footer>
  )
}
