import { describe, expect, it } from 'vitest'
import { installedPath, newestFirst, type Probe } from './helperPrograms'

/** Ein gedachter Rechner: nur die genannten Dateien gibt es. */
function machine(files: string[], env: Probe['env'] = { ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)' }): Probe {
  const have = new Set(files.map((f) => f.toLowerCase()))
  return {
    env,
    exists: (f) => have.has(f.toLowerCase()),
    listDirs: (dir) => {
      const pre = dir.toLowerCase() + '\\'
      const names = new Set<string>()
      for (const f of files) if (f.toLowerCase().startsWith(pre)) names.add(f.slice(pre.length).split('\\')[0])
      return [...names]
    }
  }
}

describe('Zusatzprogramme finden', () => {
  it('LibreOffice am üblichen Ort', () => {
    const m = machine(['C:\\Program Files\\LibreOffice\\program\\soffice.exe'])
    expect(installedPath('soffice', m)).toBe('C:\\Program Files\\LibreOffice\\program\\soffice.exe')
    expect(installedPath('soffice.exe', m)).toBe('C:\\Program Files\\LibreOffice\\program\\soffice.exe')
  })
  it('LibreOffice als 32-Bit-Installation', () => {
    const m = machine(['C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe'])
    expect(installedPath('soffice', m)).toBe('C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe')
  })
  it('nichts installiert → null', () => {
    expect(installedPath('soffice', machine([]))).toBeNull()
    expect(installedPath('gswin64c', machine([]))).toBeNull()
  })
  it('Ghostscript: die neueste installierte Version gewinnt', () => {
    const m = machine([
      'C:\\Program Files\\gs\\gs9.56.1\\bin\\gswin64c.exe',
      'C:\\Program Files\\gs\\gs10.04.0\\bin\\gswin64c.exe',
      'C:\\Program Files\\gs\\gs10.2.1\\bin\\gswin64c.exe'
    ])
    expect(installedPath('gswin64c', m)).toBe('C:\\Program Files\\gs\\gs10.04.0\\bin\\gswin64c.exe')
  })
  it('Ghostscript: 64 Bit vor 32 Bit, auch wenn die 32-Bit-Fassung neuer ist', () => {
    const m = machine(['C:\\Program Files (x86)\\gs\\gs10.04.0\\bin\\gswin32c.exe', 'C:\\Program Files\\gs\\gs9.50\\bin\\gswin64c.exe'])
    expect(installedPath('gswin64c', m)).toBe('C:\\Program Files\\gs\\gs9.50\\bin\\gswin64c.exe')
  })
  it('Ghostscript nur als 32 Bit vorhanden', () => {
    const m = machine(['C:\\Program Files (x86)\\gs\\gs10.04.0\\bin\\gswin32c.exe'])
    expect(installedPath('gswin64c', m)).toBe('C:\\Program Files (x86)\\gs\\gs10.04.0\\bin\\gswin32c.exe')
  })
  it('fremde Ordner unter gs werden übergangen', () => {
    const m = machine(['C:\\Program Files\\gs\\fonts\\bin\\gswin64c.exe'])
    expect(installedPath('gswin64c', m)).toBeNull()
  })
  it('anderes Laufwerk laut Umgebung; ohne Angaben die Standardorte', () => {
    const d = machine(['D:\\Programme\\LibreOffice\\program\\soffice.exe'], { ProgramFiles: 'D:\\Programme' })
    expect(installedPath('soffice', d)).toBe('D:\\Programme\\LibreOffice\\program\\soffice.exe')
    const bare = machine(['C:\\Program Files\\LibreOffice\\program\\soffice.exe'], {})
    expect(installedPath('soffice', bare)).toBe('C:\\Program Files\\LibreOffice\\program\\soffice.exe')
  })
  it('unbekannte Namen werden nie irgendwo gesucht', () => {
    const m = machine(['C:\\Program Files\\qpdf\\bin\\qpdf.exe'])
    expect(installedPath('qpdf', m)).toBeNull()
    expect(installedPath('..\\..\\Windows\\System32\\cmd', m)).toBeNull()
  })
  it('Versionsvergleich: Zahl für Zahl, nicht als Text', () => {
    expect(['gs9.56.1', 'gs10.04.0', 'gs10.2.1'].sort(newestFirst)).toEqual(['gs10.04.0', 'gs10.2.1', 'gs9.56.1'])
  })
})
