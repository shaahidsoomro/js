import { env } from 'cloudflare:workers'
import { inflateRawSync } from 'node:zlib'
import { beforeAll, describe, expect, it } from 'vitest'
import { withoutNames } from '../src/lib/anonymous'
import { admin, type Client, idIn, manuscript, person, prepare, WORD } from './helpers'

const NAME = 'Zubaida Author'
/** Every part of a ZIP archive, unpacked by its local headers. */
function unzip(b: Buffer) {
  const parts: Record<string, string> = {}
  for (let at = 0; b.readUInt32LE(at) === 0x04034b50;) {
    const [size, n, x] = [b.readUInt32LE(at + 18), b.readUInt16LE(at + 26), b.readUInt16LE(at + 28)]
    const start = at + 30 + n + x
    const data = b.subarray(start, start + size)
    parts[b.toString('utf8', at + 30, at + 30 + n)] = (b.readUInt16LE(at + 8) ? inflateRawSync(data) : data).toString()
    at = start + size
  }
  return parts
}
/** The start of an old Word file: its details, and the name list Word keeps. */
function oldWord(size = 4096) {
  const b = Buffer.alloc(size)
  Buffer.from('d0cf11e0a1b11ae1', 'hex').copy(b)
  const at = 1024
  Buffer.from('e0859ff2f94f6810ab9108002b27b3d9', 'hex').copy(b, at + 28)
  b.writeUInt32LE(48, at + 44)
  const text = Buffer.from(`${NAME}\0`)
  ;[60, 2, 2, 24, 4, 24].forEach((v, i) => b.writeUInt32LE(v, at + 48 + i * 4))
  b.writeUInt32LE(30, at + 72)
  b.writeUInt32LE(text.length, at + 76)
  text.copy(b, at + 80)
  b.writeUInt16LE(NAME.length, 3000)
  b.write(NAME, 3002, 'utf16le')
  b.write(`${NAME} is cited`, 3400, 'utf16le')
  return b
}
const XMP = `<rdf:RDF pdf:Author="${NAME}"><dc:title>Kept title</dc:title><dc:creator><rdf:Seq><rdf:li>${NAME}</rdf:li></rdf:Seq></dc:creator></rdf:RDF>`
const PDF = `%PDF-1.7
1 0 obj <</Type/Catalog/Metadata 4 0 R>> endobj
2 0 obj <</Title (Kept title) /Author (Zubaida \\(Z\\) Author) /Company <FEFF005A>>> endobj
3 0 obj <</Type/Annot/Subtype/Text/T(${NAME})/Contents(A remark)>> endobj
4 0 obj <</Type/Metadata/Subtype/XML/Length ${XMP.length}>> stream
${XMP}
endstream endobj
trailer <</Root 1 0 R/Info 2 0 R>>
%%EOF`

describe('uploads', () => {
  let author: Client
  beforeAll(async () => { await prepare(); author = await person(await admin(), 'limit@example.org') })
  const file = (name: string, size: number) => new File(['%PDF-', new Uint8Array(size - 5)], name)

  it('takes only PDF, DOC and DOCX files of up to 1 MB', async () => {
    for (const name of ['a.odt', 'a.tex', 'a.zip', 'a.rtf']) expect(await author.post('/submit', manuscript({ file: file(name, 10) }), 400)).toContain('pdf, doc, docx')
    expect(await author.post('/submit', manuscript({ file: file('a.pdf', 1024 * 1024 + 1) }), 413)).toBe('The file is larger than 1 MB.')
    expect(await author.post('/submit', manuscript({ file: file('a.pdf', 5 * 1024 * 1024) }), 413)).toContain('up to 1 MB')
    for (const f of [file('a.pdf', 1024 * 1024), new File([oldWord(1024 * 1024)], 'a.doc'), new File([WORD], 'a.docx')]) await author.post('/submit', manuscript({ file: f }))
  })
  it('stores a manuscript without the names that Word saved in it', async () => {
    const id = idIn(await author.post('/submit', manuscript({ file: new File([WORD], 'a.docx') })))
    const row = (await env.DB.prepare('SELECT r2_key, size FROM files WHERE submission_id = ?').bind(id).first<{ r2_key: string; size: number }>())!
    const stored = Buffer.from((await env.FILES.get(row.r2_key, 'arrayBuffer'))!)
    expect(stored.length).toBe(row.size)
    const [before, after] = [unzip(WORD), unzip(stored)]
    expect(JSON.stringify(before)).toContain(NAME)
    expect(JSON.stringify(after)).not.toContain('Zubaida')
    expect(Object.keys(after)).toEqual(Object.keys(before))
    expect(after['word/document.xml']).toContain('Body text stays')
    expect(after['docProps/core.xml']).toContain('Kept title')
  })
  it('clears the names in a PDF without moving anything', () => {
    const out = withoutNames(Buffer.from(PDF), 'pdf').toString('latin1')
    expect(out).toHaveLength(PDF.length)
    for (const x of ['Zubaida', '005A', '/Info']) expect(out).not.toContain(x)
    for (const x of ['(Kept title)', '<dc:title>Kept title</dc:title>', '(A remark)', '</dc:creator></rdf:RDF>']) expect(out.indexOf(x)).toBe(PDF.indexOf(x))
  })
  it('clears the names in an old Word file, but not a name in its text', () => {
    const out = withoutNames(oldWord(), 'doc')
    expect(out.toString('latin1')).not.toContain(NAME)
    expect(out.indexOf(Buffer.from(NAME, 'utf16le'))).toBe(3400)
  })
  it('refuses a manuscript whose names it cannot find', async () => {
    const locked = PDF.replace('/Root 1 0 R', '/Root 1 0 R/Encrypt 9 0 R')
    for (const f of [new File([locked], 'a.pdf'), new File(['PK'], 'a.docx'), new File(['{\\rtf1}'], 'a.doc')]) expect(await author.post('/submit', manuscript({ file: f }), 400)).toContain('could not be removed')
  })
})
