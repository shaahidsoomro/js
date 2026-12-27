import type { FileRow, Submission } from '../types'
import { all } from './db'
import { list } from './text'

const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
/** How alike two titles are, from 0 to 1: the share of words they have in common, whatever their order. */
export function likeness(a: string | Set<string>, b: string) {
  const [x, y] = [typeof a === 'string' ? new Set(words(a)) : a, new Set(words(b))]
  if (!x.size || !y.size) return 0
  return (2 * [...x].filter((w) => y.has(w)).length) / (x.size + y.size)
}
/** The share of runs of five words in the shorter text that also stand in the longer one. */
export function overlap(a: string, b: string) {
  const runs = (s: string) => { const w = words(s); return new Set(w.slice(4).map((_, i) => w.slice(i, i + 5).join(' '))) }
  const [x, y] = [runs(a), runs(b)].sort((p, q) => p.size - q.size) as [Set<string>, Set<string>]
  return x.size ? [...x].filter((r) => y.has(r)).length / x.size : 0
}
const TITLE = 0.7
const ABSTRACT = 0.3

export interface Similar { id: number; title: string; status: Submission['status']; why: string[] }
/** Other submissions to this journal that look like the same work. */
export async function similar(db: D1Database, s: Submission): Promise<Similar[]> {
  type Other = Pick<Submission, 'id' | 'title' | 'title_alt'>
  const [titles, files, people] = await Promise.all([
    all<Other>(db, 'SELECT id, title, title_alt FROM submissions WHERE id <> ? ORDER BY id DESC LIMIT 3000', s.id),
    all<Pick<FileRow, 'submission_id'>>(db, "SELECT DISTINCT o.submission_id FROM files f JOIN files o ON o.digest = f.digest AND o.submission_id <> f.submission_id WHERE f.submission_id = ? AND f.digest <> ''", s.id),
    all<{ submission_id: number }>(db, 'SELECT DISTINCT o.submission_id FROM authors a JOIN authors o ON o.email = a.email AND o.submission_id <> a.submission_id WHERE a.submission_id = ? ORDER BY o.submission_id DESC LIMIT 20', s.id),
  ])
  // Each may have a title and an abstract in both languages
  const mine = [s.title, s.title_alt].filter(Boolean).map((x) => new Set(words(x)))
  const near = new Map(titles.map((o) => [o.id, Math.max(...mine.flatMap((m) => [o.title, o.title_alt].filter(Boolean).map((x) => likeness(m, x))))]))
  const sameFile = new Set(files.map((f) => f.submission_id))
  const ids = new Set([...sameFile, ...people.map((p) => p.submission_id), ...[...near].filter(([, n]) => n >= 0.4).sort((a, b) => b[1] - a[1]).slice(0, 20).map(([id]) => id)])
  if (!ids.size) return []
  const others = await all<Submission>(db, 'SELECT * FROM submissions WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id DESC', JSON.stringify([...ids]))
  return others.flatMap((o) => {
    const title = near.get(o.id) ?? 0
    const abstract = Math.max(...[s.abstract, s.abstract_alt].flatMap((m) => [overlap(m, o.abstract), overlap(m, o.abstract_alt)]))
    const why = [...(sameFile.has(o.id) ? ['the same file'] : []), ...(title >= TITLE ? [title > 0.99 ? 'the same title' : 'a very similar title'] : []), ...(abstract >= ABSTRACT ? [`${Math.round(abstract * 100)}% of the abstract in common`] : [])]
    if (why.length && ['submitted', 'in_review', 'revisions', 'accepted', 'scheduled'].includes(o.status)) why.push('still open here at the same time')
    return why.length ? [{ id: o.id, title: o.title, status: o.status, why }] : []
  })
}

