import { useState } from 'react'
import { Icon } from '../ui/icons'
import Modal from '../ui/Modal'
import { usePdfStore } from '../../lib/state/store'
import { useClaudeStore } from '../../lib/claude/state'

function CopyBlock({ label, value }: { label: string; value: string }): JSX.Element {
  const [done, setDone] = useState(false)
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">{label}</span>
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard.writeText(value).then(() => {
              setDone(true)
              setTimeout(() => setDone(false), 1500)
            })
          }}
          className="rounded-control px-2 py-0.5 text-ui-sm text-primary hover:bg-chrome-700"
        >
          {done ? 'Kopiert ✓' : 'Kopieren'}
        </button>
      </div>
      <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-control border border-chrome-600 bg-chrome-900 p-2 font-mono text-[11px] leading-snug text-[#c8ccd2]">
        {value}
      </pre>
    </div>
  )
}

export default function ClaudeModal(): JSX.Element {
  const setModal = usePdfStore((s) => s.setModal)
  const status = useClaudeStore((s) => s.status)
  const log = useClaudeStore((s) => s.log)
  const setStatus = useClaudeStore((s) => s.setStatus)
  const [busy, setBusy] = useState(false)
  const [showToken, setShowToken] = useState(false)

  const toggle = async (): Promise<void> => {
    if (!status) return
    setBusy(true)
    try {
      setStatus(await window.jk3da.claude.setEnabled(!status.enabled))
    } finally {
      setBusy(false)
    }
  }
  const regen = async (): Promise<void> => {
    if (!window.confirm('Neuen Schlüssel erzeugen? Bereits verbundene Claude-Clients müssen danach neu eingerichtet werden.')) return
    setStatus(await window.jk3da.claude.regenerateToken())
  }

  const token = status?.token ?? ''
  const shown = showToken ? token : `${token.slice(0, 4)}…${token.slice(-4)}`
  const codeCmd = status
    ? `claude mcp add --transport http --scope user jk3da-pdf-studio ${status.url} --header "Authorization: Bearer ${token}"`
    : ''
  const desktopJson = status
    ? JSON.stringify(
        {
          mcpServers: {
            'jk3da-pdf-studio': {
              command: status.execPath,
              args: [status.stdioScript],
              env: { ELECTRON_RUN_AS_NODE: '1', JK3DA_PORT: String(status.port), JK3DA_TOKEN: token }
            }
          }
        },
        null,
        2
      )
    : ''

  return (
    <Modal title="Claude-Steuerung" onClose={() => setModal(null)} width={600}>
      {!status ? (
        <p className="text-ui text-ink-muted">Lade …</p>
      ) : (
        <div className="flex flex-col gap-4">
          <p className="text-ui text-ink-muted">
            Erlaubt Claude (Claude Code oder Claude Desktop), dieses Fenster fernzusteuern: Formulare ausfüllen,
            Text lesen, Seiten ansehen, Anmerkungen setzen und speichern. Du siehst jede Änderung live und kannst
            sie mit Strg+Z zurücknehmen.
          </p>

          <div className="flex items-center gap-3 rounded-panel border border-chrome-600 bg-chrome-900 p-3">
            <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${status.running ? 'bg-success' : 'bg-chrome-500'}`} />
            <div className="min-w-0 flex-1">
              <div className="text-ui font-semibold text-ink">
                {status.running ? 'Aktiv — wartet auf Claude' : status.enabled ? 'Fehler' : 'Aus'}
              </div>
              <div className="truncate text-ui-sm text-ink-muted">
                {status.error ?? (status.running ? `${status.url} · nur lokal (127.0.0.1)` : 'Kein Port geöffnet.')}
              </div>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void toggle()}
              className={`h-8 rounded-control px-3 text-ui font-semibold ${status.enabled ? 'border border-chrome-500 text-ink hover:bg-chrome-700' : 'bg-primary text-white hover:bg-primary-hover'}`}
            >
              {status.enabled ? 'Ausschalten' : 'Einschalten'}
            </button>
          </div>

          <details className="rounded-panel border border-chrome-600 bg-chrome-900 px-3 py-2 text-ui-sm text-[#c8ccd2]" open={!status.enabled}>
            <summary className="cursor-pointer font-semibold text-ink">Anleitung: Claude einrichten (einmalig)</summary>
            <div className="mt-2 flex flex-col gap-2 leading-relaxed">
              <div>
                <div className="font-semibold text-ink">Claude Code (Terminal / VS Code)</div>
                <ol className="ml-4 list-decimal">
                  <li>Hier oben <b>Einschalten</b>.</li>
                  <li>Beim Block „Claude Code“ auf <b>Kopieren</b> klicken, im Terminal einfügen, Enter.</li>
                  <li>Neue Claude-Code-Sitzung starten. <code className="font-mono">/mcp</code> zeigt dann „jk3da-pdf-studio · connected“.</li>
                </ol>
              </div>
              <div>
                <div className="font-semibold text-ink">Claude Desktop</div>
                <ol className="ml-4 list-decimal">
                  <li>Hier oben <b>Einschalten</b>.</li>
                  <li>In Claude Desktop: Einstellungen → Entwickler → <b>Konfiguration bearbeiten</b> (öffnet <code className="font-mono">claude_desktop_config.json</code>).</li>
                  <li>Block „Claude Desktop“ kopieren und einfügen. Gibt es dort schon <code className="font-mono">mcpServers</code>, nur den Eintrag <code className="font-mono">jk3da-pdf-studio</code> dazusetzen.</li>
                  <li>Claude Desktop ganz beenden (auch im Infobereich) und neu starten.</li>
                </ol>
              </div>
              <div>
                <div className="font-semibold text-ink">Benutzen</div>
                PDF hier öffnen, PDF Studio offen lassen und Claude z. B. sagen: „Füll das offene Formular in PDF Studio mit
                meinen Daten aus und speicher eine Kopie.“ Nach „Neuen Schlüssel erzeugen“ Schritt 2 wiederholen.
              </div>
            </div>
          </details>

          <CopyBlock label="Claude Code — einmal im Terminal ausführen" value={codeCmd} />
          <CopyBlock label="Claude Desktop — in claude_desktop_config.json einfügen" value={desktopJson} />

          <div className="flex items-center gap-2 text-ui-sm text-ink-muted">
            <Icon name="password" size={14} />
            <span>Schlüssel:</span>
            <code className="font-mono text-[#c8ccd2]">{shown}</code>
            <button type="button" onClick={() => setShowToken((v) => !v)} className="text-primary hover:underline">
              {showToken ? 'verbergen' : 'zeigen'}
            </button>
            <span className="flex-1" />
            <button type="button" onClick={() => void regen()} className="text-primary hover:underline">
              Neuen Schlüssel erzeugen
            </button>
          </div>

          <div className="rounded-control border border-warning/40 bg-warning/10 p-2.5 text-ui-sm text-[#e6d3a3]">
            Die App selbst bleibt offline: Der Server lauscht nur auf diesem PC (127.0.0.1) und braucht den Schlüssel.
            Aber was Claude liest (Text, Seitenbilder, Feldwerte), geht an Claude — schalte die Steuerung nur für
            Dokumente ein, die du Claude zeigen willst. Speichern überschreibt nie das Original; Schwärzen musst du
            selbst bestätigen.
          </div>

          {log.length > 0 && (
            <div className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">Letzte Claude-Aktionen</span>
              <div className="max-h-32 overflow-auto rounded-control border border-chrome-600 bg-chrome-900 p-2 font-mono text-[11px] text-[#c8ccd2]">
                {log.map((l) => (
                  <div key={l.at + l.tool} className={l.ok ? '' : 'text-danger'}>
                    {new Date(l.at).toLocaleTimeString()} {l.ok ? '✓' : '✗'} {l.tool}
                    {l.note ? ` — ${l.note}` : ''}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}
