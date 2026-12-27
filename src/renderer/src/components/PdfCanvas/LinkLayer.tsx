import { memo, useMemo } from 'react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { usePdfStore } from '../../lib/state/store'
import { annotationBounds } from '../../lib/annotations/types'
import { followLink, linkTitle, type PageLink } from '../../lib/view/navigate'

interface Props {
  pdf: PDFDocumentProxy
  pageNumber: number
  links: PageLink[]
  zoom: number
}

/** Ein Klick wird höchstens einmal ausgeführt (auch wenn er auf zwei Wegen ankommt). */
let lastFollow = 0

/**
 * Anklickbare Links der Seite. Sie sind aktiv mit dem Auswahl- und dem Hand-Werkzeug;
 * liegt eine Anmerkung darüber, hat beim Auswählen die Anmerkung Vorrang.
 */
function LinkLayer({ pdf, pageNumber, links, zoom }: Props): JSX.Element {
  const tool = usePdfStore((s) => s.tool)
  const textSelect = usePdfStore((s) => s.textSelect)
  const placing = usePdfStore((s) => s.pending !== null)
  const annotations = usePdfStore((s) => s.annotations)
  const live = (tool === 'select' || tool === 'hand') && !textSelect && !placing

  const covered = useMemo(() => {
    const out = new Set<number>()
    if (tool !== 'select') return out
    const boxes = annotations.filter((a) => a.page === pageNumber).map(annotationBounds)
    links.forEach((l, i) => {
      if (boxes.some((b) => b.x < l.x + l.w && b.x + b.w > l.x && b.y < l.y + l.h && b.y + b.h > l.y)) out.add(i)
    })
    return out
  }, [annotations, links, pageNumber, tool])

  return (
    <div className="pointer-events-none absolute inset-0" style={{ zIndex: 3 }}>
      {links.map((l, i) => (
        <a
          key={i}
          data-pdf-link
          role="link"
          title={linkTitle(l)}
          onClick={(e) => {
            e.preventDefault()
            const now = Date.now()
            if (now - lastFollow < 400) return
            lastFollow = now
            void followLink(pdf, l)
          }}
          className="absolute rounded-[2px] hover:bg-primary/15 hover:outline hover:outline-1 hover:outline-primary/70"
          style={{
            left: l.x * zoom,
            top: l.y * zoom,
            width: l.w * zoom,
            height: l.h * zoom,
            cursor: 'pointer',
            pointerEvents: live && !covered.has(i) ? 'auto' : 'none'
          }}
        />
      ))}
    </div>
  )
}

export default memo(LinkLayer)
