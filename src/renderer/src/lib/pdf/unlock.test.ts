import { describe, it, expect } from 'vitest'
import { createBlankPdf } from './sample'
import { looksEncrypted, unlockForUse } from './unlock'

const ascii = (s: string): Uint8Array => Uint8Array.from(Buffer.from(s, 'latin1'))

describe('geschützte PDFs erkennen', () => {
  it('ein normales PDF gilt nicht als geschützt', async () => {
    expect(looksEncrypted(await createBlankPdf(2))).toBe(false)
  })

  it('findet den Verschlüsselungs-Eintrag an jeder Stelle', () => {
    expect(looksEncrypted(ascii('%PDF-1.7 trailer << /Root 1 0 R /Encrypt 9 0 R >>'))).toBe(true)
    expect(looksEncrypted(ascii('/Encrypt'))).toBe(true)
    expect(looksEncrypted(ascii('////Encrypt'))).toBe(true)
  })

  it('lässt sich von ähnlichen oder abgeschnittenen Einträgen nicht täuschen', () => {
    expect(looksEncrypted(ascii('/Encryp'))).toBe(false)
    expect(looksEncrypted(ascii('/EncryptMetadat'.slice(0, 7)))).toBe(false)
    expect(looksEncrypted(ascii('/Encoding /E n c r y p t'))).toBe(false)
    expect(looksEncrypted(new Uint8Array(0))).toBe(false)
  })

  it('ungeschützte Dateien werden unverändert durchgereicht — ohne Rückfrage', async () => {
    const bytes = await createBlankPdf(1)
    const r = await unlockForUse(bytes, 'a.pdf')
    expect(r).toEqual({ bytes, protection: null })
    expect(r!.bytes).toBe(bytes)
  })
})
