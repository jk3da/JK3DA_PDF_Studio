import { useCallback, useEffect, useRef, type RefObject } from 'react'

/** Meldet, ob ein Element in der Nähe des sichtbaren Bereichs liegt. Gibt das Abmelden zurück. */
export type Watch = (el: Element, cb: (near: boolean) => void) => () => void

/**
 * Ein gemeinsamer Beobachter für viele Elemente eines scrollenden Bereichs:
 * jedes Element erfährt, ob es (mit Vorlauf `rootMargin`) im Blick ist.
 * So wird in langen Listen nur aufgebaut, was gerade gebraucht wird.
 */
export function useNearWatch(root: RefObject<Element>, rootMargin: string): Watch {
  const io = useRef<IntersectionObserver | null>(null)
  const watchers = useRef(new Map<Element, (near: boolean) => void>())

  const watch = useCallback<Watch>(
    (el, cb) => {
      // Der Bereich kann neu entstanden sein (z. B. nach einem Wechsel der Ansicht).
      if (io.current && io.current.root !== root.current) {
        io.current.disconnect()
        io.current = null
      }
      io.current ??= new IntersectionObserver(
        (entries) => {
          for (const e of entries) watchers.current.get(e.target)?.(e.isIntersecting)
        },
        { root: root.current, rootMargin }
      )
      watchers.current.set(el, cb)
      io.current.observe(el)
      return () => {
        watchers.current.delete(el)
        io.current?.unobserve(el)
      }
    },
    [root, rootMargin]
  )

  useEffect(
    () => () => {
      io.current?.disconnect()
      io.current = null
    },
    []
  )

  return watch
}