/** The DOI in a reference, without punctuation that belongs to the sentence. */
export function doiIn(reference: string) {
  let doi = /10\.\d{4,9}\/[^\s"<>]+/.exec(reference)?.[0] ?? ''
  for (;;) {
    const last = doi.at(-1)
    if (last && (/[.,;:'’”]/.test(last) || (last === ')' && doi.split(')').length > doi.split('(').length) || (last === ']' && doi.split(']').length > doi.split('[').length))) doi = doi.slice(0, -1)
    else return doi.toLowerCase()
  }
}

export interface Reference { n: number; text: string; doi: string; problems: string[] }
/** What can be said about a reference list without looking anything up. */
export function references(refs: string): Reference[] {
  const seen = new Map<string, number>()
  const nextYear = new Date().getFullYear() + 1
  return list(refs, /\n/).map((text, i) => {
    const doi = doiIn(text)
    const problems: string[] = []
    // Page ranges and DOIs also hold four-digit numbers, so only an implausible year in brackets counts
    const year = /\((\d{4})[a-z]?\)/.exec(text)?.[1]
    if (!year && !/\b(1[5-9]|20)\d\d[a-z]?\b|n\.\s?d\.|forthcoming|in press|[۰-۹]{4}/i.test(text)) problems.push('No year.')
    if (year && Number(year) > nextYear) problems.push(`The year ${year} is in the future.`)
    if (!doi && /\bdoi\b/i.test(text)) problems.push('The DOI is incomplete.')
    if (text.length > 800) problems.push('Very long. There may be several references on one line.')
    for (const key of new Set([words(text.replace(/https?:\S+/g, '')).join(' '), doi].filter(Boolean))) {
      const first = seen.get(key)
      if (first && !problems.some((p) => p.startsWith('Same as'))) problems.push(`Same as reference ${first}.`)
      else if (!first) seen.set(key, i + 1)
    }
    return { n: i + 1, text, doi, problems }
  })
}

// ---------- Crossref ----------
type Work = { DOI: string; title?: string[]; author?: { family?: string }[]; 'container-title'?: string[]; issued?: { 'date-parts'?: number[][] }; 'update-to'?: { DOI: string; type: string }[] }
export interface Lookup { /** What was looked up, to notice later changes. */ of: string; elsewhere: { doi: string; title: string; where: string }[]; dois: Record<string, string>; checked: number; left: number; /** In which journals the works with a DOI appeared. */ journals?: Record<string, number> }
export class LookupError extends Error {}

const AT_ONCE = 30
const MAX_DOIS = 120
const SERIOUS: Record<string, string> = { retraction: 'Retracted', partial_retraction: 'Partly retracted', removal: 'Removed by its publisher', withdrawal: 'Withdrawn', expression_of_concern: 'Has an expression of concern' }
export const lookedUp = (s: Submission) => `${s.title}\n${references(s.refs).map((r) => r.doi).filter(Boolean).join('\n')}`

/** Ask Crossref about the title and the DOIs. Sends nothing else: no names, no abstract, no file. */
export async function lookUp(s: Submission): Promise<Lookup> {
  let last = 0
  const ask = async (query: string, tries = 4): Promise<Work[]> => {
    // Crossref allows one search a second to people without an account
    const wait = last + 1100 - Date.now()
    if (wait > 0) await new Promise((done) => setTimeout(done, wait))
    let r: Response
    try { r = await fetch(`https://api.crossref.org/works?${query}`, { headers: { 'user-agent': 'journal-reference-check/1.0' }, signal: AbortSignal.timeout(20_000) }) } catch { throw new LookupError('Crossref did not answer. Please try again later.') }
    last = Date.now()
    // Sites on Cloudflare share addresses, so others may have used up the limit for this second
    if (r.status === 429 && tries > 1) { await new Promise((done) => setTimeout(done, 1000 * (5 - tries) + Math.random() * 1000)); return ask(query, tries - 1) }
    if (!r.ok) throw new LookupError(r.status === 429 ? 'Crossref is busy. Please try again in a minute.' : `Crossref answered with status ${r.status}. Please try again later.`)
    return ((await r.json()) as { message: { items: Work[] } }).message.items
  }
  const cited = new Map(references(s.refs).filter((r) => r.doi).map((r) => [r.doi, r.text]))
  const all = [...cited.keys()]
  // A comma separates filters, and Crossref has no way to write one inside a DOI
  const dois = all.filter((d) => !d.includes(',')).slice(0, MAX_DOIS)
  const known = new Map<string, Work>()
  const found: Record<string, string> = {}
  for (let i = 0; i < dois.length; i += AT_ONCE) {
    const some = dois.slice(i, i + AT_ONCE)
    const filter = (name: string) => some.map((d) => `${name}:${encodeURIComponent(d)}`).join(',')
    for (const w of await ask(`filter=${filter('doi')}&select=DOI,title,container-title&rows=${AT_ONCE}`)) known.set(w.DOI.toLowerCase(), w)
    for (const w of await ask(`filter=${filter('updates')}&select=DOI,update-to&rows=200`)) for (const u of w['update-to'] ?? []) {
      const label = SERIOUS[u.type.replace(/-/g, '_').toLowerCase()]
      const doi = u.DOI.toLowerCase()
      if (label && cited.has(doi) && !found[doi]?.startsWith('Retracted')) found[doi] = `${label}.`
    }
  }
  // Other agencies, such as DataCite, register DOIs too
  const missing = dois.filter((d) => !known.has(d)).slice(0, 25)
  await Promise.all(missing.map(async (d) => {
    try {
      const { responseCode } = (await (await fetch(`https://doi.org/api/handles/${encodeURI(d).replace(/[?#]/g, encodeURIComponent)}?type=URL`, { signal: AbortSignal.timeout(10_000) })).json()) as { responseCode: number }
      if (responseCode === 100) found[d] = 'This DOI does not exist.'
    } catch { /* no answer is no finding */ }
  }))
  for (const [doi, w] of known) {
    const title = w.title?.[0]?.replace(/^(retracted|withdrawn)( article)?:\s*/i, '') ?? ''
    const inReference = new Set(words(cited.get(doi) ?? ''))
    const own = [...new Set(words(title.replace(/<[^>]+>/g, '')))]
    if (own.length > 2 && !found[doi] && own.filter((x) => inReference.has(x)).length / own.length < 0.5) found[doi] = `This DOI belongs to another work: “${title.slice(0, 200)}”.`
  }
  const journals: Record<string, number> = {}
  for (const w of known.values()) { const name = w['container-title']?.[0]; if (name) journals[name] = (journals[name] ?? 0) + 1 }
  const english = s.language === 'ur' && s.title_alt ? s.title_alt : s.title
  const elsewhere = (await ask(`query.bibliographic=${encodeURIComponent(english)}&select=DOI,title,container-title,issued&rows=10`)).filter((w) => likeness(w.title?.[0] ?? '', english) >= 0.8 && w.DOI.toLowerCase() !== s.doi.toLowerCase())
    .map((w) => ({ doi: w.DOI, title: w.title![0]!, where: [w['container-title']?.[0], w.issued?.['date-parts']?.[0]?.[0]].filter(Boolean).join(', ') }))
  return { of: lookedUp(s), elsewhere, dois: found, checked: Math.min(all.length, dois.length), left: all.length - dois.length, journals: Object.fromEntries(Object.entries(journals).sort((a, b) => b[1] - a[1]).slice(0, 40)) }
}
