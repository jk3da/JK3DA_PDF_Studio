import { useEffect, useRef, useState } from 'react'
import Modal from '../ui/Modal'
import { usePdfStore } from '../../lib/state/store'
import { answerPassword } from '../../lib/pdf/unlock'

/** Fragt das Passwort eines geschützten PDFs ab. Es bleibt auf diesem Rechner. */
export default function PasswordModal(): JSX.Element | null {
  const prompt = usePdfStore((s) => s.passwordPrompt)
  const [pw, setPw] = useState('')
  const [show, setShow] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setPw('')
    input.current?.focus()
  }, [prompt])

  if (!prompt) return null

  return (
    <Modal title="Passwort erforderlich" onClose={() => answerPassword(null)} width={420}>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          if (pw) answerPassword(pw)
        }}
      >
        <p className="text-ui text-[#c8ccd2]">
          <b className="text-ink">{prompt.name}</b> ist mit einem Passwort geschützt.
        </p>
        {prompt.wrong && (
          <p className="rounded-control border border-danger/50 bg-danger/10 px-2.5 py-1.5 text-ui-sm text-[#f1b5b9]">
            Das Passwort stimmt nicht. Bitte noch einmal versuchen.
          </p>
        )}
        <input
          ref={input}
          type={show ? 'text' : 'password'}
          value={pw}
          onChange={(e) => setPw(e.target.value)}
          onKeyDown={(e) => {
            // Esc soll den Dialog schließen statt nur das Feld zu verlassen.
            if (e.key === 'Escape') {
              e.stopPropagation()
              answerPassword(null)
            }
          }}
          placeholder="Passwort"
          autoComplete="off"
          className="h-9 w-full rounded-control border border-chrome-600 bg-chrome-700 px-2.5 text-ui text-ink outline-none focus:border-primary"
        />
        <label className="flex items-center gap-1.5 text-ui-sm text-ink-muted">
          <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} className="h-3.5 w-3.5 accent-primary" />
          Passwort anzeigen
        </label>
        <p className="text-ui-sm text-ink-muted">
          Die App arbeitet mit einer entschlüsselten Kopie im Arbeitsspeicher. Das Original bleibt unverändert; gespeicherte
          Kopien sind ungeschützt, bis du sie unter „Sicherheit &amp; Metadaten" neu verschlüsselst.
        </p>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={() => answerPassword(null)} className="rounded-control bg-chrome-700 px-3 py-1.5 text-ui text-ink hover:bg-chrome-600">
            Abbrechen
          </button>
          <button type="submit" disabled={!pw} className="rounded-control bg-primary px-3 py-1.5 text-ui font-semibold text-white hover:bg-primary-hover disabled:opacity-40">
            Öffnen
          </button>
        </div>
      </form>
    </Modal>
  )
}
