// Reads a manuscript in the author's browser and finds the details that the submission form asks for. Nothing is sent anywhere.
const START = String.raw`^(?:(?:\d{1,2}|[ivx]{1,4})[.)]?\s+)?`
const LABELS = [
  ['abstract_en', 'abstract|summary'], ['abstract_ur', 'خلاصہ|ملخص|تلخیص'], ['keywords', 'key\\s?words(?: and phrases)?|index terms|کلیدی الفاظ'],
  ['refs', 'references|bibliography|works cited|literature cited|reference list|list of references|حوالہ جات|کتابیات|مآخذ|مصادر'],
  ['funding', 'funding(?: statement| information| sources?)?|financial support|sources? of funding'],
  ['conflicts', '(?:declarations? of |statement of )?(?:conflicts? of interests?|competing interests?|conflicting interests?)(?: statement| disclosure)?'],
  ['ethics', '(?:statement of )?(?:ethics|ethical)(?: (?:approval|statement|clearance|considerations?|declaration))?(?: and (?:informed )?consent(?: to participate)?)?|(?:informed )?consent statement'],
  ['data_access', 'data (?:availability|accessibility|access)(?: statement)?|availability of data(?: and materials?)?'],
  ['ai_use', '(?:declaration (?:of|on) |statement on |use of |disclosure of )?(?:the use of )?(?:generative )?(?:ai|artificial intelligence)(?: tools?| use| usage)?(?: (?:statement|disclosure|declaration))?'],
  ['other', 'introduction|background|literature review|review of literature|theoretical framework|conceptual framework|methods?|methodology|materials and methods|results|findings|discussion|results and discussion|analysis|conclusions?|recommendations|limitations|acknowledge?ments?|authors?.? contributions?|appendi(?:x|ces)|notes|declarations|تعارف|مقدمہ|طریقہ کار|نتائج|بحث|حاصل بحث|اظہار تشکر'],
].map(([key, words]) => [key, new RegExp(`${START}(?:${words})\\s*(?:[:：.۔—–-]\\s*|$)`, 'iu')])
/** A heading of its own, or a label with its text on the same line. */
export const labelled = (t) => {
  for (const [key, pattern] of LABELS) { const m = pattern.exec(t); if (m) return { key, rest: t.slice(m[0].length).trim() } }
  return null
}
const LIMITS = { title: 400, abstract: 6000, abstract_alt: 6000, keywords: 500, refs: 60000, funding: 2000, conflicts: 2000, ethics: 2000, data_access: 2000, ai_use: 2000 }

/** Paragraphs are { t: text, s: letter size, title, heading }. Returns only what was found. */
export function parse(paragraphs) {
  const list = paragraphs.map((p) => ({ ...p, t: p.t.replace(/\s+/g, ' ').trim() })).filter((p) => p.t)
  const all = list.map((p) => p.t).join(' ')
  const letters = all.match(/\p{L}/gu)?.length ?? 0
  const language = letters && (all.match(/\p{Script=Arabic}/gu)?.length ?? 0) / letters > 0.5 ? 'ur' : 'en'
  const parts = {}
  let at = null
  let first = list.length
  list.forEach((p, i) => {
    const l = labelled(p.t)
    // A long sentence that merely begins with such a word is text, unless a colon follows the word
    if (l && (!l.rest || /[:：.۔—–-]$/u.test(p.t.slice(0, p.t.length - l.rest.length).trim()))) {
      if (l.key !== 'other') first = Math.min(first, i)
      // The first one counts; the references are the last
      at = l.key === 'other' || (parts[l.key] && l.key !== 'refs') ? null : (parts[l.key] = [])
      if (at && l.rest) at.push(l.rest)
    } else if (p.heading && at !== parts.refs) at = null
    else at?.push(p.t)
  })
  const found = { language }
  const top = list.slice(0, Math.min(first, 12)).filter((p) => p.t.length > 9 && p.t.length <= 400 && !/@|https?:|^(?:original |research |review )?(?:article|paper)$|^(?:vol|volume|issn|doi)\b/iu.test(p.t) && !labelled(p.t))
  const largest = Math.max(0, ...top.map((p) => p.s ?? 0))
  const title = top.find((p) => p.title) ?? top.find((p) => (p.s ?? 0) === largest)
  if (title && first < list.length) found.title = title.t
  const text = (key) => (parts[key] ?? []).join('\n\n')
  found.abstract = text(language === 'ur' ? 'abstract_ur' : 'abstract_en')
  if (language === 'ur') found.abstract_alt = text('abstract_en')
  // Only the paragraph itself: what follows the keywords is already the article
  found.keywords = (parts.keywords?.[0] ?? '').split(/[;,،؛•·]/u).map((k) => k.trim().replace(/[.۔]$/u, '')).filter(Boolean).join('; ')
  found.refs = (parts.refs ?? []).join('\n')
  for (const key of ['funding', 'conflicts', 'ethics', 'data_access', 'ai_use']) found[key] = text(key)
  // Something too long was not read rightly
  return Object.fromEntries(Object.entries(found).filter(([k, v]) => v && v.length <= (LIMITS[k] ?? 99)))
}

