import { useEffect, useState } from 'react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { Icon } from '../ui/icons'
import { resolveDest } from '../../lib/view/navigate'

interface OutlineNode {
  title: string
  dest: string | unknown[] | null
  items: OutlineNode[]
}

export default function Bookmarks({
  pdf,
  onNavigate
}: {
  pdf: PDFDocumentProxy
  onNavigate: (page: number, top: number | null) => void
}): JSX.Element {
  const [outline, setOutline] = useState<OutlineNode[] | null>(null)

  useEffect(() => {
    let alive = true
    pdf
      .getOutline()
      .then((o) => {
        if (alive) setOutline((o as unknown as OutlineNode[]) ?? [])
      })
      .catch(() => {
        if (alive) setOutline([])
      })
    return () => {
      alive = false
    }
  }, [pdf])

  // Lesezeichen springen an die genaue Stelle, nicht nur an den Seitenanfang.
  const nav = async (dest: OutlineNode['dest']): Promise<void> => {
    if (!dest) return
    const d = await resolveDest(pdf, dest)
    if (d) onNavigate(d.page, d.top)
  }

  if (outline === null) return <div className="p-4 text-ui text-ink-muted">Lade …</div>
  if (outline.length === 0) return <div className="p-4 text-ui text-ink-muted">Keine Lesezeichen.</div>

  return <div className="flex-1 overflow-y-auto p-2">{renderNodes(outline, 0, nav)}</div>
}

function renderNodes(nodes: OutlineNode[], depth: number, nav: (d: OutlineNode['dest']) => void): JSX.Element[] {
  return nodes.map((n, i) => (
    <div key={`${depth}-${i}`}>
      <button
        type="button"
        onClick={() => nav(n.dest)}
        style={{ paddingLeft: 8 + depth * 14 }}
        className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-ui text-[#c8ccd2] hover:bg-chrome-700"
      >
        <Icon name="panel-bookmarks" size={13} />
        <span className="truncate">{n.title}</span>
      </button>
      {n.items?.length > 0 && renderNodes(n.items, depth + 1, nav)}
    </div>
  ))
}
