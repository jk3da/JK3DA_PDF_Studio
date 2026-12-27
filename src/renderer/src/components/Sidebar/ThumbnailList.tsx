import { memo, useCallback, useEffect, useRef, useState, type DragEvent } from 'react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { Icon } from '../ui/icons'
import { usePdfStore } from '../../lib/state/store'
import { pageOps } from '../../lib/pdf/pageOps'
import { goToPage } from '../../lib/view/navigate'
import { useNearWatch, type Watch } from '../../lib/view/nearWatch'
import Thumbnail from './Thumbnail'

const THUMB_W = 150

/**
 * Die Miniaturleiste. Auch bei sehr langen Dokumenten leicht: jede Zeile ist
 * zunächst nur ein Platzhalter; Bild und Schaltflächen entstehen erst in Sichtweite.
 */
export default function ThumbnailList({ pdf }: { pdf: PDFDocumentProxy }): JSX.Element {
  const currentPage = usePdfStore((s) => s.currentPage)
  const pageSize = usePdfStore((s) => s.pageSize)
  const listRef = useRef<HTMLDivElement>(null)
  const watch = useNearWatch(listRef, '400px 0px')

  const dragFrom = useRef<number | null>(null)
  const [dragOver, setDragOver] = useState<number | null>(null)

  const onDragStartRow = useCallback((index: number, e: DragEvent): void => {
    dragFrom.current = index
    e.dataTransfer.effectAllowed = 'move'
  }, [])
  const onDragOverRow = useCallback((index: number, e: DragEvent): void => {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    setDragOver(index)
  }, [])
  const onDropRow = useCallback((index: number, e: DragEvent): void => {
    e.preventDefault()
    const from = dragFrom.current
    dragFrom.current = null
    setDragOver(null)
    if (from !== null && from !== index) void pageOps.move(from, index)
  }, [])
  const onDragEndRow = useCallback((): void => {
    dragFrom.current = null
    setDragOver(null)
  }, [])

  // Die Leiste folgt der aktuellen Seite, wenn deren Miniatur aus dem Blick gerät.
  useEffect(() => {
    const box = listRef.current
    const row = box?.querySelector<HTMLElement>(`[data-thumb="${currentPage}"]`)
    if (!box || !row) return
    const b = box.getBoundingClientRect()
    const r = row.getBoundingClientRect()
    if (r.top < b.top) box.scrollTop += r.top - b.top - 8
    else if (r.bottom > b.bottom) box.scrollTop += r.bottom - b.bottom + 8
  }, [currentPage, pdf])

  const estimate = Math.round(THUMB_W * (pageSize ? pageSize.h / pageSize.w : 1.414))

  return (
    <div ref={listRef} className="flex-1 overflow-y-auto px-2 pb-3" data-testid="thumbs">
      {Array.from({ length: pdf.numPages }, (_, i) => i + 1).map((page) => (
        <ThumbRow
          key={page}
          pdf={pdf}
          page={page}
          active={page === currentPage}
          over={dragOver === page - 1}
          estimate={estimate}
          watch={watch}
          onDragStartRow={onDragStartRow}
          onDragOverRow={onDragOverRow}
          onDropRow={onDropRow}
          onDragEndRow={onDragEndRow}
        />
      ))}
    </div>
  )
}

interface RowProps {
  pdf: PDFDocumentProxy
  page: number
  active: boolean
  over: boolean
  /** Angenommene Höhe der Miniatur, solange die Seite noch nicht gelesen ist. */
  estimate: number
  watch: Watch
  onDragStartRow: (index: number, e: DragEvent) => void
  onDragOverRow: (index: number, e: DragEvent) => void
  onDropRow: (index: number, e: DragEvent) => void
  onDragEndRow: () => void
}

const ThumbRow = memo(function ThumbRow({ pdf, page, active, over, estimate, watch, onDragStartRow, onDragOverRow, onDropRow, onDragEndRow }: RowProps): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)
  const [hover, setHover] = useState(false)
  const [measured, setMeasured] = useState<number | null>(null)

  useEffect(() => {
    const el = ref.current
    return el ? watch(el, setNear) : undefined
  }, [watch])

  const index = page - 1
  const height = measured ?? estimate

  return (
    <div
      ref={ref}
      data-thumb={page}
      draggable
      onDragStart={(e) => {
        setHover(false)
        onDragStartRow(index, e)
      }}
      onDragOver={(e) => onDragOverRow(index, e)}
      onDrop={(e) => onDropRow(index, e)}
      onDragEnd={onDragEndRow}
      onClick={() => goToPage(page)}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      className={[
        'relative mb-3 cursor-pointer rounded border p-1 transition-colors',
        active ? 'border-primary bg-primary/10' : 'border-transparent hover:border-chrome-600',
        over ? 'ring ring-primary' : ''
      ].join(' ')}
    >
      <div className="relative mx-auto w-fit overflow-hidden rounded-sm shadow">
        {near ? (
          <Thumbnail pdf={pdf} pageNumber={page} width={THUMB_W} height={height} onHeight={setMeasured} />
        ) : (
          <div className="bg-white" style={{ width: THUMB_W, height }} />
        )}
        {hover && (
          <div className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1 bg-black/60 py-1">
            <PageBtn title="Links drehen" icon="rotate-left" onClick={() => void pageOps.rotate(index, -90)} />
            <PageBtn title="Rechts drehen" icon="rotate-right" onClick={() => void pageOps.rotate(index, 90)} />
            <PageBtn title="Duplizieren" icon="duplicate-page" onClick={() => void pageOps.duplicate(index)} />
            <PageBtn title="Löschen" icon="delete-page" danger onClick={() => void pageOps.remove(index)} />
          </div>
        )}
      </div>
      <div className={`mt-1 text-center text-[11px] ${active ? 'font-semibold text-ink' : 'text-ink-muted'}`}>{page}</div>
    </div>
  )
})

function PageBtn({ title, icon, danger, onClick }: { title: string; icon: string; danger?: boolean; onClick: () => void }): JSX.Element {
  return (
    <button
      type="button"
      title={title}
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
      className={`grid h-6 w-6 place-items-center rounded text-white ${danger ? 'hover:bg-danger' : 'hover:bg-primary'}`}
    >
      <Icon name={icon} size={14} />
    </button>
  )
}
