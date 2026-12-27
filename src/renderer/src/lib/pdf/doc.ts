import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFObject,
  PDFPageLeaf,
  PDFRef,
  PDFStream,
  PDFString,
  PDFHexString
} from 'pdf-lib'

/**
 * Gemeinsame Basis für alle Eingriffe ins PDF: Laden ohne Nebenwirkungen und
 * "Chirurgie" am Dokument (Seitenbaum, Formularfelder, Gliederung), die den
 * Rest des Dokuments unangetastet lässt und nichts Entferntes in der Datei
 * zurücklässt.
 */

const N = (s: string): PDFName => PDFName.of(s)
const K = {
  Type: N('Type'),
  Parent: N('Parent'),
  Kids: N('Kids'),
  Count: N('Count'),
  Pages: N('Pages'),
  Contents: N('Contents'),
  Resources: N('Resources'),
  MediaBox: N('MediaBox'),
  CropBox: N('CropBox'),
  Rotate: N('Rotate'),
  Annots: N('Annots'),
  Subtype: N('Subtype'),
  P: N('P'),
  Popup: N('Popup'),
  IRT: N('IRT'),
  AcroForm: N('AcroForm'),
  Fields: N('Fields'),
  CO: N('CO'),
  XFA: N('XFA'),
  Outlines: N('Outlines'),
  First: N('First'),
  Last: N('Last'),
  Next: N('Next'),
  Prev: N('Prev'),
  Dest: N('Dest'),
  A: N('A'),
  S: N('S'),
  D: N('D'),
  Dests: N('Dests'),
  Names: N('Names'),
  StructParents: N('StructParents'),
  B: N('B')
}

/**
 * Lädt ein PDF, ohne Producer und Änderungsdatum anzufassen. pdf-lib setzt beides
 * sonst bei jedem Laden neu — das widerspricht dem verlustfreien Arbeiten und
 * würde entfernte Metadaten beim nächsten Speichern wieder einführen.
 */
export async function loadPdf(bytes: Uint8Array): Promise<PDFDocument> {
  try {
    return await PDFDocument.load(bytes, { updateMetadata: false })
  } catch (e) {
    if (e instanceof Error && /encrypted/i.test(e.message)) {
      throw new Error('Dieses PDF ist geschützt und kann so nicht bearbeitet werden (Passwortschutz).')
    }
    throw e
  }
}

/**
 * Sammelt alle Änderungen am Objektbaum, damit sie sich zurücknehmen lassen.
 * Nötig für "In Einzelseiten aufteilen": ein Dokument laden, je Seite kurz
 * umbauen, speichern, zurücksetzen — statt es hundertmal neu zu parsen.
 */
export class Surgery {
  private undo: Array<() => void> = []

  constructor(readonly doc: PDFDocument) {}

  get ctx(): PDFDocument['context'] {
    return this.doc.context
  }

  set(d: PDFDict, key: PDFName, value: PDFObject): void {
    const old = d.get(key, true)
    this.undo.push(() => (old === undefined ? d.delete(key) : d.set(key, old)))
    d.set(key, value)
  }

  del(d: PDFDict, key: PDFName): void {
    const old = d.get(key, true)
    if (old === undefined) return
    this.undo.push(() => d.set(key, old))
    d.delete(key)
  }

  /** Entfernt alle Einträge außer den genannten. */
  clear(d: PDFDict, keep: PDFName[] = []): void {
    for (const [k] of d.entries()) if (!keep.includes(k)) this.del(d, k)
  }

  register(obj: PDFObject): PDFRef {
    const ref = this.ctx.register(obj)
    this.undo.push(() => this.ctx.delete(ref))
    return ref
  }

  drop(ref: PDFRef): void {
    const obj = this.ctx.lookup(ref)
    if (!obj) return
    this.undo.push(() => this.ctx.assign(ref, obj))
    this.ctx.delete(ref)
  }

  rollback(): void {
    while (this.undo.length) this.undo.pop()!()
  }
}

/**
 * Entfernt alle Objekte, die vom Dokument aus nicht mehr erreichbar sind.
 * pdf-lib schreibt sonst auch verwaiste Objekte in die Datei — der Inhalt
 * gelöschter oder geschwärzter Seiten bliebe unsichtbar erhalten.
 */
