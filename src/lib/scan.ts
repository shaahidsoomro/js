// What the integrity checks say about a manuscript. An editor's browser reads the file (public/integrity.js); this keeps and explains the findings.
import { type Author, type Submission, type User, UserError } from '../types'
import { all } from './db'
import { type Lookup, references } from './integrity'

export interface Finding { name: string; level: 'look' | 'weak' | 'good'; found: string[]; plain: string; harmless: string }
export interface Picture { kind: 'same' | 'copied' | 'tool'; a: number; b: number; turn: number; tool: string; preview: string }
export interface Scan {
  words: number; english: boolean; leftovers: { what: string; text: string }[]; style: { count: number; rate: number; words: string[] }; steady: number
  tortured: { said: string; means: string }[]; images: number; unread: number; drawings: number; patterns: number; pictures: Picture[]
}
export const TURNS = ['', 'turned by 90°', 'turned by 180°', 'turned by 270°', 'mirrored', 'mirrored and turned by 90°', 'mirrored top to bottom', 'mirrored and turned by 270°']

/** Read what a browser sent. Nothing in it is trusted. */
export function readScan(json: string): { scan: Scan; text: number[]; images: number[] } {
  try {
    const x = JSON.parse(json) as Record<string, any>
    const n = (v: unknown, max: number) => { const k = Number(v); if (!Number.isFinite(k) || k < 0 || k > max) throw 0; return k }
    const s = (v: unknown, max: number) => { if (typeof v !== 'string') throw 0; return v.slice(0, max) }
    const some = <T>(v: unknown, max: number, f: (e: any) => T): T[] => { if (!Array.isArray(v)) throw 0; return v.slice(0, max).map(f) }
    const hashes = (v: unknown, max: number) => [...new Set(some(v, max, (h) => { if (!Number.isSafeInteger(h) || h < 0) throw 0; return h as number }))]
    return {
      scan: {
        words: n(x.words, 1e6), english: x.english === true, steady: n(x.steady, 100), images: n(x.images, 1e4), unread: n(x.unread, 1e4), drawings: n(x.drawings, 1e4), patterns: n(x.patterns, 1e4),
        leftovers: some(x.leftovers, 12, (e) => ({ what: s(e.what, 100), text: s(e.text, 300) })), style: { count: n(x.style.count, 1e6), rate: n(x.style.rate, 1000), words: some(x.style.words, 15, (e) => s(e, 40)) },
        tortured: some(x.tortured, 20, (e) => ({ said: s(e.said, 80), means: s(e.means, 80) })),
        pictures: some(x.pictures, 20, (e) => ({ kind: e.kind === 'same' || e.kind === 'copied' ? e.kind : 'tool', a: n(e.a, 1e4), b: n(e.b, 1e4), turn: Math.floor(n(e.turn, 7)), tool: s(e.tool, 60), preview: typeof e.preview === 'string' && e.preview.length < 60_000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(e.preview) ? e.preview : '' })),
      }, text: hashes(x.text, 3000), images: hashes(x.prints, 160),
    }
  } catch { throw new UserError('The findings could not be read. Please reload the page and try again.') }
}

export interface Shared { id: number; title: string; status: Submission['status']; share: number; images: number; /** Nobody wrote both. */ strangers: number }
/** Manuscripts checked before that hold the same passages or pictures. */
export const shared = async (db: D1Database, id: number) => (await all<Shared & { n: number; mine: number; theirs: number }>(db, `SELECT s.id, s.title, s.status, x.n, x.images,
    (SELECT COUNT(*) FROM prints WHERE submission_id = ?1 AND kind = 'text') AS mine, (SELECT COUNT(*) FROM prints WHERE submission_id = s.id AND kind = 'text') AS theirs,
    NOT EXISTS (SELECT 1 FROM authors a JOIN authors b ON b.email = a.email WHERE a.submission_id = ?1 AND b.submission_id = s.id) AS strangers
  FROM (SELECT o.submission_id, SUM(o.kind = 'text') AS n, SUM(o.kind = 'image') AS images FROM prints p JOIN prints o ON o.kind = p.kind AND o.hash = p.hash AND o.submission_id <> p.submission_id WHERE p.submission_id = ?1 GROUP BY o.submission_id) x
  JOIN submissions s ON s.id = x.submission_id ORDER BY x.n DESC LIMIT 20`, id))
  .map((x) => ({ ...x, share: x.n >= 8 ? Math.round((100 * x.n) / Math.max(1, Math.min(x.mine, x.theirs))) : 0 })).filter((x) => x.share >= 10 || x.images)

