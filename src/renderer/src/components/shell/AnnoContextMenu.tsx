// Ein Rechtsklick-Menü für alle Stellen (Dokument, Kommentarliste).
import { useLayoutEffect, useRef, useState } from 'react'
import { usePdfStore } from '../../lib/state/store'
import { Menu } from '../ui/components'
import { annotationMenu, runAnnoAction, type AnnoAction } from '../../lib/annotations/actions'

export default function AnnoContextMenu(): JSX.Element | null {
  const ctx = usePdfStore((s) => s.ctxMenu)
  const setCtx = usePdfStore((s) => s.setCtxMenu)
  const anno = usePdfStore((s) => (s.ctxMenu?.id ? s.annotations.find((a) => a.id === s.ctxMenu?.id) ?? null : null))
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)

  // Im Fenster halten (unten/rechts nicht abschneiden).
  useLayoutEffect(() => {
    if (!ctx) return setPos(null)
    const el = ref.current
    const w = el?.offsetWidth ?? 220
    const h = el?.offsetHeight ?? 300
    setPos({
      left: Math.max(4, Math.min(ctx.x, window.innerWidth - w - 4)),
      top: Math.max(4, Math.min(ctx.y, window.innerHeight - h - 4))
    })
  }, [ctx])

  if (!ctx) return null
  const close = (): void => setCtx(null)

  return (
    <div
      className="fixed inset-0 z-[80]"
      onPointerDown={close}
      onContextMenu={(e) => {
        e.preventDefault()
        close()
      }}
    >
      <div
        ref={ref}
        className="absolute"
        style={{ left: pos?.left ?? ctx.x, top: pos?.top ?? ctx.y, visibility: pos ? 'visible' : 'hidden' }}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <Menu
          items={annotationMenu(anno)}
          onSelect={(id) => {
            close()
            runAnnoAction(id as AnnoAction, ctx.id)
          }}
        />
      </div>
    </div>
  )
}
