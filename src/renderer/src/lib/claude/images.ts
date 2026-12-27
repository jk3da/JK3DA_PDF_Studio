// Bilder für das Claude-Fenster vorbereiten: verkleinern und in ein Format bringen,
// das Claude annimmt. Alles geschieht lokal im Fenster.

import type { ChatImage } from '../../../../shared/types'

/** Längste Kante, mit der ein Bild verschickt wird (mehr bringt Claude nichts). */
const MAX_EDGE = 1568
/** Über dieser Größe (Base64-Zeichen) wird statt PNG ein JPEG verschickt. */
const MAX_PNG = 4_000_000
export const MAX_IMAGES = 6

function encode(bmp: ImageBitmap, w: number, h: number, mime: 'image/png' | 'image/jpeg'): string | null {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')
  if (!ctx) return null
  if (mime === 'image/jpeg') {
    // JPEG kennt keine Durchsichtigkeit: auf Weiß legen statt auf Schwarz.
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, w, h)
  }
  ctx.drawImage(bmp, 0, 0, w, h)
  const url = c.toDataURL(mime, 0.88)
  c.width = 0
  c.height = 0
  return url.slice(url.indexOf(',') + 1)
}

export async function toChatImage(file: Blob): Promise<ChatImage | null> {
  if (!file.type.startsWith('image/')) return null
  let bmp: ImageBitmap
  try {
    bmp = await createImageBitmap(file)
  } catch {
    return null
  }
  try {
    const k = Math.min(1, MAX_EDGE / Math.max(bmp.width, bmp.height))
    const w = Math.max(1, Math.round(bmp.width * k))
    const h = Math.max(1, Math.round(bmp.height * k))
    // Fotos bleiben JPEG; Bildschirmfotos und Grafiken bleiben verlustfrei, solange sie klein genug sind.
    if (file.type !== 'image/jpeg') {
      const png = encode(bmp, w, h, 'image/png')
      if (png && png.length <= MAX_PNG) return { mime: 'image/png', data: png }
    }
    const jpg = encode(bmp, w, h, 'image/jpeg')
    return jpg ? { mime: 'image/jpeg', data: jpg } : null
  } finally {
    bmp.close()
  }
}