/** Hints that a text was written by a machine. None of them proves it. */
export function machineText(x: Scan, declared: string): Finding[] {
  const out: Finding[] = []
  if (x.leftovers.length) out.push({ name: 'Text left behind by a chatbot', level: 'look', found: x.leftovers.map((l) => `${l.what}: “${l.text}”`), plain: 'These words usually come from a chatbot’s answer and were not removed.', harmless: 'A paper about chatbots may quote such sentences. Read them in their place.' })
  if (!x.english) return out
  if (x.style.count >= 12 && x.style.rate >= 6 && x.style.words.length >= 6) out.push({ name: 'Words that chatbots like', level: 'weak', found: [`${x.style.count} times, or ${x.style.rate} in every thousand words: ${x.style.words.join(', ')}`], plain: 'These words became much more common in papers after chatbots appeared.', harmless: 'Many people write this way, above all in a second language or after language editing.' })
  if (x.steady > 0 && x.steady < 0.32) out.push({ name: 'Sentences of the same length', level: 'weak', found: [`The length of the sentences varies little (${x.steady}; often 0.5 or more).`], plain: 'People usually mix short and long sentences more than chatbots do.', harmless: 'Careful editing, or a plain style, has the same effect.' })
  if (out.length && declared.trim()) out[0]!.found.push(`What the authors declare about AI tools: “${declared.trim().slice(0, 300)}”`)
  return out
}

const FREE = /@(gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|icloud|aol|gmx|proton(mail)?|mail|yandex|qq|163|126|foxmail|rediffmail)\.[a-z.]+$/i
export const freeMail = (email: string) => FREE.test(email)
const plain = (v: string) => v.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** Patterns that papers for sale often show. One alone means little; several together deserve a closer look. */
export async function millSigns(db: D1Database, s: Submission, authors: Author[], scan: Scan | null, same: Shared[]): Promise<Finding[]> {
  const [names, sender] = (await db.batch<Record<string, any>>([
    db.prepare(`SELECT DISTINCT a.email, b.given_name || ' ' || b.family_name AS name FROM authors a JOIN authors b ON b.email = a.email AND lower(b.family_name) <> lower(a.family_name) AND lower(b.given_name) <> lower(a.given_name) WHERE a.submission_id = ? LIMIT 10`).bind(s.id),
    db.prepare(`SELECT u.email, (SELECT COUNT(*) FROM submissions o WHERE o.submitter_id = u.id AND abs(julianday(o.submitted_at) - julianday(?2)) <= 90) AS papers,
      (SELECT COUNT(DISTINCT x.email) FROM submissions o JOIN authors x ON x.submission_id = o.id WHERE o.submitter_id = u.id AND abs(julianday(o.submitted_at) - julianday(?2)) <= 90) AS people FROM users u WHERE u.id = ?1`).bind(s.submitter_id, s.submitted_at),
  ])).map((r) => r.results) as [{ email: string; name: string }[], { email: string; papers: number; people: number }[]]
  const out: Finding[] = []
  const add = (level: Finding['level'], name: string, found: string[], why: string, harmless: string) => { if (found.length) out.push({ name, level, found, plain: why, harmless }) }
  add('look', 'Odd words for known terms', (scan?.tortured ?? []).map((t) => `“${t.said}” instead of “${t.means}”`), 'Programs that disguise copied text replace words, and turn fixed terms into nonsense.', 'A poor translation can do the same.')
  add('look', 'Text shared with a paper by other people', same.filter((x) => x.strangers && x.share).map((x) => `About ${x.share}% in common with submission ${x.id}`), 'Paper mills reuse one text for many buyers.', 'Both may describe the same project or quote the same source.')
  add('look', 'One address, several names', names.map((n) => `${n.email} was also used by ${n.name}`), 'A seller may send papers for different people from one address.', 'Someone may have married, or a colleague may have sent the paper.')
  const from = sender[0]
  if (from && !authors.some((a) => a.email === from.email)) add('weak', 'The sender is not an author', ['The account that sent this paper is not on the list of authors.'], 'Agents send papers for people who bought them.', 'An assistant or a university office may have sent it.')
  if (from && from.papers >= 3 && from.people >= from.papers) add('weak', 'Many papers from one account', [`${from.papers} papers with ${from.people} different authors within 90 days`], 'An author rarely finishes several papers with different people in so little time.', 'The person may lead a group, or send the papers of a conference.')
  if (authors.length > 1 && authors.every((a) => freeMail(a.email))) add('weak', 'No address of an institution', ['Every author uses a free email service.'], 'Free addresses can be opened under any name.', 'Very common where universities give no lasting addresses, also in Pakistan.')
  if (authors.length && authors.every((a) => !a.orcid && !a.affiliation)) add('weak', 'Authors who are hard to trace', ['No author gives an institution or an ORCID iD.'], 'Invented authors leave no traces.', 'Independent and early-career scholars often have neither.')
  return out
}

