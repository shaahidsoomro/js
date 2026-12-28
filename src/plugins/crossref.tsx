import { Hono } from 'hono'
import type { FC } from 'hono/jsx'
import { explain } from '../lib/doi'
import type { Plugin } from './types'
import { type App, type Article, type Env, type Settings, UserError } from '../types'
import { handled } from '../lib/access'
import { editorOnly } from '../lib/auth'
import { firstPage, lastPage } from '../lib/cite'
import { all, articles, now, one, run } from '../lib/db'
import { day, list, xml } from '../lib/text'

const MAX_ATTEMPTS = 8
const DEFAULT_SUFFIX = '{acronym}.v{volume}i{number}.{id}'

const queue = (db: D1Database, id: number, prefix: string) => db.prepare(`INSERT INTO doi_deposits (submission_id, status, queued_at, next_at) SELECT id, 'queued', ?, ? FROM submissions WHERE id = ? AND instr(doi, ? || '/') = 1
  ON CONFLICT DO UPDATE SET status = 'queued', queued_at = excluded.queued_at, next_at = excluded.next_at, attempts = 0, message = ''`).bind(now(), now(), id, prefix)

/** The DOI that an article gets, unless it has one. */
export function doiFor(s: Settings, i: { id: number; volume: number; number: number; year: number }) {
  if (!s.crossref_prefix) return ''
  const values: Record<string, string | number> = { acronym: (s.acronym || 'article').toLowerCase().replace(/[^a-z0-9]/g, ''), ...i }
  return `${s.crossref_prefix}/${(s.crossref_suffix || DEFAULT_SUFFIX).replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ''))}`
}
/** Give articles their DOIs and have them registered. */
export const assign = (db: D1Database, s: Settings, items: { id: number; volume: number; number: number; year: number }[]) => (s.crossref_prefix ? items.flatMap((i) => [db.prepare("UPDATE submissions SET doi = ? WHERE id = ? AND doi = ''").bind(doiFor(s, i), i.id), queue(db, i.id, s.crossref_prefix!)]) : [])

const el = (name: string, value: string | number | undefined | null) => (value ? `<${name}>${xml(String(value))}</${name}>` : '')
const published = (iso: string) => { const [y, m, d] = day(iso).split('-'); return `<publication_date media_type="online"><month>${m}</month><day>${d}</day><year>${y}</year></publication_date>` }

