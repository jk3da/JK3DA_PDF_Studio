// Fertige Browser-Fassung der Texterkennungs-Bibliothek (gleiche Schnittstelle wie 'tesseract.js').
declare module 'tesseract.js/dist/tesseract.esm.min.js'

// Dateiinhalt als Base64-Text, fest im Programm (siehe electron.vite.config.ts).
declare module '*?base64' {
  const data: string
  export default data
}