/** Reference lists that favour one person or journal more than usual. */
export function stacking(s: Submission, authors: Pick<Author, 'given_name' | 'family_name'>[], reviewers: { given_name: string; family_name: string }[], journal: string, lookup: Lookup | null): Finding[] {
  const refs = references(s.refs)
  const out: Finding[] = []
  const add = (name: string, found: string, why: string, harmless: string, level: Finding['level'] = 'weak') => out.push({ name, level, found: [found], plain: why, harmless })
  const many = (n: number, of: number, share: number, least = 5) => n >= least && n / of >= share
  const by = (p: { given_name: string; family_name: string }) => {
    const [family, first] = [plain(p.family_name), plain(p.given_name)[0]]
    // The names stand before the year: "Khan, A. B., & Malik, S. (2020)"
    return family && first ? refs.filter((r) => { const head = ` ${plain(r.text.split(/\(?\b(?:1[89]|20)\d\d/)[0]!.slice(0, 300))} `; return head.includes(` ${family} ${first}`) || new RegExp(` ${first}\\p{L}*( \\p{L})? ${family} `, 'u').test(head) }).length : 0
  }
  const own = authors.map((a) => ({ a, n: by(a) })).sort((p, q) => q.n - p.n)[0]
  if (own && many(own.n, refs.length, 0.25)) add('Many references to an author’s own work', `${own.n} of ${refs.length} references are by ${own.a.given_name} ${own.a.family_name}.`, 'Citing oneself raises one’s own numbers.', 'Someone who has worked on a subject for years cites earlier steps.')
  const leads = new Map<string, number>()
  for (const r of refs) { const lead = plain(r.text.replace(/^\s*(\[\d+\]|\d+[.)])\s*/, '').split(/[,(]/)[0]!); if (lead && lead.length < 40) leads.set(lead, (leads.get(lead) ?? 0) + 1) }
  const top = [...leads].filter(([k]) => !authors.some((a) => plain(a.family_name) === k)).sort((p, q) => q[1] - p[1])[0]
  if (top && many(top[1], refs.length, 0.25)) add('Many references to one name', `${top[1]} of ${refs.length} references begin with “${top[0]}”.`, 'Groups sometimes agree to cite each other.', 'Different people can share a name, and some subjects have one leading scholar.')
  const [place, n] = Object.entries(lookup?.journals ?? {}).sort((p, q) => q[1] - p[1])[0] ?? ['', 0]
  const known = Object.values(lookup?.journals ?? {}).reduce((p, q) => p + q, 0)
  if (many(n, known, 0.3)) add('Many references to one journal', `${n} of the ${known} works found in Crossref appeared in “${place}”.`, 'Journals and authors have been caught trading citations.', 'In a narrow field, most work appears in one or two journals.')
  const ours = journal ? refs.filter((r) => plain(r.text).includes(plain(journal))).length : 0
  if (many(ours, refs.length, 0.2, 3)) add('Many references to this journal', `${ours} of ${refs.length} references are to this journal.`, 'Indexes remove journals whose authors cite them too often.', 'The paper may answer earlier articles in the journal.')
  for (const r of reviewers) { const k = by(r); if (k >= 3) add('References to a reviewer', `${k} references are by ${r.given_name} ${r.family_name}, who was asked to review this paper.`, 'A reviewer may have asked for citations of their own work.', 'Reviewers are chosen because they publish on the subject.', 'look') }
  return out
}

