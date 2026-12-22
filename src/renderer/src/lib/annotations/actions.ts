// Gemeinsame Aktionen auf Anmerkungen — von Kontextmenü, Kommentarliste,
// Format-Leiste und Tastenkürzeln genutzt, damit überall dasselbe passiert.
import { usePdfStore } from '../state/store'
import type { Annotation } from './types'
import type { MenuItem } from '../../components/ui/components'

export type AnnoAction =
  | 'edit'
  | 'copy'
  | 'cut'
  | 'paste'
  | 'duplicate'
  | 'front'
  | 'back'
  | 'properties'
  | 'delete'

/** Seite sichtbar machen (layout-bewusst). */
export function showPage(page: number): void {
  const s = usePdfStore.getState()
  if (s.layoutMode === 'single') s.setCurrentPage(page)
  else document.getElementById(`pdf-page-${page}`)?.scrollIntoView({ block: 'nearest' })
}

/** Text/Notiz in den Bearbeiten-Modus bringen. */
export function editAnnotation(id: string): void {
  const s = usePdfStore.getState()
  const a = s.annotations.find((x) => x.id === id)
  if (!a || (a.type !== 'text' && a.type !== 'note')) return
  if (s.tool !== 'select') s.setTool('select')
  showPage(a.page)
  s.selectAnnotation(id)
  s.setEditingId(id)
}

export function runAnnoAction(action: AnnoAction, id: string | null): void {
  const s = usePdfStore.getState()
  switch (action) {
    case 'paste':
      if (s.pasteAnnotation()) s.setStatus('Eingefügt')
      return
    case 'edit':
      if (id) editAnnotation(id)
      return
  }
  if (!id) return
  switch (action) {
    case 'copy':
      s.copyAnnotation(id)
      s.setStatus('Kopiert')
      break
    case 'cut':
      s.cutAnnotation(id)
      s.setStatus('Ausgeschnitten')
      break
    case 'duplicate':
      s.duplicateAnnotation(id)
      break
    case 'front':
      s.bringToFront(id)
      break
    case 'back':
      s.sendToBack(id)
      break
    case 'properties':
      s.selectAnnotation(id)
      s.setRightTab('properties')
      break
    case 'delete':
      s.removeAnnotation(id)
      break
  }
}

export function annotationMenu(a: Annotation | null): MenuItem[] {
  const canPaste = usePdfStore.getState().hasClipboard()
  if (!a) {
    return [{ id: 'paste', label: 'Einfügen', icon: 'duplicate', shortcut: ['Strg', 'V'], disabled: !canPaste }]
  }
  const editable = a.type === 'text' || a.type === 'note'
  return [
    ...(editable ? [{ id: 'edit', label: 'Text bearbeiten', icon: 'text', shortcut: ['Enter'] } as MenuItem] : []),
    { id: 'properties', label: 'Eigenschaften', icon: 'settings' },
    { id: 'd0', label: '', divider: true },
    { id: 'cut', label: 'Ausschneiden', icon: 'split', shortcut: ['Strg', 'X'] },
    { id: 'copy', label: 'Kopieren', icon: 'duplicate', shortcut: ['Strg', 'C'] },
    { id: 'paste', label: 'Einfügen', icon: 'duplicate', shortcut: ['Strg', 'V'], disabled: !canPaste },
    { id: 'duplicate', label: 'Duplizieren', icon: 'duplicate', shortcut: ['Strg', 'D'] },
    { id: 'd1', label: '', divider: true },
    { id: 'front', label: 'In den Vordergrund', icon: 'bring-front', shortcut: ['Strg', 'Umschalt', '↑'] },
    { id: 'back', label: 'In den Hintergrund', icon: 'send-back', shortcut: ['Strg', 'Umschalt', '↓'] },
    { id: 'd2', label: '', divider: true },
    { id: 'delete', label: 'Löschen', icon: 'delete', shortcut: ['Entf'], danger: true }
  ]
}