export function collectGarbage(s: Surgery): number {
  const ctx = s.ctx
  const seen = new Set<PDFRef>()
  const stack: PDFObject[] = []
  const t = ctx.trailerInfo
  for (const o of [t.Root, t.Info, t.Encrypt, t.ID]) if (o) stack.push(o)
  while (stack.length) {
    const o = stack.pop()!
    if (o instanceof PDFRef) {
      if (seen.has(o)) continue
      seen.add(o)
      const target = ctx.lookup(o)
      if (target) stack.push(target)
    } else if (o instanceof PDFDict) {
      for (const [, v] of o.entries()) stack.push(v)
    } else if (o instanceof PDFArray) {
      for (let i = 0; i < o.size(); i++) stack.push(o.get(i))
    } else if (o instanceof PDFStream) {
      stack.push(o.dict)
    }
  }
  let removed = 0
  for (const [ref] of ctx.enumerateIndirectObjects()) {
    if (!seen.has(ref)) {
      s.drop(ref)
      removed++
    }
  }
  return removed
}

/** Vererbte Seiten-Eigenschaften (Größe, Drehung, Ressourcen) direkt in die Seite schreiben. */
function materializeInherited(s: Surgery, leaf: PDFPageLeaf): void {
  for (const key of [K.Resources, K.MediaBox, K.CropBox, K.Rotate]) {
    if (leaf.get(key)) continue
    const v = leaf.getInheritableAttribute(key)
    if (v) s.set(leaf, key, v)
  }
}

function lookupDict(ctx: PDFDocument['context'], o: PDFObject | undefined): PDFDict | undefined {
  const r = o instanceof PDFRef ? ctx.lookup(o) : o
  return r instanceof PDFDict ? r : undefined
}

function lookupArray(ctx: PDFDocument['context'], o: PDFObject | undefined): PDFArray | undefined {
  const r = o instanceof PDFRef ? ctx.lookup(o) : o
  return r instanceof PDFArray ? r : undefined
}

const isWidget = (d: PDFDict): boolean => d.get(K.Subtype) === N('Widget')

/**
 * Kopie einer Seite im selben Dokument. Inhalt und Ressourcen werden geteilt
 * (kein Aufblähen); Formular-Widgets der Kopie verlieren die Feldbindung und
 * bleiben als festes Erscheinungsbild sichtbar.
 */
function clonePage(s: Surgery, srcRef: PDFRef): PDFRef {
  const ctx = s.ctx
  const src = ctx.lookup(srcRef) as PDFPageLeaf
  const copy = src.clone(ctx)
  const ref = s.register(copy)

  // Eigenes Inhalts-Array: späteres Einbrennen darf nur diese Seite treffen.
  const contents = src.get(K.Contents)
  const resolved = contents instanceof PDFRef ? ctx.lookup(contents) : contents
  if (resolved instanceof PDFArray) copy.set(K.Contents, ctx.obj(resolved.asArray().slice()))
  else if (contents instanceof PDFRef) copy.set(K.Contents, ctx.obj([contents]))

  const res = lookupDict(ctx, src.get(K.Resources))
  if (res) {
    const r2 = res.clone(ctx)
    for (const sub of ['Font', 'XObject', 'ExtGState']) {
      const d = lookupDict(ctx, res.get(N(sub)))
      if (d) r2.set(N(sub), d.clone(ctx))
    }
    copy.set(K.Resources, r2)
  }

  const annots = lookupArray(ctx, src.get(K.Annots))
  if (annots) {
    const out: PDFRef[] = []
    for (let i = 0; i < annots.size(); i++) {
      const a = lookupDict(ctx, annots.get(i))
      if (!a || a.get(K.Subtype) === K.Popup) continue
      const c = a.clone(ctx)
      c.set(K.P, ref)
      c.delete(K.Parent)
      c.delete(K.Popup)
      c.delete(K.IRT)
      out.push(s.register(c))
    }
    copy.set(K.Annots, ctx.obj(out))
  }
  copy.delete(K.StructParents)
  copy.delete(K.B)
  return ref
}

/** Sammelt die Widget-Objekte (Formularfeld-Darstellungen) der genannten Seiten. */
function widgetsOf(ctx: PDFDocument['context'], leaves: PDFPageLeaf[]): Set<PDFDict> {
  const out = new Set<PDFDict>()
  for (const leaf of leaves) {
    const annots = lookupArray(ctx, leaf.get(K.Annots))
    if (!annots) continue
    for (let i = 0; i < annots.size(); i++) {
      const a = lookupDict(ctx, annots.get(i))
      if (a && isWidget(a)) out.add(a)
    }
  }
  return out
}