/** One article as a Crossref 5.4.0 deposit, https://www.crossref.org/documentation/schema-library/ */
export function depositXml(a: Article, s: Settings, stamp: number) {
  const url = `${s.site_url}/article/${a.id}`
  const other = a.language === 'ur' ? 'en' : 'ur'
  const abstract = (text: string, lang: string) => (text ? `<jats:abstract xml:lang="${lang}">${text.split(/\n+/).filter((p) => p.trim()).map((p) => `<jats:p>${xml(p)}</jats:p>`).join('')}</jats:abstract>` : '')
  const refs = list(a.refs, /\n/)
  return `<?xml version="1.0" encoding="UTF-8"?>
<doi_batch xmlns="http://www.crossref.org/schema/5.4.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:jats="http://www.ncbi.nlm.nih.gov/JATS1" xmlns:ai="http://www.crossref.org/AccessIndicators.xsd" version="5.4.0" xsi:schemaLocation="http://www.crossref.org/schema/5.4.0 https://www.crossref.org/schemas/crossref5.4.0.xsd">
<head><doi_batch_id>${a.id}-${stamp}</doi_batch_id><timestamp>${stamp}</timestamp><depositor>${el('depositor_name', s.crossref_depositor || s.publisher)}${el('email_address', s.crossref_email || s.contact_email)}</depositor>${el('registrant', s.publisher)}</head>
<body><journal>
<journal_metadata language="en">${el('full_title', s.name)}${el('abbrev_title', s.acronym)}${s.issn_print ? `<issn media_type="print">${s.issn_print}</issn>` : ''}${s.issn_online ? `<issn media_type="electronic">${s.issn_online}</issn>` : ''}</journal_metadata>
<journal_issue>${published(a.issue.published_at!)}<journal_volume>${el('volume', a.issue.volume)}</journal_volume>${el('issue', a.issue.number)}</journal_issue>
<journal_article publication_type="full_text" language="${a.language}">
<titles>${a.language === 'ur' && a.title_alt ? `${el('title', a.title_alt)}<original_language_title language="ur">${xml(a.title)}</original_language_title>` : el('title', a.title)}</titles>
<contributors>${a.authors.map((x, i) => `<person_name sequence="${i ? 'additional' : 'first'}" contributor_role="author">${el('given_name', x.given_name)}${el('surname', x.family_name)}${x.affiliation ? `<affiliations><institution>${el('institution_name', x.affiliation)}${x.ror ? `<institution_id type="ror">https://ror.org/${x.ror}</institution_id>` : ''}</institution></affiliations>` : ''}${x.orcid ? `<ORCID authenticated="false">https://orcid.org/${x.orcid}</ORCID>` : ''}</person_name>`).join('')}</contributors>
${abstract(a.abstract, a.language)}${abstract(a.abstract_alt, other)}
${published(a.published_at!)}
${firstPage(a.pages) ? `<pages>${el('first_page', firstPage(a.pages))}${el('last_page', lastPage(a.pages))}</pages>` : ''}
${s.licence_url ? `<ai:program name="AccessIndicators"><ai:free_to_read/><ai:license_ref applies_to="vor">${xml(s.licence_url)}</ai:license_ref></ai:program>` : ''}
<doi_data>${el('doi', a.doi)}${el('resource', url)}${a.galley ? `<collection property="text-mining"><item><resource mime_type="application/pdf">${xml(`${url}/pdf`)}</resource></item></collection>` : ''}</doi_data>
${refs.length ? `<citation_list>${refs.map((r, i) => `<citation key="ref${i + 1}">${el('unstructured_citation', r)}</citation>`).join('')}</citation_list>` : ''}
</journal_article></journal></body></doi_batch>`
}

const routes = new Hono<App>()
routes.post('/editor/doi/:id', editorOnly, async (c) => {
  const s = await handled(c)
  if (s.status !== 'published' || !s.doi) throw new UserError('Only published articles with a DOI can be registered.', 409)
  const prefix = c.get('settings').crossref_prefix
  if (!prefix || !s.doi.startsWith(`${prefix}/`)) throw new UserError('This DOI does not start with the journal’s prefix, so it cannot be registered here.')
  await queue(c.env.DB, s.id, prefix).run()
  return c.redirect(`/editor/submissions/${s.id}?ok=queued`, 303)
})

/** Why Crossref refused an article, in plain words, with its own words one click away. */
export const Refusal: FC<{ message: string }> = ({ message }) => { const { text, fix } = explain(message); return <><p><strong>{text}</strong> {fix}</p><details><summary>What Crossref wrote</summary><p class="keep mono">{message}</p></details></> }

export const crossref: Plugin = {
  id: 'crossref', name: 'Crossref DOIs', description: 'Gives each article a DOI when it is published and registers it with Crossref. Later changes to an article are sent again.',
  settings: [
    { key: 'crossref_prefix', label: 'DOI prefix', required: true, hint: 'From Crossref, for example 10.12345', check: (v) => { if (!/^10\.\d{4,9}$/.test(v)) throw new UserError('The DOI prefix should look like 10.12345.'); return v } },
    { key: 'crossref_suffix', label: 'DOI ending', hint: `Uses {acronym}, {volume}, {number}, {year} and {id}. Empty means ${DEFAULT_SUFFIX}. Existing DOIs never change.`, check: (v) => { if (v && (!v.includes('{id}') || !/^[\w.\-{}/]+$/.test(v))) throw new UserError('The DOI ending must include {id} and use only letters, digits, dots, hyphens and slashes.'); return v } },
    { key: 'crossref_depositor', label: 'Depositor name', hint: 'Empty means the publisher.' }, { key: 'crossref_email', label: 'Depositor email', hint: 'Empty means the journal contact email.' },
    { key: 'crossref_test', label: 'Use Crossref’s test system', checkbox: true },
  ],
  problems: (env, s) => [
    ...(env.CROSSREF_USER && env.CROSSREF_PASSWORD ? [] : ['Add the CROSSREF_USER and CROSSREF_PASSWORD secrets in Cloudflare. They come with Crossref membership.']),
    ...(s.crossref_prefix ? [] : ['Enter the DOI prefix.']), ...(s.site_url ? [] : ['Enter the public address of this site under Settings.']),
    ...(s.issn_online || s.issn_print ? [] : ['Enter an ISSN under Settings. Crossref needs one to identify the journal.']), ...(s.crossref_test === '1' ? ['Test system is on, so DOIs will not work for readers.'] : []),
  ],
  routes,
  published: (c, items) => assign(c.env.DB, c.get('settings'), items),
  changed: (c, id) => [c.env.DB.prepare("UPDATE doi_deposits SET status = 'queued', queued_at = ?, next_at = ?, attempts = 0 WHERE submission_id = ?").bind(now(), now(), id)],
  async tick(env, s) {
    if (!env.CROSSREF_USER || !env.CROSSREF_PASSWORD || !s.crossref_prefix || !s.site_url || !(s.issn_online || s.issn_print)) return
    // Claiming a deposit moves its next attempt forward, so two runs cannot both send it
    const due = await all<{ submission_id: number; queued_at: string; attempts: number }>(env.DB, `UPDATE doi_deposits SET attempts = attempts + 1, next_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+' || (5 * (1 << attempts)) || ' minutes')
      WHERE submission_id IN (SELECT submission_id FROM doi_deposits WHERE status = 'queued' AND next_at <= ? ORDER BY next_at LIMIT 5) RETURNING submission_id, queued_at, attempts`, now())
    for (const d of due) {
      let message = ''
      let done = false
      try {
        const [a] = await articles(env.DB, 's.id = ?', [d.submission_id])
        if (!a) throw new Error('The article is not published.')
        const stamp = Date.now()
        const form = new FormData()
        for (const [k, v] of [['usr', env.CROSSREF_USER], ['pwd', env.CROSSREF_PASSWORD], ['operation', 'doMDUpload']] as const) form.set(k, v)
        form.set('mdFile', new File([depositXml(a, s, stamp)], `${a.id}-${stamp}.xml`, { type: 'application/xml' }))
        const response = await fetch(`https://${s.crossref_test === '1' ? 'test' : 'api'}.crossref.org/v2/deposits`, { method: 'POST', body: form, signal: AbortSignal.timeout(30_000) })
        const body = await response.text()
        const field = (name: string) => body.match(new RegExp(`<${name}>([^<]*)</${name}>`))?.[1]
        message = [...body.matchAll(/<msg>([^<]*)<\/msg>/g)].map((m) => m[1]).join(' ')
        // Only an explicit count of no failures means the DOI is registered
        done = response.ok && field('failure_count') === '0'
        if (response.status === 401) message = 'Crossref did not accept the user name and password.'
        else if (!done && !message) message = `Crossref answered with status ${response.status}.`
      } catch (e) { message = String(e) }
      const status = done ? 'registered' : d.attempts >= MAX_ATTEMPTS ? 'failed' : 'queued'
      // Skipped when the article changed meanwhile, because a newer deposit is waiting
      await run(env.DB, 'UPDATE doi_deposits SET status = ?, message = ?, registered_at = CASE WHEN ? THEN ? ELSE registered_at END WHERE submission_id = ? AND queued_at = ?', status, message.slice(0, 500), done ? 1 : 0, now(), d.submission_id, d.queued_at)
    }
  },
  async editorPanel(c, s) {
    if (s.status !== 'published') return null
    const d = await one<{ status: 'queued' | 'registered' | 'failed'; message: string }>(c.env.DB, 'SELECT * FROM doi_deposits WHERE submission_id = ?', s.id)
    return <section class="block"><h2>DOI registration</h2><div>
      <p><span class={`status ${d ? { queued: 'act', registered: 'good', failed: 'bad' }[d.status] : ''}`}>{d ? { queued: 'Waiting', registered: 'Registered', failed: 'Failed' }[d.status] : 'Not sent'}</span></p>
      {d && d.status !== 'registered' && d.message && <Refusal message={d.message} />}
      {s.doi ? <form method="post" action={`/editor/doi/${s.id}`}><button class="button quiet small">{d ? 'Send again' : 'Register this DOI'}</button></form> : <p>Enter a DOI under Publication first.</p>}
    </div></section>
  },
}
