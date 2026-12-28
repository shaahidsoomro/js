import { crc32, deflateRawSync, inflateRawSync, inflateSync } from 'node:zlib'

/** The file cannot be read, so names inside it cannot be found. */
export class Unreadable extends Error {}

/**
 * Remove the names that programs save inside a file: its author, who last changed it, the company,
 * and the names on comments and tracked changes. The text that the author wrote stays as it is.
 */
export function withoutNames(file: Buffer, extension: string): Buffer {
  try {
    return extension === 'pdf' ? pdf(file) : extension === 'docx' ? docx(file) : doc(file)
  } catch (e) {
    if (e instanceof Unreadable) throw e
    throw new Unreadable(String(e))
  }
}

// ---------- DOCX: a ZIP archive of XML ----------
/** Limits that no real manuscript reaches, so that a file made to be slow is refused instead. */
const MAX_UNPACKED = 40 * 1024 * 1024
const MAX_NAMES = 500
const MAX_TEXT = 4000
const empty = (xml: string, tags: string) => xml.replace(new RegExp(`(<(${tags})(?:\\s[^>]*)?>)[^<]*(</\\2>)`, 'g'), '$1$3')
/** Comments and tracked changes need a name, so each gets the same one. */
const unsigned = (xml: string) => xml.replace(/(\sw(?:15)?:(?:author|userId)=)("[^"]*"|'[^']*')/g, '$1"Author"').replace(/(\sw:initials=)("[^"]*"|'[^']*')/g, '$1"A"')

/** A place on someone's own computer or network. Its folders often carry their name. */
const LOCAL = String.raw`(?:file:|[A-Za-z]:(?:\\|/|%5C)|\\\\|/(?:Users|home|Volumes)/)`
/** The name of a picture's file is enough; the folders before it go. */
const unplaced = (xml: string) => xml.replace(new RegExp(`(\\s(?:descr|name|title|o:title|o:href)=")${LOCAL}[^"]*?([^"/\\\\]*)"`, 'g'), '$1$2"')
  // Where the addresses for a serial letter come from
  .replace(/(<w:(?:connectString|query|udl)\s+w:val=)(?:"[^"]*"|'[^']*')/g, '$1""')
/** The template, and files that the text only points to. Addresses on the web stay, except the template's. */
const unlinked = (xml: string) => xml.replace(/<(?:\w+:)?Relationship\s[^>]*>/g, (tag) => {
  if (!/\sTargetMode\s*=\s*["']External["']/.test(tag)) return tag
  const target = /\sTarget\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(tag)
  const to = target?.[1] ?? target?.[2] ?? ''
  if (!/\/attachedTemplate["']/.test(tag) && /^(?:https?:|mailto:|ftp:|tel:|doi:|urn:|#)/i.test(to)) return tag
  return tag.replace(/(\sTarget\s*=\s*)(?:"[^"]*"|'[^']*')/, '$1"file:///removed"')
})

function docx(file: Buffer) {
  const end = file.lastIndexOf(Buffer.from('504b0506', 'hex'))
  if (end < 0) throw new Unreadable('This is not a DOCX file.')
  const parts: Buffer[] = []
  const directory: Buffer[] = []
  let written = 0
  let document = false
  let room = MAX_UNPACKED
  for (let at = file.readUInt32LE(end + 16), left = file.readUInt16LE(end + 10); left > 0; left--) {
    if (file.readUInt32LE(at) !== 0x02014b50) throw new Unreadable('The archive is damaged.')
    const entry = Buffer.from(file.subarray(at, at + 46))
    const name = file.subarray(at + 46, at + 46 + entry.readUInt16LE(28))
    at += 46 + name.length + entry.readUInt16LE(30) + entry.readUInt16LE(32)
    if (entry.readUInt16LE(8) & 1) throw new Unreadable('The archive is encrypted.')
    const from = entry.readUInt32LE(42)
    const start = from + 30 + file.readUInt16LE(from + 26) + file.readUInt16LE(from + 28)
    let data = file.subarray(start, start + entry.readUInt32LE(20))
    const path = name.toString()
    document ||= path === 'word/document.xml'
    const clean = /^docProps\/core\d*\.xml$/i.test(path) ? (x: string) => empty(x, 'dc:creator|cp:lastModifiedBy')
      : /^docProps\/app\d*\.xml$/i.test(path) ? (x: string) => empty(x, 'Company|Manager|Template|HyperlinkBase')
      : /\.rels$/i.test(path) ? unlinked
      : /^docProps\/custom\d*\.xml$/i.test(path) ? (x: string) => empty(x, 'vt:lpwstr|vt:lpstr|vt:bstr')
      : /^word\/[^/]+\.xml$/i.test(path) ? (x: string) => unplaced(unsigned(x)) : null
    if (clean) {
      const before = (entry.readUInt16LE(10) === 8 ? inflateRawSync(data, { maxOutputLength: Math.max(room, 1) }) : data).toString()
      room -= before.length
      const after = clean(before)
      if (after !== before) {
        const content = Buffer.from(after)
        data = deflateRawSync(content, { level: 1 })
        entry.writeUInt16LE(8, 10)
        entry.writeUInt32LE(crc32(content), 16)
        entry.writeUInt32LE(data.length, 20)
        entry.writeUInt32LE(content.length, 24)
      }
    }
    // Sizes are written in front, so no record of them follows the data
    entry.writeUInt16LE(entry.readUInt16LE(8) & ~8, 8)
    entry.writeUInt16LE(0, 30)
    entry.writeUInt16LE(0, 32)
    entry.writeUInt32LE(written, 42)
    const header = Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50, 0)
    entry.copy(header, 4, 6, 32)
    parts.push(header, name, data)
    directory.push(entry, name)
    written += 30 + name.length + data.length
  }
  if (!document) throw new Unreadable('This is not a Word document.')
  const index = Buffer.concat(directory)
  const tail = Buffer.alloc(22)
  tail.writeUInt32LE(0x06054b50, 0)
  tail.writeUInt16LE(directory.length / 2, 8)
  tail.writeUInt16LE(directory.length / 2, 10)
  tail.writeUInt32LE(index.length, 12)
  tail.writeUInt32LE(written, 16)
  return Buffer.concat([...parts, index, tail])
}

// ---------- PDF: changed in place, because it lists the position of everything in it ----------
const blank = (s: string) => ' '.repeat(s.length)

/** Where the PDF string that starts at this position ends. */
function stringEnd(s: string, at: number) {
  if (s[at] === '<') return at + s.slice(at, at + MAX_TEXT).indexOf('>')
  for (let i = at + 1, depth = 1; i < Math.min(s.length, at + MAX_TEXT); i++) {
    if (s[i] === '\\') i++
    else if (s[i] === '(') depth++
    else if (s[i] === ')' && --depth === 0) return i
  }
  return -1
}

/** Compressed data of exactly this length that holds only spaces. */
function filler(length: number) {
  const out = Buffer.alloc(length)
  if (length < 11) return out
  out.writeUInt16BE(0x7801, 0)
  let at = 2
  let a = 1
  let b = 0
  while (at < length - 4) {
    const room = length - 4 - at
    // The last block must fit exactly, and every block needs five bytes of its own
    const size = room <= 65_540 ? room - 5 : Math.min(65_535, room - 10)
    out[at] = room <= 65_540 ? 1 : 0
    out.writeUInt16LE(size, at + 1)
    out.writeUInt16LE(~size & 0xffff, at + 3)
    out.fill(32, at + 5, at + 5 + size)
    for (let i = 0; i < size; i++) { a = (a + 32) % 65_521; b = (b + a) % 65_521 }
    at += 5 + size
  }
  out.writeUInt32BE(((b << 16) | a) >>> 0, length - 4)
  return out
}

function pdf(file: Buffer) {
  const s = file.toString('latin1')
  if (!s.startsWith('%PDF-')) throw new Unreadable('This is not a PDF.')
  if (/\/Encrypt\s*(?:<<|\d+\s+\d+\s+R)/.test(s)) throw new Unreadable('The PDF is protected.')
  const out = Buffer.from(file)
  const write = (at: number, text: string) => out.write(text, at, 'latin1')
  // Document details, in every saved version of the file. Without this pointer no program looks for them
  for (const m of s.matchAll(/\/Info\s+\d+\s+\d+\s+R/g)) write(m.index, blank(m[0]))
  const erase = (at: number) => {
    const close = stringEnd(s, at)
    if (close <= at) throw new Unreadable('A name in the PDF has no end.')
    write(at + 1, blank(s.slice(at + 1, close)))
  }
  const few = (found: RegExpExecArray[]) => { if (found.length > MAX_NAMES) throw new Unreadable('The PDF has too many names or comments.'); return found }
  const elsewhere = new Set<string>()
  for (const m of few([...s.matchAll(/\/(?:Author|Company|Manager)\s*(?:([(<])(?!<)|(\d+)\s+(\d+)\s+R)/g)])) {
    if (m[1]) erase(m.index + m[0].length - 1)
    else elsewhere.add(`${m[2]} ${m[3]}`)
  }
  if (elsewhere.size) for (const o of s.matchAll(/(?<!\d)(\d+)\s+(\d+)\s+obj\s*(?=[(<])(?!<<)/g)) if (elsewhere.has(`${o[1]} ${o[2]}`)) erase(o.index + o[0].length)
  // Names on comments
  for (const m of few([...s.matchAll(/\/Subtype\s*\/(?:Text|FreeText|Highlight|Underline|StrikeOut|Squiggly|Caret|Popup|Ink|Stamp|Square|Circle|Line)\b/g)])) {
    const start = Math.max(0, m.index - 20_000)
    const before = s.slice(start, m.index).lastIndexOf(' obj')
    const after = s.slice(m.index, m.index + 20_000).indexOf('endobj')
    if (before < 0 || after < 0) continue
    const [from, to] = [start + before, m.index + after]
    for (const t of s.slice(from, to).matchAll(/\/T\s*([(<])(?!<)/g)) erase(from + t.index + t[0].length - 1)
  }
  // The same details again, as XML
  for (const type of few([...s.matchAll(/\/Type\s*\/Metadata\b/g)])) {
    // The dictionary around it: from its opening to the start of the data
    const start = Math.max(0, type.index - MAX_TEXT)
    const opening = s.slice(start, type.index).lastIndexOf(' obj')
    const rest = /^[^]*?>>\s*stream(?:\r\n|\n)/.exec(s.slice(type.index, type.index + MAX_TEXT))
    if (opening < 0 || !rest || rest[0].includes('endobj')) continue
    const dictionary = s.slice(start + opening, type.index) + rest[0]
    const from = type.index + rest[0].length
    const known = /\/Length\s+(\d+)(?!\d*\s+\d+\s+R)/.exec(dictionary)
    let to = known ? from + Number(known[1]) : s.indexOf('endstream', from)
    if (to < from || to > s.length) throw new Unreadable('The PDF is damaged.')
    if (/\/Filter/.test(dictionary)) {
      if (!known) while (to > from && /[\r\n]/.test(s[to - 1]!)) to--
      filler(to - from).copy(out, from)
    } else if (s.slice(from, to).split(/<(?:dc|pdf|pdfx|xmpMM|xmp|photoshop):/).length > MAX_NAMES) write(from, blank(s.slice(from, to)))
    else write(from, s.slice(from, to).replace(/<((?:dc|pdf|pdfx|xmpMM|xmp|photoshop):(?:creator|contributor|Author|Company|Manager|AuthorsPosition|History))\b([^>]*[^/>])?>([\s\S]*?)<\/\1>/g,
      (whole: string, _name: string, _attributes: string, inner: string) => whole.replace(`>${inner}<`, () => `>${inner.replace(/>([^<]*)</g, (t) => `>${blank(t.slice(1, -1))}<`).replace(/^[^<]+$/, blank)}<`))
      .replace(/(\s(?:pdf|pdfx|photoshop|xmp):(?:Author|Company|Manager|AuthorsPosition)=)("[^"]*"|'[^']*')/g, (_: string, key: string, value: string) => `${key}"${blank(value.slice(2))}"`))
  }
  // Names on comments that are compressed together with other parts cannot be changed in place
  let room = MAX_UNPACKED
  for (const m of few([...s.matchAll(/\/Type\s*\/ObjStm\b[^]{0,300}?stream(\r\n|\n)/g)])) {
    const from = m.index + m[0].length
    let inside = ''
    try { inside = inflateSync(file.subarray(from, Math.max(from, file.indexOf('endstream', from))), { maxOutputLength: Math.min(room, 8 * 1024 * 1024) }).toString('latin1') } catch { continue }
    if ((room -= inside.length) <= 0) throw new Unreadable('The PDF is too large when unpacked.')
    if (/\/Subtype\s*\/(?:Text|FreeText|Highlight|Underline|StrikeOut|Squiggly|Caret|Popup|Ink)\b/.test(inside) && /\/T\s*[(<](?![<)>])/.test(inside)) throw new Unreadable('The PDF has comments that carry names.')
  }
  return out
}

// ---------- DOC: the older Word format, also changed in place ----------
const SUMMARY = Buffer.from('e0859ff2f94f6810ab9108002b27b3d9', 'hex')
const DETAILS = Buffer.from('02d5cdd59c2e1b10939708002b2cf9ae', 'hex')

function doc(file: Buffer) {
  if (file.readUInt32BE(0) !== 0xd0cf11e0 || file.readUInt32BE(4) !== 0xa1b11ae1) throw new Unreadable('This is not a DOC file.')
  const out = Buffer.from(file)
  const names = new Set<string>()
  // Author and last editor; manager and company
  for (const [mark, wanted] of [[SUMMARY, [4, 8]], [DETAILS, [14, 15]]] as const) {
    const at = file.indexOf(mark)
    if (at < 0) continue
    const start = at - 28 + file.readUInt32LE(at + 16)
    const count = file.readUInt32LE(start + 4)
    if (count > 200) throw new Unreadable('The file details are damaged.')
    const property = (i: number) => [file.readUInt32LE(start + 8 + i * 8), start + file.readUInt32LE(start + 12 + i * 8)] as const
    const all = Array.from({ length: count }, (_, i) => property(i))
    const page = all.find(([id]) => id === 1)
    const wide = page && file.readUInt16LE(page[1] + 4) === 1200
    for (const [id, p] of all) {
      if (!(wanted as readonly number[]).includes(id)) continue
      const length = file.readUInt32LE(p + 4)
      if (file.readUInt32LE(p) !== 30 || length > 2000 || p + 8 + length > file.length) throw new Unreadable('The file details are damaged.')
      const value = file.subarray(p + 8, p + 8 + length)
      const utf8 = page && file.readUInt16LE(page[1] + 4) === 65001
      names.add(value.toString(wide ? 'utf16le' : utf8 ? 'utf8' : 'latin1').replace(/\0[^]*$/, ''))
      out.fill(0, p + 8, p + 8 + length)
    }
  }
  // Places on the author's computer, such as that of the template, each with its length in front
  for (const start of [Buffer.from(':\\', 'utf16le'), Buffer.from('\\\\', 'utf16le')]) {
    for (let found = file.indexOf(start); found >= 0; found = file.indexOf(start, found + 2)) {
      const from = start[0] === 58 ? found - 2 : found
      if (from < 2) continue
      const length = file.readUInt16LE(from - 2)
      if (length < 4 || length > 260 || from + length * 2 > file.length) continue
      const place = file.toString('utf16le', from, from + length * 2)
      if (/^(?:[A-Za-z]:)?\\[^\p{C}]+$/u.test(place)) out.write(' '.repeat(length), from, 'utf16le')
    }
  }
  // Word keeps the same names in its own lists, each with its length in front
  for (const name of names) {
    if (!name.trim()) continue
    const text = Buffer.from(name, 'utf16le')
    const marked = Buffer.concat([Buffer.from([name.length & 255, name.length >> 8]), text])
    for (let at = file.indexOf(marked); at >= 0; at = file.indexOf(marked, at + 2)) out.write(' '.repeat(name.length), at + 2, 'utf16le')
  }
  return out
}
