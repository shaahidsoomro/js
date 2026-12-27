// Does the final PDF show what the page tells Google Scholar? The editor's browser reads the PDF; this compares.
// Rules: https://scholar.google.com/intl/en/scholar/inclusion.html, read on 27 December 2026.
import { type Author, UserError } from '../types'

export interface PdfFacts { broken?: boolean; pages: number; chars: number; refs: boolean; lines: { t: string; s: number }[] }
export interface Finding { name: string; state: 'good' | 'bad' | 'act'; text: string }
export interface About { title: string; authors: Pick<Author, 'given_name' | 'family_name'>[]; pages: string; doi: string; language: 'en' | 'ur'; refs: string; journal: string; size: number }

/** Read what a browser sent. Nothing in it is trusted, and only the findings are kept. */
export function readFacts(json: string): PdfFacts {
  try {
    const x = JSON.parse(json) as Record<string, unknown>
    if (x.broken === true) return { broken: true, pages: 0, chars: 0, refs: false, lines: [] }
    if (!Number.isInteger(x.pages) || !Number.isInteger(x.chars) || !Array.isArray(x.lines)) throw 0
    return { pages: x.pages as number, chars: x.chars as number, refs: x.refs === true, lines: (x.lines as { t?: unknown; s?: unknown }[]).slice(0, 150).map((l) => ({ t: String(l.t ?? '').slice(0, 400), s: Number(l.s) || 0 })) }
  } catch { throw new UserError('The PDF could not be checked. Please reload the page and try again.') }
}
/** Letters and digits only, because PDFs break lines, hyphenate and join letters. */
const squash = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}]+/gu)?.join('') ?? ''
export const aboutOf = (a: About) => JSON.stringify([a.title, a.authors.map((x) => `${x.given_name} ${x.family_name}`), a.pages, a.doi, a.refs !== ''])

export function comparePdf(a: About, f: PdfFacts): Finding[] {
  const out: Finding[] = []
  const add = (name: string, state: Finding['state'], text: string) => out.push({ name, state, text })
  if (f.broken) return [{ name: 'File', state: 'bad', text: 'The PDF could not be opened. It may be damaged or protected with a password.' }]
  if (a.size > 5 * 1024 * 1024) add('Size', 'bad', 'The file is larger than 5 MB, which Google Scholar does not read.')
  if (f.chars < 200) { add('Text', 'bad', 'The PDF has almost no text that can be searched. It is probably a scan. Export it from Word instead.'); return out }
  const joined = f.lines.map((l) => squash(l.t))
  const page = joined.join('')
  const title = squash(a.title)
  // The lines that hold the title: the run in which it begins and ends
  const at = title ? page.indexOf(title) : -1
  const look = a.language === 'ur' ? ' Urdu text in a PDF is often stored in a way that programs cannot compare, so look yourself.' : ''
  if (at < 0) add('Title', look ? 'act' : 'bad', `The title on the first page is not the one entered here: “${a.title}”.${look || ' Correct whichever is wrong, and do not put a cover page in front of the article.'}`)
  else {
    let seen = 0, first = -1, last = -1
    joined.forEach((l, i) => { if (l && seen < at + title.length && seen + l.length > at) { if (first < 0) first = i; last = i } seen += l.length })
    const size = Math.min(...f.lines.slice(first, last + 1).filter((l) => squash(l.t)).map((l) => l.s))
    const bigger = f.lines.find((l, i) => (i < first || i > last) && squash(l.t).length > 2 && l.s > size + 0.4)
    if (bigger) add('Title', 'act', `The title matches, but “${bigger.t.trim().slice(0, 60)}” is printed larger. Google Scholar expects the title to be the largest text on the first page.`)
    else add('Title', 'good', 'The first page shows the title entered here, in the largest letters.')
  }
  const absent = a.authors.filter((x) => !page.includes(squash(x.family_name)))
  if (absent.length) add('Authors', look ? 'act' : 'bad', `Not found on the first page: ${absent.map((x) => `${x.given_name} ${x.family_name}`).join(', ')}.${look}`)
  else add('Authors', 'good', a.authors.length === 1 ? 'The author is on the first page.' : a.authors.length === 2 ? 'Both authors are on the first page.' : `All ${a.authors.length} authors are on the first page.`)
  if (!page.includes(squash(a.journal))) add('Journal name', 'act', 'The first page does not name the journal. Print the name, volume, issue and pages at its top or foot.')
  else add('Journal name', 'good', 'The first page names the journal.')
  if (a.doi && !f.lines.map((l) => l.t).join('').replace(/\s+/g, '').toLowerCase().includes(a.doi.toLowerCase())) add('DOI', 'act', `The first page does not show the DOI. Print it as https://doi.org/${a.doi}`)
  else if (a.doi) add('DOI', 'good', 'The first page shows the DOI.')
  if (a.refs && !f.refs) add('References', look ? 'act' : 'bad', `No heading “References” or “Bibliography” stands on a line of its own, so Google Scholar may miss the citations.${look}`)
  else if (a.refs) add('References', 'good', 'The list of references has its own heading.')
  const range = /^(\d+)-(\d+)$/.exec(a.pages)
  const count = range ? Number(range[2]) - Number(range[1]) + 1 : /^\d+$/.test(a.pages) ? 1 : 0
  if (count > 0 && count !== f.pages) add('Pages', 'act', `The article is entered as pages ${a.pages}, which is ${count} ${count === 1 ? 'page' : 'pages'}, but the PDF has ${f.pages}.`)
  else if (count > 0) add('Pages', 'good', 'The number of pages agrees.')
  return out
}