/**
 * Entfernt die Formularfelder der genannten Seiten aus dem Formular des Dokuments
 * (samt Wert). Felder mit Darstellungen auf anderen Seiten bleiben dort erhalten.
 */
function detachFields(s: Surgery, removed: PDFPageLeaf[], removedRefs: Set<PDFRef>): void {
  const ctx = s.ctx
  const form = lookupDict(ctx, s.doc.catalog.get(K.AcroForm))
  if (!form) return
  const gone = widgetsOf(ctx, removed)
  let changed = false
  const guard = new Set<PDFDict>()

  // true = Knoten bleibt.
  const keep = (o: PDFObject): boolean => {
    const d = lookupDict(ctx, o)
    if (!d) return false
    if (guard.has(d)) return true
    guard.add(d)
    const kids = lookupArray(ctx, d.get(K.Kids))
    if (kids && kids.size() > 0) {
      const all = kids.asArray()
      const left = all.filter(keep)
      if (left.length === all.length) return true
      changed = true
      if (left.length === 0) return false
      s.set(d, K.Kids, ctx.obj(left))
      return true
    }
    const p = d.get(K.P)
    const dead = gone.has(d) || (p instanceof PDFRef && removedRefs.has(p))
    if (dead) changed = true
    return !dead
  }

  const fields = lookupArray(ctx, form.get(K.Fields))
  if (fields) {
    const all = fields.asArray()
    const left = all.filter(keep)
    if (left.length !== all.length) s.set(form, K.Fields, ctx.obj(left))
  }
  if (!changed) return
  // Berechnungsreihenfolge und XFA-Daten können entfernte Felder (samt Werten) enthalten.
  s.del(form, K.CO)
  s.del(form, K.XFA)
}

/** Löst ein Sprungziel (direkt, benannt oder als Aktion) zur Zielseite auf. */
function destPage(doc: PDFDocument, holder: PDFDict): PDFRef | null {
  const ctx = doc.context
  let dest: PDFObject | undefined = holder.get(K.Dest)
  if (!dest) {
    const action = lookupDict(ctx, holder.get(K.A))
    if (action && action.get(K.S) === N('GoTo')) dest = action.get(K.D)
  }
  if (dest instanceof PDFRef) dest = ctx.lookup(dest)
  if (dest instanceof PDFName || dest instanceof PDFString || dest instanceof PDFHexString) {
    dest = namedDest(doc, dest.decodeText())
  }
  if (dest instanceof PDFDict) dest = dest.get(K.D)
  const arr = lookupArray(ctx, dest)
  const first = arr && arr.size() > 0 ? arr.get(0) : undefined
  return first instanceof PDFRef ? first : null
}

function namedDest(doc: PDFDocument, name: string): PDFObject | undefined {
  const ctx = doc.context
  const old = lookupDict(ctx, doc.catalog.get(K.Dests))
  if (old) {
    const hit = old.get(N(name))
    if (hit) return hit instanceof PDFRef ? ctx.lookup(hit) : hit
  }
  const names = lookupDict(ctx, doc.catalog.get(K.Names))
  const root = names ? lookupDict(ctx, names.get(K.Dests)) : undefined
  const seen = new Set<PDFDict>()
  const walk = (node: PDFDict | undefined): PDFObject | undefined => {
    if (!node || seen.has(node)) return undefined
    seen.add(node)
    const list = lookupArray(ctx, node.get(K.Names))
    if (list) {
      for (let i = 0; i + 1 < list.size(); i += 2) {
        const key = list.lookup(i)
        const text = key instanceof PDFString || key instanceof PDFHexString ? key.decodeText() : null
        if (text === name) return list.lookup(i + 1)
      }
    }
    const kids = lookupArray(ctx, node.get(K.Kids))
    if (kids) {
      for (let i = 0; i < kids.size(); i++) {
        const r = walk(lookupDict(ctx, kids.get(i)))
        if (r) return r
      }
    }
    return undefined
  }
  return walk(root)
}

