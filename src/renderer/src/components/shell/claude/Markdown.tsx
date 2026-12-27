// Zeigt Claudes Antworten formatiert an (Überschriften, Listen, Tabellen, Code,
// Zitate, Links). „Seite 12“ im Text wird zum Sprung an diese Stelle im Dokument.
import { Fragment, memo, useMemo, type ReactNode } from 'react'
import { parseMarkdown, type Block, type Inline } from '../../../lib/claude/markdown'
import { goToPage, safeExternalUrl } from '../../../lib/view/navigate'
import { usePdfStore } from '../../../lib/state/store'
import { CopyButton } from './parts'

async function openLink(href: string): Promise<void> {
  const st = usePdfStore.getState()
  const url = safeExternalUrl(href)
  if (!url) {
    st.setStatus('Dieser Verweis wird nicht geöffnet (nur Web- und E-Mail-Adressen).')
    return
  }
  // Die echte Adresse zeigen: der sichtbare Linktext kann etwas anderes behaupten.
  if (!window.confirm(`${url.startsWith('mailto:') ? 'E-Mail-Programm öffnen?' : 'Diesen Link im Browser öffnen?'}\n\n${url}`)) return
  const ok = await window.jk3da.openExternal(url)
  st.setStatus(ok ? `Geöffnet: ${url}` : 'Der Link konnte nicht geöffnet werden.')
}

const PAGE_REF = /\b(Seiten?|S\.)(\s?)(\d{1,5})\b/g

/** „Seite 12“ anklickbar machen, wenn es die Seite im offenen Dokument gibt. */
function withPageLinks(text: string, numPages: number): ReactNode {
  if (numPages < 1 || !/\d/.test(text)) return text
  const out: ReactNode[] = []
  let last = 0
  PAGE_REF.lastIndex = 0
  for (let m = PAGE_REF.exec(text); m; m = PAGE_REF.exec(text)) {
    const page = Number(m[3])
    if (page < 1 || page > numPages) continue
    if (m.index > last) out.push(text.slice(last, m.index))
    out.push(
      <span
        key={m.index}
        role="link"
        tabIndex={0}
        title={`Zu Seite ${page} springen`}
        onClick={() => goToPage(page)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') goToPage(page)
        }}
        className="cursor-pointer rounded-sm text-[#8ab8ff] underline decoration-dotted underline-offset-2 hover:text-white"
      >
        {m[0]}
      </span>
    )
    last = m.index + m[0].length
  }
  if (out.length === 0) return text
  if (last < text.length) out.push(text.slice(last))
  return out
}

function Inl({ c, pages }: { c: Inline[]; pages: number }): JSX.Element {
  return (
    <>
      {c.map((x, i) => {
        switch (x.t) {
          case 'text':
            return <Fragment key={i}>{withPageLinks(x.v, pages)}</Fragment>
          case 'code':
            return (
              <code key={i} className="rounded bg-chrome-900 px-1 py-px font-mono text-[11.5px] text-[#e6c07b]">
                {x.v}
              </code>
            )
          case 'bold':
            return (
              <strong key={i} className="font-semibold text-ink">
                <Inl c={x.c} pages={pages} />
              </strong>
            )
          case 'italic':
            return (
              <em key={i}>
                <Inl c={x.c} pages={pages} />
              </em>
            )
          case 'strike':
            return (
              <s key={i} className="opacity-70">
                <Inl c={x.c} pages={pages} />
              </s>
            )
          case 'link':
            // Kein echtes <a>: nichts darf ohne Rückfrage nach außen führen.
            return (
              <span
                key={i}
                role="link"
                tabIndex={0}
                title={x.href}
                onClick={() => void openLink(x.href)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void openLink(x.href)
                }}
                className="cursor-pointer break-words text-[#8ab8ff] underline underline-offset-2 hover:text-white"
              >
                <Inl c={x.c} pages={0} />
              </span>
            )
        }
      })}
    </>
  )
}

function CodeBlock({ lang, v }: { lang: string; v: string }): JSX.Element {
  return (
    <div className="overflow-hidden rounded-control border border-chrome-600 bg-chrome-900">
      <div className="flex h-7 items-center justify-between border-b border-chrome-600 pl-2.5 pr-1">
        <span className="font-mono text-[10.5px] uppercase tracking-wide text-ink-muted">{lang || 'Text'}</span>
        <CopyButton text={v} />
      </div>
      <pre className="overflow-x-auto p-2.5 font-mono text-[11.5px] leading-[1.5] text-[#d4d7dc]">{v}</pre>
    </div>
  )
}

function Blocks({ blocks, pages }: { blocks: Block[]; pages: number }): JSX.Element {
  return (
    <>
      {blocks.map((b, i) => {
        switch (b.t) {
          case 'para':
            return (
              <p key={i} className="whitespace-pre-wrap break-words">
                <Inl c={b.c} pages={pages} />
              </p>
            )
          case 'heading':
            return (
              <div key={i} role="heading" aria-level={b.level} className={`mt-1 font-semibold text-ink ${b.level <= 1 ? 'text-[15px] leading-5' : b.level === 2 ? 'text-ui-lg' : 'text-ui'}`}>
                <Inl c={b.c} pages={pages} />
              </div>
            )
          case 'code':
            return <CodeBlock key={i} lang={b.lang} v={b.v} />
          case 'list': {
            const items = b.items.map((it, k) => (
              <li key={k} className="pl-0.5 marker:text-ink-muted">
                <div className="flex flex-col gap-1.5">
                  <Blocks blocks={it} pages={pages} />
                </div>
              </li>
            ))
            return b.ordered ? (
              <ol key={i} start={b.start} className="flex list-decimal flex-col gap-1 pl-5">
                {items}
              </ol>
            ) : (
              <ul key={i} className="flex list-disc flex-col gap-1 pl-5">
                {items}
              </ul>
            )
          }
          case 'quote':
            return (
              <blockquote key={i} className="flex flex-col gap-1.5 border-l-2 border-chrome-500 pl-2.5 text-[#aab1bb]">
                <Blocks blocks={b.c} pages={pages} />
              </blockquote>
            )
          case 'table':
            return (
              <div key={i} className="overflow-x-auto rounded-control border border-chrome-600">
                <table className="w-full border-collapse text-ui-sm">
                  <thead className="bg-chrome-700/70 text-ink">
                    <tr>
                      {b.head.map((h, k) => (
                        <th key={k} className="border-b border-chrome-600 px-2 py-1 text-left font-semibold">
                          <Inl c={h} pages={pages} />
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {b.rows.map((r, k) => (
                      <tr key={k} className="border-b border-chrome-600/60 last:border-0">
                        {r.map((cell, j) => (
                          <td key={j} className="px-2 py-1 align-top">
                            <Inl c={cell} pages={pages} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          case 'rule':
            return <hr key={i} className="border-chrome-600" />
        }
      })}
    </>
  )
}

export const MarkdownView = memo(function MarkdownView({ text }: { text: string }): JSX.Element {
  const blocks = useMemo(() => parseMarkdown(text), [text])
  const pages = usePdfStore((s) => s.numPages)
  return (
    <div className="flex flex-col gap-2">
      <Blocks blocks={blocks} pages={pages} />
    </div>
  )
})
