// DOIs: what Crossref's answers mean, whether a DOI leads to its article, and DOIs for articles that have none.
import type { Settings } from '../types'
import { all, now } from './db'

export interface Explained { text: string; fix: string }
/** Texts from https://www.crossref.org/documentation/register-maintain-records/verify-your-registration/troubleshooting-submissions/, read on 27 December 2026. */
const ERRORS: [RegExp, string, string][] = [
  [/did not accept the user name/i, 'Crossref did not accept the user name and password.', 'Store the right ones in Cloudflare as CROSSREF_USER and CROSSREF_PASSWORD, then send the article again.'],
  [/not allowed to add records for prefix/i, 'The Crossref account may not register DOIs with this prefix.', 'Compare the prefix under Plugins with the one in Crossref’s welcome email. If they agree, ask Crossref support.'],
  [/can.t submit into handle/i, 'The prefix is not set up correctly at Crossref.', 'This is Crossref’s mistake to repair. Write to its support.'],
  [/owned by publisher|different publisher/i, 'Crossref has this ISSN under another publisher.', 'If the journal is yours, ask Crossref support to transfer the title to your prefix.'],
  [/assigned to another title/i, 'Crossref has this ISSN under a slightly different journal name.', 'Compare the journal name in Settings with the name on the ISSN Portal, letter by letter. If yours is right, ask Crossref support to change its record.'],
  [/not allowed to add or update records for the title/i, 'The Crossref account may not register articles of this journal.', 'Check the journal name and the prefix. If they are right, ask Crossref support.'],
  [/ISSN.*already been assigned/i, 'The journal name, publisher or ISSN differs from what Crossref has on record.', 'Look the ISSN up in Crossref’s title list, correct Settings if needed, or ask Crossref support to change its record.'],
  [/ISSN.*is invalid/i, 'Crossref says that the ISSN is not a valid number.', 'Correct the ISSN in Settings.'],
  [/title.*previously deleted/i, 'Crossref once deleted a journal with this name.', 'Ask Crossref support to bring it back.'],
  [/different DOI assigned/i, 'Crossref has another DOI for the journal itself.', 'Ask Crossref support which one is right.'],
  [/contains invalid characters/i, 'The DOI contains a character that Crossref does not accept.', 'Use only letters A to Z, digits, dots, hyphens and slashes. A long dash often looks like a hyphen.'],
  [/less or equal to previously submitted/i, 'Crossref already has a newer version of this record.', 'Send the article again.'],
  [/orcid/i, 'An ORCID iD is not written correctly.', 'Correct the ORCID iD of the author under Edit details, then send the article again.'],
  [/not well-formed|does not validate|cvc-|Invalid content|JDOMParse|must consist of well-formed/i, 'Crossref could not read one of the article’s details.', 'Look for unusual characters in the title, names, abstract and references. If nothing stands out, pass the words below to whoever looks after this site.'],
  [/added with conflict/i, 'The DOI works, but Crossref has another DOI with the same details.', 'Look for an article that was registered twice.'],
  [/not published/i, 'The article is not published.', 'Publish it first.'],
  [/status 4(03|29)|status 5|timeout|timed out|fetch|network|connection/i, 'Crossref did not answer properly.', 'Nothing to do yet. The site tries again by itself.'],
]
export function explain(message: string): Explained {
  const [, text, fix] = ERRORS.find(([sign]) => sign.test(message)) ?? []
  return text ? { text, fix: fix! } : { text: 'Crossref refused this article.', fix: 'Its own words are below. Crossref support can explain them.' }
}

export type DoiState = 'good' | 'elsewhere' | 'missing' | 'unknown'
/** The address of an article without what differs harmlessly. */
const address = (url: string) => { try { const u = new URL(url); return `${u.hostname.replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}`.toLowerCase() } catch { return url } }
export const doiPath = (doi: string) => encodeURI(doi).replace(/[?#]/g, encodeURIComponent)

export async function resolveDoi(doi: string, expected: string): Promise<{ state: DoiState; found: string }> {
  try {
    const r = await fetch(`https://doi.org/api/handles/${doiPath(doi)}?type=URL`, { headers: { 'user-agent': 'journal-doi-check/1.0' }, signal: AbortSignal.timeout(10_000) })
    const answer = (await r.json()) as { responseCode?: number; values?: { type: string; data: { value: unknown } }[] }
    if (answer.responseCode === 100) return { state: 'missing', found: '' }
    const found = answer.values?.find((v) => v.type === 'URL')?.data.value
    if (answer.responseCode !== 1 || typeof found !== 'string') return { state: 'unknown', found: '' }
    return { state: address(found) === address(expected) ? 'good' : 'elsewhere', found: found.slice(0, 500) }
  } catch { return { state: 'unknown', found: '' } }
}
/** At most this many in one go: the free plan allows 50 requests to other sites. */
export const DOI_BATCH = 30
/** Look up the DOIs that were checked longest ago. A DOI that waits for Crossref cannot work yet. */
export async function checkDois(db: D1Database, s: Settings, limit = DOI_BATCH, before = now()) {
  if (!s.site_url) return 0
  const due = await all<{ id: number; doi: string }>(db, `SELECT s.id, s.doi FROM submissions s LEFT JOIN doi_checks k ON k.submission_id = s.id AND k.doi = s.doi LEFT JOIN doi_deposits d ON d.submission_id = s.id
    WHERE s.status = 'published' AND s.doi <> '' AND (d.status IS NULL OR d.registered_at IS NOT NULL) AND (k.checked_at IS NULL OR k.checked_at < ?) ORDER BY COALESCE(k.checked_at, ''), s.id LIMIT ?`, before, limit)
  const results: D1PreparedStatement[] = []
  // Six at a time, as many connections as a Worker may hold open
  const next = async (): Promise<void> => {
    const a = due.shift()
    if (!a) return
    const { state, found } = await resolveDoi(a.doi, `${s.site_url}/article/${a.id}`)
    results.push(db.prepare(`INSERT INTO doi_checks (submission_id, doi, state, found, checked_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT DO UPDATE SET doi = excluded.doi, state = excluded.state, found = excluded.found, checked_at = excluded.checked_at`).bind(a.id, a.doi, state, found, now()))
    return next()
  }
  await Promise.all(Array.from({ length: 6 }, next))
  if (results.length) await db.batch(results)
  return results.length
}
