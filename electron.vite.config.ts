import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import { thirdPartyLicenses } from './scripts/vite-licenses'

/**
 * `import daten from './datei?base64'` liefert den Dateiinhalt als Base64-Text,
 * fest im Programm. Für Daten, die die App braucht, ohne irgendetwas nachzuladen
 * (Sprachdaten der Texterkennung) — in der Entwicklung wie im fertigen Programm gleich.
 */
function base64Files(): Plugin {
  const QUERY = '?base64'
  const PREFIX = '\0base64:'
  return {
    name: 'jk3da-base64-files',
    enforce: 'pre',
    async resolveId(source, importer) {
      if (!source.endsWith(QUERY)) return null
      const found = await this.resolve(source.slice(0, -QUERY.length), importer, { skipSelf: true })
      return found ? PREFIX + found.id : null
    },
    load(id) {
      if (!id.startsWith(PREFIX)) return null
      return `export default ${JSON.stringify(readFileSync(id.slice(PREFIX.length)).toString('base64'))}`
    }
  }
}

/**
 * Im fertigen Programm gilt eine strengere Inhalts-Richtlinie als in der Entwicklung:
 * kein frei ausführbarer Text (»unsafe-eval«) und keine Verbindung zum Entwicklungs-Server.
 * WebAssembly (Texterkennung) bleibt über die eigens dafür gedachte Freigabe erlaubt.
 */
function productionCsp(): Plugin {
  return {
    name: 'jk3da-production-csp',
    apply: 'build',
    transformIndexHtml(html) {
      // Nur die Richtlinie selbst anfassen (der Kommentar darüber nennt dieselben Wörter).
      const META = /(http-equiv="Content-Security-Policy"\s+content=")([^"]*)(")/
      const found = META.exec(html)
      if (!found) throw new Error('Inhalts-Richtlinie in index.html nicht gefunden.')
      const policy = found[2].replace("script-src 'self' 'unsafe-eval'", "script-src 'self' 'wasm-unsafe-eval'").replace("connect-src 'self' ws:", "connect-src 'self'")
      if (policy.includes("'unsafe-eval'") || policy.includes('ws:') || !policy.includes("'wasm-unsafe-eval'")) {
        throw new Error('Inhalts-Richtlinie in index.html nicht wie erwartet — bitte prüfen.')
      }
      return html.replace(META, (_m, a: string, _p: string, c: string) => a + policy + c)
    }
  }
}

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()]
  },
  preload: {
    plugins: [externalizeDepsPlugin()]
  },
  renderer: {
    resolve: {
      alias: {
        '@': resolve(__dirname, 'src/renderer/src'),
        '@shared': resolve(__dirname, 'src/shared')
      }
    },
    plugins: [base64Files(), react(), productionCsp(), thirdPartyLicenses({ attachedDir: resolve(__dirname, 'resources/bin/win') })],
    build: {
      rollupOptions: {
        output: {
          // Große PDF-Engines getrennt vom App-Code (Startzeit + Caching).
          manualChunks: {
            pdfjs: ['pdfjs-dist'],
            pdflib: ['pdf-lib']
          }
        }
      }
    }
  }
})
