import { beforeAll, describe, expect, it } from 'vitest'
import { admin, manuscript, person, prepare } from './helpers'

describe('uploads', () => {
  beforeAll(prepare)
  it('takes only PDF, DOC and DOCX files of up to 1 MB', async () => {
    const author = await person(await admin(), 'limit@example.org')
    const file = (name: string, size: number) => new File(['%PDF-', new Uint8Array(size - 5)], name)
    for (const name of ['a.odt', 'a.tex', 'a.zip', 'a.rtf']) expect(await author.post('/submit', manuscript({ file: file(name, 10) }), 400)).toContain('pdf, doc, docx')
    expect(await author.post('/submit', manuscript({ file: file('a.pdf', 1024 * 1024 + 1) }), 413)).toBe('The file is larger than 1 MB.')
    expect(await author.post('/submit', manuscript({ file: file('a.pdf', 5 * 1024 * 1024) }), 413)).toContain('up to 1 MB')
    for (const name of ['a.pdf', 'a.doc', 'a.docx']) await author.post('/submit', manuscript({ file: file(name, 1024 * 1024) }))
  })
})