export interface Checked extends Pick<User, 'id' | 'email' | 'given_name' | 'family_name' | 'affiliation' | 'orcid'> { identity_how: string; identity_note: string; identity_at: string | null; verified_at: string | null; twins: number; hasty: number; repeated: number }
export const IDENTITY = { institution: 'Page or directory of the institution', orcid: 'ORCID record with matching work', known: 'Known to an editor in person', call: 'Phone or video call', other: 'Another way' } as const
/** People as reviewers, with what may be odd about them. Papers of the viewer stay out of the numbers. */
export const identities = (db: D1Database, viewer: User, where: string, ...values: number[]) => all<Checked>(db, `SELECT u.*, (SELECT COUNT(*) FROM users o WHERE o.id <> u.id AND ((u.orcid <> '' AND o.orcid = u.orcid) OR (lower(o.given_name) = lower(u.given_name) AND lower(o.family_name) = lower(u.family_name)))) AS twins,
    (SELECT COUNT(*) FROM reviews r JOIN submissions s ON s.id = r.submission_id WHERE r.reviewer_id = u.id AND r.status = 'completed' AND julianday(r.completed_at) - julianday(r.invited_at) < 0.125 AND ${NOT_OWN}) AS hasty,
    (SELECT COUNT(*) FROM reviews r JOIN submissions s ON s.id = r.submission_id WHERE r.reviewer_id = u.id AND length(r.comments_author) > 200 AND ${NOT_OWN} AND EXISTS (SELECT 1 FROM reviews o WHERE o.submission_id <> r.submission_id AND length(o.comments_author) > 200 AND substr(o.comments_author, 1, 200) = substr(r.comments_author, 1, 200))) AS repeated
  FROM users u WHERE ${where} ORDER BY u.family_name LIMIT 50`, viewer.id, viewer.email, ...values)
const NOT_OWN = 's.submitter_id <> ?1 AND NOT EXISTS (SELECT 1 FROM authors x WHERE x.submission_id = s.id AND x.email = ?2)'
export function oddities(p: Checked, authors: Author[] = []) {
  return [
    ...(authors.some((a) => a.email !== p.email && plain(`${a.given_name} ${a.family_name}`) === plain(`${p.given_name} ${p.family_name}`)) ? ['Has the same name as an author, but another address.'] : []),
    ...(authors.some((a) => p.orcid && a.orcid === p.orcid) ? ['Has the ORCID iD of an author.'] : []),
    ...(p.twins ? ['Another account has the same name or ORCID iD.'] : []), ...(p.repeated ? ['Sent a review that begins with the same words as a review of another paper.'] : []),
    ...(p.hasty ? [`${p.hasty === 1 ? 'One review was' : `${p.hasty} reviews were`} sent within three hours of the invitation.`] : []),
    ...(p.verified_at ? [] : ['Has not confirmed the email address yet.']),
    ...(freeMail(p.email) && !p.orcid ? ['Uses a free email service and gives no ORCID iD.'] : []), ...(p.affiliation ? [] : ['Gives no institution.']),
  ]
}