/** Entfernt Lesezeichen, die auf entfernte Seiten zeigen (Kinder mit gültigem Ziel bleiben). */
function pruneOutline(s: Surgery, removedRefs: Set<PDFRef>): void {
  const ctx = s.ctx
  const doc = s.doc
  const root = lookupDict(ctx, doc.catalog.get(K.Outlines))
  if (!root) return
  const guard = new Set<PDFDict>()

  // Liefert die Anzahl sichtbarer Nachfahren (für /Count).
  const process = (parent: PDFDict): number => {
    const kids: { ref: PDFObject; dict: PDFDict }[] = []
    let cur = parent.get(K.First)
    while (cur) {
      const d = lookupDict(ctx, cur)
      if (!d || guard.has(d)) break
      guard.add(d)
      kids.push({ ref: cur, dict: d })
      cur = d.get(K.Next)
    }
    const kept: { ref: PDFObject; dict: PDFDict; open: number }[] = []
    for (const k of kids) {
      const inner = process(k.dict)
      const target = destPage(doc, k.dict)
      const dead = target !== null && removedRefs.has(target)
      if (dead && !k.dict.get(K.First)) continue
      if (dead) {
        s.del(k.dict, K.Dest)
        s.del(k.dict, K.A)
      }
      kept.push({ ...k, open: inner })
    }
    if (kept.length !== kids.length) {
      if (kept.length === 0) {
        s.del(parent, K.First)
        s.del(parent, K.Last)
      } else {
        s.set(parent, K.First, kept[0].ref)
        s.set(parent, K.Last, kept[kept.length - 1].ref)
        kept.forEach((k, i) => {
          if (i === 0) s.del(k.dict, K.Prev)
          else s.set(k.dict, K.Prev, kept[i - 1].ref)
          if (i === kept.length - 1) s.del(k.dict, K.Next)
          else s.set(k.dict, K.Next, kept[i + 1].ref)
        })
      }
    }
    const total = kept.reduce((n, k) => n + 1 + Math.max(0, k.open), 0)
    const old = parent.get(K.Count)
    const closed = old instanceof PDFNumber && old.asNumber() < 0
    if (total === 0) s.del(parent, K.Count)
    else if (!(old instanceof PDFNumber) || Math.abs(old.asNumber()) !== total) s.set(parent, K.Count, PDFNumber.of(closed ? -total : total))
    return closed ? 0 : total
  }

  process(root)
  if (!root.get(K.First)) s.del(doc.catalog, K.Outlines)
}

/** Entfernt Verweise (Links) auf entfernte Seiten von den verbleibenden Seiten. */
function pruneLinks(s: Surgery, kept: PDFPageLeaf[], removedRefs: Set<PDFRef>): void {
  const ctx = s.ctx
  for (const leaf of kept) {
    const annots = lookupArray(ctx, leaf.get(K.Annots))
    if (!annots) continue
    const all = annots.asArray()
    const left = all.filter((o) => {
      const a = lookupDict(ctx, o)
      if (!a || a.get(K.Subtype) !== N('Link')) return true
      const target = destPage(s.doc, a)
      return !(target !== null && removedRefs.has(target))
    })
    if (left.length !== all.length) s.set(leaf, K.Annots, ctx.obj(left))
  }
}

/**
 * Ordnet die Seiten neu: `order` nennt die Quell-Seiten (0-basiert) in der neuen
 * Reihenfolge. Fehlende Seiten werden gelöscht, doppelte dupliziert. Alles
 * andere im Dokument — Formular, Gliederung, Metadaten — bleibt erhalten;
 * von gelöschten Seiten bleibt nichts in der Datei zurück.
 */
