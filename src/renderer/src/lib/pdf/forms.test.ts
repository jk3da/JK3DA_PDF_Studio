import { describe, it, expect } from 'vitest'
import { PDFDocument } from 'pdf-lib'
import { readFields, applyValues, flattenForm } from './forms'

async function makeForm(): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const page = doc.addPage([300, 300])
  const form = doc.getForm()
  form.createTextField('name').addToPage(page, { x: 10, y: 200, width: 120, height: 20 })
  form.createCheckBox('agree').addToPage(page, { x: 10, y: 150, width: 15, height: 15 })
  const dd = form.createDropdown('color')
  dd.addOptions(['rot', 'blau'])
  dd.addToPage(page, { x: 10, y: 100, width: 80, height: 20 })
  return doc.save()
}

describe('forms', () => {
  it('detects field names and kinds', async () => {
    const fields = await readFields(await makeForm())
    expect(fields.map((f) => f.name).sort()).toEqual(['agree', 'color', 'name'])
    expect(fields.find((f) => f.name === 'name')?.kind).toBe('text')
    expect(fields.find((f) => f.name === 'agree')?.kind).toBe('checkbox')
    expect(fields.find((f) => f.name === 'color')?.kind).toBe('dropdown')
  })

  it('applyValues fills fields', async () => {
    const out = await applyValues(await makeForm(), { name: 'Jonas', agree: true, color: 'blau' })
    const fields = await readFields(out)
    expect(fields.find((f) => f.name === 'name')?.value).toBe('Jonas')
    expect(fields.find((f) => f.name === 'agree')?.value).toBe(true)
    expect(fields.find((f) => f.name === 'color')?.value).toBe('blau')
  })

  it('flattenForm removes the fields', async () => {
    expect(await readFields(await flattenForm(await makeForm()))).toHaveLength(0)
  })
})

describe('forms (Claude-Steuerung)', () => {
  it('readFieldLayout reports page + top-left position', async () => {
    const { readFieldLayout } = await import('./forms')
    const fields = await readFieldLayout(await makeForm())
    const name = fields.find((f) => f.name === 'name')
    // addToPage y=200,h=20 auf 300pt-Seite -> oben-links y = 300-200-20 = 80
    const w = name!.widgets[0]
    expect(name!.widgets).toHaveLength(1)
    expect(w.page).toBe(1)
    // pdf-lib rechnet den 1-pt-Rahmen ins Rechteck ein -> ±1 pt Toleranz
    for (const [got, want] of [[w.x, 10], [w.y, 80], [w.w, 120], [w.h, 20]]) expect(Math.abs(got - want)).toBeLessThanOrEqual(1)
    expect(name?.readOnly).toBe(false)
  })

  it('fillFields applies valid values and reports bad ones', async () => {
    const { fillFields } = await import('./forms')
    const r = await fillFields(await makeForm(), { name: 'Max', agree: 'ja', color: 'grün', nope: 1 })
    expect(r.applied.sort()).toEqual(['agree', 'name'])
    expect(r.errors.map((e) => e.name).sort()).toEqual(['color', 'nope'])
    const fields = await readFields(r.bytes)
    expect(fields.find((f) => f.name === 'name')?.value).toBe('Max')
    expect(fields.find((f) => f.name === 'agree')?.value).toBe(true)
  })
})
