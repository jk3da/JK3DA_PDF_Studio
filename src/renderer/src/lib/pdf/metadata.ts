import { PDFArray, PDFDict, PDFName, PDFRef, PDFStream } from 'pdf-lib'
import { Surgery, collectGarbage, loadPdf } from './doc'

export interface Metadata {
  title: string
  author: string
  subject: string
  keywords: string
  creator: string
  producer: string
  creationDate: string
  modDate: string
}

function safe<T>(fn: () => T | undefined, fallback: T): T {
  try {
    return fn() ?? fallback
  } catch {
    return fallback
  }
}

export async function readMetadata(bytes: Uint8Array): Promise<Metadata> {
  const doc = await loadPdf(bytes)
  const fmt = (d?: Date): string => (d ? d.toISOString().slice(0, 19).replace('T', ' ') : '')
  return {
    title: safe(() => doc.getTitle(), ''),
    author: safe(() => doc.getAuthor(), ''),
    subject: safe(() => doc.getSubject(), ''),
    keywords: safe(() => doc.getKeywords(), ''),
    creator: safe(() => doc.getCreator(), ''),
    producer: safe(() => doc.getProducer(), ''),
    creationDate: safe(() => fmt(doc.getCreationDate()), ''),
    modDate: safe(() => fmt(doc.getModificationDate()), '')
  }
}

/**
 * Schreibt die Info-Felder. Der XMP-Block des Dokuments wird dabei entfernt:
 * er enthält dieselben Angaben ein zweites Mal und würde sonst mit den alten
 * Werten widersprechen (manche Programme zeigen bevorzugt XMP).
 */
export async function writeMetadata(
  bytes: Uint8Array,
  meta: Partial<Metadata>
): Promise<Uint8Array> {
  const doc = await loadPdf(bytes)
  if (meta.title !== undefined) doc.setTitle(meta.title)
  if (meta.author !== undefined) doc.setAuthor(meta.author)
  if (meta.subject !== undefined) doc.setSubject(meta.subject)
  if (meta.keywords !== undefined)
    doc.setKeywords(meta.keywords ? meta.keywords.split(',').map((k) => k.trim()) : [])
  if (meta.creator !== undefined) doc.setCreator(meta.creator)
  if (meta.producer !== undefined) doc.setProducer(meta.producer)
  doc.catalog.delete(PDFName.of('Metadata'))
  collectGarbage(new Surgery(doc))
  return doc.save()
}

/**
 * Entfernt ALLE Metadaten: das komplette Info-Verzeichnis (Titel, Autor, Programm,
 * Datumsangaben, firmeneigene Einträge) und sämtliche XMP-Blöcke — auch die an
 * Seiten und eingebetteten Bildern (dort stehen z. B. Kamera und GPS) — sowie
 * programmeigene Zusatzdaten (PieceInfo).
 */
export async function scrubMetadata(bytes: Uint8Array): Promise<Uint8Array> {
  const doc = await loadPdf(bytes)
  const ctx = doc.context
  const drop = [PDFName.of('Metadata'), PDFName.of('PieceInfo'), PDFName.of('LastModified')]

  const info = ctx.trailerInfo.Info
  const infoDict = info instanceof PDFRef ? ctx.lookup(info) : info
  if (infoDict instanceof PDFDict) for (const [k] of infoDict.entries()) infoDict.delete(k)

  const strip = (d: PDFDict): void => drop.forEach((k) => d.delete(k))
  for (const [, obj] of ctx.enumerateIndirectObjects()) {
    if (obj instanceof PDFDict) strip(obj)
    else if (obj instanceof PDFStream) strip(obj.dict)
    else if (obj instanceof PDFArray) {
      for (let i = 0; i < obj.size(); i++) {
        const el = obj.get(i)
        if (el instanceof PDFDict) strip(el)
      }
    }
  }
  collectGarbage(new Surgery(doc))
  return doc.save()
}