export function arrangePages(s: Surgery, order: number[]): void {
  const doc = s.doc
  const ctx = s.ctx
  const pages = doc.getPages()
  const refs = pages.map((p) => p.ref)
  const leaves = pages.map((p) => p.node)
  const valid = order.filter((i) => Number.isInteger(i) && i >= 0 && i < pages.length)
  if (valid.length === 0) throw new Error('Mindestens eine Seite muss übrig bleiben.')

  leaves.forEach((l) => materializeInherited(s, l))

  const used = new Set<number>()
  const out: PDFRef[] = []
  for (const i of valid) {
    if (used.has(i)) out.push(clonePage(s, refs[i]))
    else {
      used.add(i)
      out.push(refs[i])
    }
  }

  const removed = leaves.filter((_, i) => !used.has(i))
  if (removed.length > 0) {
    const removedRefs = new Set(refs.filter((_, i) => !used.has(i)))
    detachFields(s, removed, removedRefs)
    pruneOutline(s, removedRefs)
    pruneLinks(s, leaves.filter((_, i) => used.has(i)), removedRefs)
    // Seitenobjekt leeren: selbst wenn noch etwas darauf zeigt, ist der Inhalt weg.
    for (const leaf of removed) s.clear(leaf, [K.Type])
  }

  // Flacher Seitenbaum unter der Wurzel.
  let pagesRef = doc.catalog.get(K.Pages)
  const root = doc.catalog.Pages()
  if (!(pagesRef instanceof PDFRef)) {
    pagesRef = s.register(root)
    s.set(doc.catalog, K.Pages, pagesRef)
  }
  for (const key of [K.Resources, K.MediaBox, K.CropBox, K.Rotate]) s.del(root, key)
  s.set(root, K.Kids, ctx.obj(out))
  s.set(root, K.Count, PDFNumber.of(out.length))
  for (const ref of out) {
    const leaf = ctx.lookup(ref)
    if (leaf instanceof PDFDict) s.set(leaf, K.Parent, pagesRef)
  }
  collectGarbage(s)
}

/**
 * Ersetzt den Inhalt einer Seite vollständig (für die Schwärzung): Das Seitenobjekt
 * bleibt — Lesezeichen und Links dorthin funktionieren weiter —, aber Inhalt,
 * Ressourcen, Anmerkungen und Formularfelder der Seite sind danach entfernt.
 * Der Aufrufer zeichnet anschließend den neuen Inhalt (das Bild) auf die Seite.
 */
export function resetPage(s: Surgery, pageIndex: number, width: number, height: number): void {
  const page = s.doc.getPages()[pageIndex]
  const leaf = page.node
  detachFields(s, [leaf], new Set([page.ref]))
  s.clear(leaf, [K.Type, K.Parent])
  const ctx = s.ctx
  const box = ctx.obj([0, 0, width, height])
  s.set(leaf, K.MediaBox, box)
  s.set(leaf, K.CropBox, ctx.obj([0, 0, width, height]))
  s.set(leaf, K.Rotate, PDFNumber.of(0))
  s.set(leaf, K.Resources, ctx.obj({}))
}

/** Zielangabe (Array) eines Links, falls direkt vorhanden — benannte Ziele bleiben außen vor. */
function linkDestArray(ctx: PDFDocument['context'], a: PDFDict): PDFArray | undefined {
  const direct = lookupArray(ctx, a.get(K.Dest))
  if (direct) return direct
  const action = lookupDict(ctx, a.get(K.A))
  return action && action.get(K.S) === N('GoTo') ? lookupArray(ctx, action.get(K.D)) : undefined
}

/**
 * Bereitet ein Quelldokument aufs Seiten-Kopieren vor. pdf-lib kopiert alles mit,
 * was von einer Seite aus erreichbar ist — über /P, Artikel-Ketten und Link-Ziele
 * also auch ganze andere Seiten als unsichtbare Zweitkopien. Die Verweise werden
 * deshalb gekappt bzw. durch die Seitennummer ersetzt (siehe fixCopiedPages).
 * Verändert nur das geladene Quelldokument im Speicher.
 */
export function prepareSourceForCopy(src: PDFDocument): void {
  const ctx = src.context
  const pages = src.getPages()
  const index = new Map<PDFRef, number>()
  pages.forEach((p, i) => index.set(p.ref, i))
  for (const page of pages) {
    page.node.delete(K.B)
    const annots = lookupArray(ctx, page.node.get(K.Annots))
    if (!annots) continue
    for (let i = 0; i < annots.size(); i++) {
      const a = lookupDict(ctx, annots.get(i))
      if (!a) continue
      a.delete(K.P)
      if (a.get(K.Subtype) !== N('Link')) continue
      const dest = linkDestArray(ctx, a)
      const first = dest && dest.size() > 0 ? dest.get(0) : undefined
      if (dest && first instanceof PDFRef) {
        const n = index.get(first)
        if (n !== undefined) dest.set(0, PDFNumber.of(n))
      }
    }
  }
}

/**
 * Nach dem Kopieren: /P wieder auf die neue Seite setzen und Link-Ziele von der
 * Seitennummer zurück auf die kopierte Seite (oder entfernen, wenn sie fehlt).
 * `pageRefs[i]` ist die Kopie der Quellseite `sourceIndices[i]`.
 */
