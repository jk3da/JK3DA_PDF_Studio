import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'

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
    plugins: [base64Files(), react()],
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