// ---------- Word: a ZIP archive of XML ----------
const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const MAX = 40 * 1024 * 1024
/** The files of a ZIP archive whose names fit, as bytes. */
export async function unzip(buffer, wanted) {
  const found = []
  const v = new DataView(buffer)
  let end = buffer.byteLength - 22
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--
  if (end < 0) throw new Error('This is not a DOCX file.')
  for (let at = v.getUint32(end + 16, true), left = v.getUint16(end + 10, true); left > 0; left--) {
    const [name, extra, note] = [28, 30, 32].map((o) => v.getUint16(at + o, true))
    const called = new TextDecoder().decode(new Uint8Array(buffer, at + 46, name))
    if (wanted.test(called)) {
      const from = v.getUint32(at + 42, true)
      const start = from + 30 + v.getUint16(from + 26, true) + v.getUint16(from + 28, true)
      const data = new Uint8Array(buffer, start, v.getUint32(at + 20, true))
      if (v.getUint32(at + 24, true) > MAX) throw new Error('The file is too large when unpacked.')
      found.push({ name: called, bytes: v.getUint16(at + 10, true) === 0 ? data : new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()) })
    }
    at += 46 + name + extra + note
  }
  return found
}
export async function word(buffer) {
  const [main] = await unzip(buffer, /^word\/document\.xml$/)
  if (!main) throw new Error('This is not a Word document.')
  const xml = new DOMParser().parseFromString(new TextDecoder().decode(main.bytes), 'application/xml')
  return [...xml.getElementsByTagNameNS(W, 'p')].flatMap((p) => {
    const style = p.getElementsByTagNameNS(W, 'pStyle')[0]?.getAttributeNS(W, 'val') ?? ''
    const s = Math.max(0, ...[...p.getElementsByTagNameNS(W, 'sz')].map((x) => Number(x.getAttributeNS(W, 'val')) / 2))
    // Text that tracked changes have deleted has another name, so it stays out
    const t = [...p.getElementsByTagNameNS(W, '*')].map((x) => (x.localName === 't' ? x.textContent : x.localName === 'tab' ? ' ' : x.localName === 'br' ? '\n' : '')).join('')
    return t.split('\n').map((line) => ({ t: line, s, title: /^title$/i.test(style), heading: /^heading/i.test(style) }))
  })
}

// ---------- PDF ----------
/** `each` may look at every page. */
export async function pdf(buffer, each) {
  const address = '/pdfjs/pdf.min.mjs'
  const pdfjs = await import(address)
  pdfjs.GlobalWorkerOptions.workerSrc = '/pdfjs/pdf.worker.min.mjs'
  const task = pdfjs.getDocument({ data: buffer, disableFontFace: true, verbosity: 0 })
  const file = await task.promise
  const lines = []
  for (let n = 1; n <= Math.min(file.numPages, 80); n++) {
    let last = null
    const page = []
    const sheet = await file.getPage(n)
    if (each) await each(sheet, pdfjs)
    for (const item of (await sheet.getTextContent()).items) {
      if (!item.str?.trim()) { if (last && item.str) last.t += ' '; continue }
      const s = Math.hypot(item.transform[2], item.transform[3])
      const [x, y] = [item.transform[4], item.transform[5]]
      if (last && Math.abs(last.y - y) < Math.max(s, last.s) * 0.4) { last.t += item.str; last.s = Math.max(last.s, s) } else page.push(last = { t: item.str, s, x, y, n })
    }
    // Page numbers
    lines.push(...page.filter((l) => !/^\s*(?:page\s*)?\d{1,4}\s*$/i.test(l.t)))
  }
  await task.destroy()
  return joined(lines)
}
/** Lines of a PDF as paragraphs. A new one starts after a gap, a change of letter size, a label, or in a list of references. */
export function joined(lines) {
  const out = []
  const gaps = lines.map((l, i) => (i && lines[i - 1].n === l.n ? lines[i - 1].y - l.y : 0)).filter((g) => g > 0).sort((a, b) => a - b)
  const usual = gaps[Math.floor(gaps.length / 2)] ?? 14
  let refs = false
  let left = 0
  let hanging = false
  lines.forEach((l, i) => {
    const before = lines[i - 1]
    const label = labelled(l.t.trim())
    const isLabel = label && (!label.rest || /^[^:：]{2,60}[:：]/u.test(l.t.trim()))
    if (isLabel) { refs = label.key === 'refs'; left = Math.min(...lines.slice(i + 1).map((x) => x.x)); hanging = refs && lines.slice(i + 1).filter((x) => x.x > left + 6).length > (lines.length - i) / 5 }
    const gap = before && before.n === l.n ? before.y - l.y : 0
    const numbered = /^\s*(?:\[\d{1,3}\]|\d{1,3}[.)])\s/.test(l.t)
    const starts = !before || isLabel || out.at(-1).label || Math.abs(before.s - l.s) > 1 || gap > Math.max(usual * 1.35, l.s * 1.45) || gap < -usual * 3
      || (refs && (numbered || (hanging ? l.x <= left + 3 : /[.۔\d/]\s*$/u.test(before.t) && /^\s*\p{Lu}.{0,80}(?:\(|\d{4})/u.test(l.t))))
    if (starts) out.push({ t: l.t, s: Math.round(l.s), label: isLabel && !label.rest })
    else { const p = out.at(-1); p.t = /\p{Ll}-\s*$/u.test(p.t) && /^\s*\p{Ll}/u.test(l.t) ? p.t.replace(/-\s*$/u, '') + l.t.trimStart() : `${p.t} ${l.t}` }
  })
  return out
}

export async function readManuscript(file) {
  const kind = file.name.split('.').pop().toLowerCase()
  if (kind !== 'docx' && kind !== 'pdf') return null
  return parse(await (kind === 'docx' ? word : pdf)(await file.arrayBuffer()))
}