export function fixCopiedPages(s: Surgery, pageRefs: PDFRef[], sourceIndices: number[]): void {
  const ctx = s.ctx
  const bySource = new Map<number, PDFRef>()
  sourceIndices.forEach((src, i) => {
    if (!bySource.has(src)) bySource.set(src, pageRefs[i])
  })
  for (const ref of pageRefs) {
    const leaf = lookupDict(ctx, ref)
    const annots = leaf ? lookupArray(ctx, leaf.get(K.Annots)) : undefined
    if (!leaf || !annots) continue
    const keep: PDFObject[] = []
    for (const o of annots.asArray()) {
      const a = lookupDict(ctx, o)
      if (!a) continue
      a.set(K.P, ref)
      if (a.get(K.Subtype) === N('Link')) {
        const dest = linkDestArray(ctx, a)
        const first = dest && dest.size() > 0 ? dest.get(0) : undefined
        if (dest && first instanceof PDFNumber) {
          const target = bySource.get(first.asNumber())
          if (!target) continue
          dest.set(0, target)
        }
      }
      keep.push(o)
    }
    if (keep.length !== annots.size()) leaf.set(K.Annots, ctx.obj(keep))
  }
}

/**
 * Hängt die Formularfelder frisch kopierter Seiten ins Formular des Dokuments ein,
 * damit sie ausfüllbar bleiben. Gleichnamige Felder bekommen einen Zusatz.
 */
export function adoptFields(s: Surgery, pageRefs: PDFRef[], sourceForm: PDFDict | undefined, copy: (o: PDFObject) => PDFObject): void {
  const ctx = s.ctx
  const roots: PDFRef[] = []
  const seen = new Set<PDFRef>()
  for (const ref of pageRefs) {
    const leaf = lookupDict(ctx, ref)
    const annots = leaf ? lookupArray(ctx, leaf.get(K.Annots)) : undefined
    if (!annots) continue
    for (let i = 0; i < annots.size(); i++) {
      let cur = annots.get(i)
      const first = lookupDict(ctx, cur)
      if (!first || !isWidget(first) || !(cur instanceof PDFRef)) continue
      // Zur Wurzel des Feldes hochlaufen.
      for (let depth = 0; depth < 50; depth++) {
        const parent = lookupDict(ctx, cur)?.get(K.Parent)
        if (!(parent instanceof PDFRef)) break
        cur = parent
      }
      if (cur instanceof PDFRef && !seen.has(cur)) {
        seen.add(cur)
        roots.push(cur)
      }
    }
  }
  if (roots.length === 0) return

  let form = lookupDict(ctx, s.doc.catalog.get(K.AcroForm))
  if (!form) {
    form = ctx.obj({}) as PDFDict
    for (const key of ['DA', 'DR', 'Q']) {
      const v = sourceForm?.get(N(key))
      if (v) form.set(N(key), copy(v))
    }
    s.set(s.doc.catalog, K.AcroForm, s.register(form))
  }
  const fields = lookupArray(ctx, form.get(K.Fields))
  const existing = fields ? fields.asArray() : []
  const T = N('T')
  const nameOf = (o: PDFObject): string | null => {
    const t = lookupDict(ctx, o)?.lookup(T)
    return t instanceof PDFString || t instanceof PDFHexString ? t.decodeText() : null
  }
  const taken = new Set(existing.map(nameOf).filter((n): n is string => n !== null))
  for (const r of roots) {
    const name = nameOf(r)
    if (name === null) continue
    let unique = name
    for (let n = 2; taken.has(unique); n++) unique = `${name}_${n}`
    if (unique !== name) s.set(lookupDict(ctx, r)!, T, PDFHexString.fromText(unique))
    taken.add(unique)
  }
  s.set(form, K.Fields, ctx.obj([...existing, ...roots]))
}

/** Dokumentweite Daten, die Text entfernter Seiten enthalten können (Struktur, XFA, Programmdaten). */
export function stripHiddenText(s: Surgery): void {
  const cat = s.doc.catalog
  for (const key of ['StructTreeRoot', 'MarkInfo', 'PieceInfo']) s.del(cat, N(key))
  const form = lookupDict(s.ctx, cat.get(K.AcroForm))
  if (form) s.del(form, K.XFA)
}
