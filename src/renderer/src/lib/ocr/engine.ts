// Texterkennung direkt in der App: Tesseract als WebAssembly in einem Hintergrund-
// Thread. Programm und Sprachdaten liegen der App bei — es wird nichts geladen und
// nichts verschickt, und es braucht kein zusätzlich installiertes Programm.
import coreRelaxedUrl from 'tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js?url'
import corePlainUrl from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url'
import type { OcrLine } from './textLayer'
import { toLines, type RawBlock } from './lines'
import { patchWorkerSource } from './workerPatch'

export type OcrLang = 'deu' | 'eng' | 'deu+eng'

export const OCR_LANGS: { id: OcrLang; label: string }[] = [
  { id: 'deu', label: 'Deutsch' },
  { id: 'eng', label: 'Englisch' },
  { id: 'deu+eng', label: 'Deutsch + Englisch' }
]

/** Auflösung, in der Seiten für die Erkennung gerastert werden. */
export const OCR_DPI = 300

type Tesseract = typeof import('tesseract.js')
type TWorker = Awaited<ReturnType<Tesseract['createWorker']>>

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

const langData = new Map<string, Promise<Uint8Array>>()
/** Sprachdaten (gepackt, wie sie der App beiliegen) — je Sprache einmal geladen. */
function loadLang(code: 'deu' | 'eng'): Promise<Uint8Array> {
  let p = langData.get(code)
  if (!p) {
    const mod =
      code === 'deu'
        ? import('@tesseract.js-data/deu/4.0.0_best_int/deu.traineddata.gz?base64')
        : import('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?base64')
    p = mod.then((m) => fromBase64(m.default))
    langData.set(code, p)
    // Ein Fehlschlag soll den nächsten Versuch nicht blockieren.
    p.catch(() => langData.delete(code))
  }
  return p
}

// Kleinstes Modul, an dem sich zeigt, ob der Prozessor die schnellen Rechenwege kann.
// (Die App bringt ihren Browser-Kern selbst mit — es gibt deshalb nur zwei Fälle:
// der schnelle Weg geht, oder der Prozessor ist dafür zu alt.)
const RELAXED = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 15, 1, 13, 0, 65, 1, 253, 15, 65, 2, 253, 15, 253, 128, 2, 11])

function coreUrl(): string {
  try {
    if (WebAssembly.validate(RELAXED)) return coreRelaxedUrl
  } catch {
    /* ohne Prüfung: die langsamere, überall lauffähige Fassung */
  }
  return corePlainUrl
}

let workerScript: Promise<string> | null = null
/** Adresse des (berichtigten) Hintergrund-Skripts der Bibliothek — einmal je Sitzung erzeugt. */
function workerScriptUrl(): Promise<string> {
  if (!workerScript) {
    workerScript = import('tesseract.js/dist/worker.min.js?raw').then((m) =>
      URL.createObjectURL(new Blob([patchWorkerSource(m.default)], { type: 'text/javascript' }))
    )
    workerScript.catch(() => (workerScript = null))
  }
  return workerScript
}

/** Länger darf der Start eines Hintergrund-Threads nicht dauern. */
const START_TIMEOUT_MS = 90_000

const asError = (e: unknown): Error => (e instanceof Error ? e : new Error(typeof e === 'string' ? e : 'Die Texterkennung konnte nicht gestartet werden.'))

/** Absolute Adresse — der Hintergrund-Thread löst sonst relativ zu seiner eigenen Datei auf. */
const abs = (u: string): string => new URL(u, document.baseURI).href

export interface OcrEngine {
  /** Erkennt den Text eines Seitenbilds; `scale` = Bildpunkte je Punkt. */
  recognize: (image: HTMLCanvasElement, scale: number) => Promise<OcrLine[]>
  /** Wie viele Seiten gleichzeitig erkannt werden können. */
  size: number
  close: () => Promise<void>
}

/** Startet die Texterkennung (ein oder mehrere Hintergrund-Threads). */
export async function openOcr(lang: OcrLang, wanted = 1): Promise<OcrEngine> {
  const codes = lang.split('+') as ('deu' | 'eng')[]
  const langs = await Promise.all(codes.map(async (code) => ({ code, data: await loadLang(code) })))
  // Fertige Browser-Fassung der Bibliothek (erst beim ersten Gebrauch geladen).
  const lib = (await import('tesseract.js/dist/tesseract.esm.min.js')) as unknown as Tesseract & { default?: Tesseract }
  const createWorker = lib.createWorker ?? lib.default?.createWorker
  if (!createWorker) throw new Error('Die Texterkennung konnte nicht geladen werden.')

  const workerPath = await workerScriptUrl()
  const corePath = abs(coreUrl())

  // Scheitert der Start im Hintergrund-Thread, meldet die Bibliothek das nur über
  // `errorHandler` — ihr eigenes Versprechen bliebe für immer offen. Deshalb hier
  // ausdrücklich: Fehler oder Zeitüberschreitung beenden das Warten.
  const start = (): Promise<TWorker> =>
    new Promise<TWorker>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('Die Texterkennung startet nicht.')), START_TIMEOUT_MS)
      const fail = (e: unknown): void => {
        window.clearTimeout(timer)
        reject(asError(e))
      }
      createWorker(langs as unknown as string[], 1, {
        workerPath,
        corePath,
        workerBlobURL: false,
        // Nichts zwischenspeichern, nichts nachladen: alles Nötige liegt bei.
        cacheMethod: 'none',
        gzip: true,
        errorHandler: fail
      }).then((w) => {
        window.clearTimeout(timer)
        resolve(w)
      }, fail)
    })

  const size = Math.max(1, Math.min(wanted, 4))
  const workers: TWorker[] = []
  try {
    for (let i = 0; i < size; i++) {
      const w = await start()
      workers.push(w)
      await w.setParameters({ user_defined_dpi: String(OCR_DPI) })
    }
  } catch (e) {
    await Promise.all(workers.map((w) => w.terminate().catch(() => undefined)))
    throw e
  }

  const idle = workers.slice()
  const waiting: ((w: TWorker) => void)[] = []
  const take = (): Promise<TWorker> => {
    const w = idle.pop()
    return w ? Promise.resolve(w) : new Promise((ok) => waiting.push(ok))
  }
  const give = (w: TWorker): void => {
    const next = waiting.shift()
    if (next) next(w)
    else idle.push(w)
  }

  return {
    size,
    recognize: async (image, scale) => {
      const w = await take()
      try {
        const res = await w.recognize(image, {}, { text: false, blocks: true })
        return toLines((res.data as unknown as { blocks: RawBlock[] | null }).blocks, scale)
      } finally {
        give(w)
      }
    },
    close: async () => {
      await Promise.all(workers.map((w) => w.terminate().catch(() => undefined)))
    }
  }
}
