import { Hono } from 'hono'
import { Indexing } from '../views/indexes'
import type { FC } from 'hono/jsx'
import { type App, type Article, type C, type FileRow, type GuestEditor, type Issue, type Notice, type PageLink, UserError } from '../types'
import { guestEditors, isEditor, openCalls } from '../lib/access'
import { coverLink, sendCover } from '../lib/covers'
import { bibtex, cite, firstPage, lastPage, ris, STYLES, type Style } from '../lib/cite'
import { all, articles, issueName, matchQuery, now, one, publishedIssues } from '../lib/db'
import { sendFile } from '../lib/files'
import { countryName, id } from '../lib/form'
import { countUse, homeMetrics, niceMaximum } from '../lib/metrics'
import { both, lang, t } from '../lib/i18n'
import { active } from '../plugins'
import { jats } from '../lib/exports'
import { day, fill, links, list, markup, number, plain } from '../lib/text'
import { ArticleCard, Field, Mark, NOTICE_KINDS, Page, pageTitle, When, names, origin } from '../views/ui'
import { DECLARATIONS, Statements } from '../views/submission'

export interface Member { name: string; role: string; affiliation: string; name_ur: string; role_ur: string; affiliation_ur: string }
interface Announcement { id: number; title: string; title_ur: string; body: string; body_ur: string; published_at: string }
/** What an Urdu text written by an editor needs, so that it reads right to left and is never translated again. */
const URDU = { lang: 'ur', dir: 'rtl', translate: 'no' } as const
const ownUrdu = (text: string) => (lang() === 'ur' && text ? URDU : { dir: 'auto' as const })

export const publicRoutes = new Hono<App>()

const article = async (c: C): Promise<Article> => {
  const [found] = await articles(c.env.DB, 's.id = ?', [id(c)])
  if (!found) throw new UserError('This article was not found.', 404)
  return found
}

publicRoutes.get('/', async (c) => {
  const s = c.get('settings')
  const [[issue], news, metrics, calls] = await Promise.all([
    publishedIssues(c.env.DB),
    all<Announcement>(c.env.DB, 'SELECT * FROM announcements ORDER BY published_at DESC, id DESC LIMIT 3'),
    homeMetrics(c.env.DB), openCalls(c.env.DB),
  ])
  const contents = issue ? await articles(c.env.DB, 's.issue_id = ?', [issue.id]) : []
  const sections = [...new Map(contents.map((a) => [a.section, a.section_ur]))]
  const { totals } = metrics
  const introduction = fill(s, (lang() === 'ur' && s.introduction_ur) || s.introduction || '')
  const hasTotals = totals.articles > 0
  const indexing = links(s.indexing ?? '')
  const authorLinks = links(s.author_links ?? '')
  const facts: [string, string, string?][] = [['Publisher', s.publisher ?? '', s.publisher_url], ['Frequency', t(s.frequency ?? '')], ...active(s).flatMap((p) => p.facts?.(s) ?? []), ['Licence', s.licence_name ?? '', s.licence_url], ['Metadata', 'OAI-PMH', '/oai?verb=Identify']]
  return c.html(
    <Page c={c} description={introduction} citing>
      <section class={`hero${hasTotals ? ' has-totals' : ''}`}>
        <div class="hero-main">
          <ul class="labels bare">{list(s.labels ?? '').map((l) => <li>{t(l)}</li>)}</ul>
          <h1 lang="en">{s.name}</h1>
          <p>{introduction}</p>
          <form class="hero-search" action="/search" role="search">
            <label class="sr" for="hero-q">{t('Search articles')}</label>
            <input id="hero-q" type="search" name="q" placeholder={t('Title, author, keyword or DOI')} />
            <button class="button accent">{t('Search')}</button>
          </form>
          <div class="row">
            {s.accepting === '1' && <a class="button accent" href="/submit">{t('Submit a manuscript')}</a>}
            {issue ? <a class="button glass" href="/issues">{t('View all issues')}</a> : <a class="button glass" href="/p/about">{t('About the journal')}</a>}
          </div>
        </div>
        <div class="edition">
          <span class="label">{issue ? t('Current issue') : t('First issue')}</span>
          {issue?.cover_key ? <Cover i={issue} /> : <div class="cover" aria-hidden="true">
            {s.issn_online && <span class="mono">{t('e-ISSN')}{' '}{s.issn_online}</span>}
            <strong lang="en" translate="no">{s.name}</strong><Mark /><small>{issue ? issueName(issue) : s.publisher}</small>
          </div>}
          {issue ? <><h2>{issueName(issue)}</h2><p>{t('Published')}{' '}<When at={issue.published_at!} /></p><a class="button" href={`/issues/${issue.id}`}>{t('Table of contents')}</a></>
            : <><h2>{t('In preparation')}</h2><p>{t('Articles will appear here when the first issue is published.')}</p></>}
        </div>
      </section>
      {hasTotals && <dl class="totals">
        {([['Published articles', totals.articles], ['Published issues', totals.issues], ['Published authors', totals.authors], ['Author countries', totals.countries]] as const).map(([k, v]) => <div><dt>{t(k)}</dt><dd>{number(v)}</dd></div>)}
      </dl>}

      <div class="columns space">
        <div>
          {issue && <section>
            <div class="section-head"><h2>{t('In this issue')}</h2><a class="pill mono" href={`/issues/${issue.id}`}>{issueName(issue)}</a></div>
            {sections.length > 1 && <div class="filters" role="group" aria-label={t('Filter by section')} hidden>
              <button type="button" data-filter="">{t('All sections')}</button>{sections.map(([x, urdu]) => <button type="button" data-filter={x}>{both(x, urdu)}</button>)}<span role="status"></span>
            </div>}
            <ul class="cards">{contents.map((a) => <li data-section={a.section}><ArticleCard a={a} /></li>)}</ul>
          </section>}
          <section class={issue ? 'news' : ''}>
            <div class="section-head"><h2>{t('Announcements')}</h2>{news.length > 0 && <a class="pill" href="/announcements">{t('View all')}</a>}</div>
            <div class="panel">{news.length ? <News items={news} heading="h3" /> : <p class="muted">{t('There are no announcements yet.')}</p>}</div>
          </section>
        </div>
        <aside class="side" aria-label={t('Journal information')}>
          <section class="block"><h2>{t('Journal details')}</h2><dl class="facts">
            {facts.filter(([, v]) => v).map(([k, v, url]) => <div><dt>{t(k)}</dt><dd>{url ? <a href={url}>{v}</a> : v}</dd></div>)}
          </dl></section>
          {calls.length > 0 && <section class="block"><h2>{t('Calls for papers')}</h2><ul>{calls.slice(0, 3).map((i) => <li><a href={`/calls#call-${i.id}`} dir="auto">{both(i.title, i.title_ur)}</a><br /><small class="muted">{t('Until')}{' '}<When at={i.call_until!} /></small></li>)}</ul></section>}
          {(authorLinks.length > 0 || c.get('pages').length > 0) && <section class="block"><h2>{t('For authors')}</h2><ul>
            {c.get('pages').filter((p) => p.slug !== 'about' && p.slug !== 'privacy').map((p) => <li><a href={`/p/${p.slug}`}>{pageTitle(p)}</a></li>)}
            {authorLinks.map((l) => <li>{l.url ? <a href={l.url}>{l.label}</a> : l.label}</li>)}
            <li><a href="/register">{t('Create an account')}</a></li>
          </ul></section>}
          <section class="block"><h2>{t('New issues by email')}</h2><div><p>{t('One email for each new issue, and nothing else.')}</p><a class="button quiet" href="/alerts">{t('Sign up')}</a></div></section>
          <Indexing accepted={indexing} planned={s.indexing_planned ?? ''} />
          {metrics.read.length > 0 && <section class="block"><h2>{t('Most read in 30 days')}</h2><ol class="ranked">
            {metrics.read.map((r) => <li><a href={`/article/${r.id}`} dir="auto">{r.title}</a><small>{number(r.views)} {t('views')} · {number(r.downloads)} {t('downloads')}</small></li>)}
          </ol></section>}
        </aside>
      </div>
      {metrics.months && <Readership months={metrics.months} />}
      {metrics.countries.length > 0 && <Countries rows={metrics.countries} />}
    </Page>,
  )
})

const News: FC<{ items: Announcement[]; heading: 'h2' | 'h3' }> = ({ items, heading: H }) => (
  <ul class="entries bare">{items.map((n) => <li><span class="mono muted"><When at={n.published_at} /></span><H><a class="title-link" {...ownUrdu(n.title_ur)} href={`/announcements/${n.id}`}>{pageTitle(n)}</a></H><p class="muted" {...ownUrdu(n.body_ur)}>{plain((lang() === 'ur' && n.body_ur) || n.body).slice(0, 200)}</p></li>)}</ul>
)

/** Views and downloads for a year, as a chart and as a table. */
export const Readership: FC<{ months: NonNullable<Awaited<ReturnType<typeof homeMetrics>>['months']> }> = ({ months }) => {
  const max = niceMaximum(Math.max(...months.flatMap((m) => [m.views, m.downloads])))
  const views = months.reduce((n, m) => n + m.views, 0)
  const downloads = months.reduce((n, m) => n + m.downloads, 0)
  return (
    <section class="panel figure">
      <h2>{t('Readership')}</h2><p>{t('Abstract views and full-text downloads over the last 12 complete months.')}</p>
      <dl class="tiles"><div><dt>{t('Abstract views')}</dt><dd>{number(views)}</dd></div><div><dt>{t('Downloads')}</dt><dd>{number(downloads)}</dd></div><div><dt>{t('Monthly average, views and downloads')}</dt><dd>{number(Math.round((views + downloads) / 12))}</dd></div></dl>
      <ul class="legend bare" aria-hidden="true"><li class="is-views">{t('Abstract views')}</li><li class="is-downloads">{t('Downloads')}</li></ul>
      <div class="plot" aria-hidden="true">
        <div class="axis">{[4, 3, 2, 1, 0].map((q) => <span>{number((max * q) / 4)}</span>)}</div>
        <div class="bars">{months.map((m) => <div class="month">
          <div class="twin"><i class="is-views" style={`height:${(100 * m.views) / max}%`}></i><i class="is-downloads" style={`height:${(100 * m.downloads) / max}%`}></i></div>
          <span class="month-label">{m.label}</span>
          <div class="tip"><strong>{m.name}</strong><span class="is-views">{number(m.views)}{' '}{t('views')}</span><span class="is-downloads">{number(m.downloads)}{' '}{t('downloads')}</span></div>
        </div>)}</div>
      </div>
      <details><summary>{t('Show as table')}</summary><table><thead><tr><th scope="col">{t('Month')}</th><th scope="col" class="num">{t('Abstract views')}</th><th scope="col" class="num">{t('Downloads')}</th></tr></thead>
        <tbody>{months.map((m) => <tr><th scope="row">{m.name}</th><td class="num">{number(m.views)}</td><td class="num">{number(m.downloads)}</td></tr>)}</tbody></table></details>
    </section>
  )
}

const Countries: FC<{ rows: { name: string; authors: number }[] }> = ({ rows }) => (
  <section class="panel figure">
    <h2>{t('Where our authors work')}</h2><p>{t('Countries given by authors of published articles.')}</p>
    <ul class="countries">{rows.slice(0, 10).map((r) => <li><span>{r.name}</span><span class="muted">{r.authors}</span><i style={`width:${(100 * r.authors) / rows[0]!.authors}%`} aria-hidden="true"></i></li>)}</ul>
    {rows.length > 10 && <p class="muted">{t('And {n} more.', { n: rows.length - 10 })}</p>}
  </section>
)

publicRoutes.get('/current', async (c) => {
  const [issue] = await publishedIssues(c.env.DB)
  return c.redirect(issue ? `/issues/${issue.id}` : '/issues')
})

publicRoutes.get('/issues', async (c) => {
  const issues = await all<Issue & { n: number }>(c.env.DB, "SELECT i.*, (SELECT COUNT(*) FROM submissions s WHERE s.issue_id = i.id AND s.status = 'published') AS n FROM issues i WHERE published_at IS NOT NULL ORDER BY volume DESC, number DESC")
  return c.html(<Page c={c} title={t('Archive')}><div class="page-head"><h1>{t('Archive')}</h1></div><div class="panel">
    {issues.length ? <ul class="entries bare">{issues.map((i) => <li class={i.cover_key ? 'with-cover' : undefined}>{i.cover_key && <Cover i={i} small />}<div><h2><a class="title-link" href={`/issues/${i.id}`}>{issueName(i)}{i.title && `: ${both(i.title, i.title_ur)}`}</a></h2><p class="muted">{t('Published')}{' '}<When at={i.published_at!} /> · {i.n === 1 ? t('1 article') : t('{n} articles', { n: i.n })}</p></div></li>)}</ul> : <p>{t('No issue has been published yet.')}</p>}
  </div></Page>)
})

/** The cover picture of an issue. The small one stands beside the issue's name, so it needs no words of its own. */
const Cover: FC<{ i: Issue; small?: boolean }> = ({ i, small }) => <img class={`cover-image${small ? ' small' : ''}`} src={coverLink(i)} alt={small ? '' : i.cover_alt || t('Cover of {issue}', { issue: issueName(i) })} loading={small ? 'lazy' : undefined} />
const Guests: FC<{ people: GuestEditor[] }> = ({ people }) => (people.length ? <p><strong>{people.length === 1 ? t('Guest editor:') : t('Guest editors:')}</strong>{' '}{people.map((g) => `${g.given_name} ${g.family_name}${g.affiliation && ` (${g.affiliation})`}`).join(', ')}</p> : null)

publicRoutes.get('/issues/:id/cover', async (c) => {
  const i = await one<Issue>(c.env.DB, "SELECT * FROM issues WHERE id = ? AND cover_key <> ''", id(c))
  // Before publication only the office sees it
  if (!i || !(i.published_at || (c.get('user') && isEditor(c.get('user')!)))) throw new UserError('This file was not found.', 404)
  return sendCover(c, i)
})

publicRoutes.get('/calls', async (c) => {
  const [calls, people] = await Promise.all([openCalls(c.env.DB), guestEditors(c.env.DB)])
  const accepting = c.get('settings').accepting === '1'
  return c.html(<Page c={c} title={t('Calls for papers')}><div class="page-head"><h1>{t('Calls for papers')}</h1></div>
    {calls.length ? <div class="stack">{calls.map((i) => <section class="panel" id={`call-${i.id}`}><h2 {...ownUrdu(i.title_ur ?? '')}>{both(i.title, i.title_ur)}</h2><p class="muted">{t('Special issue')} · {t('Until')}{' '}<When at={i.call_until!} /></p><Guests people={people.filter((g) => g.issue_id === i.id)} />
      {i.description && <div class="prose" {...ownUrdu(i.description_ur ?? '')}>{markup(both(i.description, i.description_ur))}</div>}{accepting && <p><a class="button" href={`/submit?special=${i.id}`}>{t('Submit to this special issue')}</a></p>}</section>)}</div>
      : <div class="panel"><p>{t('There is no open call at the moment. You can always submit to a regular issue.')}</p>{accepting && <p><a class="button" href="/submit">{t('Submit a manuscript')}</a></p>}</div>}</Page>)
})

/** An issue as readers see it. A preview links to the previews of its articles. */
export const IssueView: FC<{ c: C; issue: Issue; contents: Article[]; guests: GuestEditor[]; preview?: boolean }> = ({ c, issue, contents, guests, preview }) => <Page c={c} title={issueName(issue)} citing={!preview}>
  {preview && <PreviewNote back={`/editor/issues/${issue.id}`} />}
  <nav class="crumbs" aria-label={t('Breadcrumb')}><a href="/issues">{t('Archive')}</a> / {issueName(issue)}</nav>
  <div class="page-head"><div><h1 {...ownUrdu(issue.title_ur ?? '')}>{both(issue.title, issue.title_ur) || issueName(issue)}</h1><p class="muted">{issue.title && `${issueName(issue)} · `}{t('Published')}{' '}<When at={issue.published_at ?? now()} /></p></div></div>
  {(issue.cover_key || issue.description || guests.length > 0) && <div class={issue.cover_key ? 'with-cover issue-top' : 'issue-top'}>{issue.cover_key && <Cover i={issue} />}<div><Guests people={guests} />{issue.description && <div class="prose" {...ownUrdu(issue.description_ur ?? '')}>{markup(both(issue.description, issue.description_ur))}</div>}</div></div>}
  <div class="stack">{[...new Map(contents.map((a) => [a.section, a.section_ur]))].map(([x, urdu]) => <section><h2>{both(x, urdu)}</h2><ul class="cards">{contents.filter((a) => a.section === x).map((a) => <li><ArticleCard a={a} preview={preview} /></li>)}</ul></section>)}</div>
</Page>
/** Says that only the office sees this page. */
export const PreviewNote: FC<{ back?: string }> = ({ back }) => <p class="warning row">Preview. Readers cannot see this page yet.{back && <a class="button quiet small" href={back}>Back to the editorial office</a>}</p>

publicRoutes.get('/issues/:id', async (c) => {
  const issue = await one<Issue>(c.env.DB, 'SELECT * FROM issues WHERE id = ? AND published_at IS NOT NULL', id(c))
  if (!issue) throw new UserError('This issue was not found.', 404)
  return c.html(<IssueView c={c} issue={issue} contents={await articles(c.env.DB, 's.issue_id = ?', [issue.id])} guests={await guestEditors(c.env.DB, issue.id)} />)
})

publicRoutes.get('/article/:id', async (c) => {
  const a = await article(c)
  countUse(c, a.id, 'views')
  return articlePage(c, a)
})
/** An article as readers see it. `pdf` is where a preview finds the file, which readers cannot open yet. */
export async function articlePage(c: C, a: Article, preview?: { pdf: string }) {
  const s = c.get('settings')
  const url = `${origin(c)}/article/${a.id}`
  const other = a.language === 'ur' ? 'en' : 'ur'
  const [notices, ...extras] = await Promise.all([a.notice ? all<Notice>(c.env.DB, 'SELECT * FROM notices WHERE submission_id = ? ORDER BY id DESC', a.id) : [], ...active(s).map((p) => p.articleAside?.(c, a))] as const)
  // Read by Google Scholar and reference managers
  const tags: [string, string][] = [
    ['citation_title', a.title], ...a.authors.flatMap((x) => [['citation_author', `${x.family_name}, ${x.given_name}`], ['citation_author_institution', x.affiliation], ['citation_author_orcid', x.orcid && `https://orcid.org/${x.orcid}`]] as [string, string][]),
    ['citation_publication_date', day(a.published_at!).replace(/-/g, '/')], ['citation_journal_title', s.name ?? ''], ['citation_issn', s.issn_online || s.issn_print || ''], ['citation_volume', String(a.issue.volume)], ['citation_issue', String(a.issue.number)],
    ['citation_firstpage', firstPage(a.pages)], ['citation_lastpage', lastPage(a.pages)], ['citation_doi', a.doi], ['citation_publisher', s.publisher ?? ''], ['citation_abstract_html_url', url], ['citation_pdf_url', a.galley ? `${url}/pdf` : ''], ['citation_language', a.language],
    ...list(a.keywords).map((k) => ['citation_keywords', k] as [string, string]), ...list(a.refs, /\n/).map((r) => ['citation_reference', r] as [string, string]),
  ]
  return c.html(<Page c={c} title={a.title} description={plain(a.abstract)} citing={!preview} head={<>{tags.filter(([, v]) => v).map(([name, content]) => <meta name={name} content={content} />)}<link rel="canonical" href={url} /></>}>
    {preview && <PreviewNote back={`/editor/submissions/${a.id}`} />}
    <nav class="crumbs" aria-label={t('Breadcrumb')}><a href="/issues">{t('Archive')}</a> / <a href={`/issues/${a.issue.id}`}>{issueName(a.issue)}</a> / {both(a.section, a.section_ur)}</nav>
    <div class="columns">
      <article class="panel">
        <h1 lang={a.language} dir="auto">{a.title}</h1>
        {a.title_alt && <p class="title-alt" lang={other} dir="auto">{a.title_alt}</p>}
        {notices.map((n) => <section class={`record ${n.kind}`} id={`notice-${n.id}`}><h2>{t(NOTICE_KINDS[n.kind])}</h2><p class="muted"><When at={n.created_at} /></p><p class="keep prose" dir="auto">{n.body}</p></section>)}
        <ul class="bare stack prose">{a.authors.map((x) => <li><strong translate="no">{x.given_name} {x.family_name}</strong>{x.orcid && <> · <a class="mono" href={`https://orcid.org/${x.orcid}`}>ORCID {x.orcid}</a></>}<br /><span class="muted">{[x.affiliation, countryName(x.country)].filter(Boolean).join(', ')}</span>{x.ror && <> · <a class="mono" href={`https://ror.org/${x.ror}`}>ROR</a></>}</li>)}</ul>
        <div class="prose">
          <h2>{t('Abstract')}</h2><p class="keep" lang={a.language} dir="auto">{a.abstract}</p>{a.abstract_alt && <><h2 lang={other} dir="auto">{other === 'ur' ? 'خلاصہ' : 'Abstract'}</h2><p class="keep" lang={other} dir="auto">{a.abstract_alt}</p></>}
          {a.keywords && <><h2>{t('Keywords')}</h2><p dir="auto">{list(a.keywords).join('; ')}</p></>}
          <h2 id="citation">{t('How to cite')}</h2><p dir="auto" translate="no">{cite(a, s, 'apa', url)}</p>
          {DECLARATIONS.some(([k]) => a[k]) && <><h2>{t('Declarations')}</h2><Statements s={{ ...a, declarations: '' }} /></>}
          {a.refs && <><h2>{t('References')}</h2>{list(a.refs, /\n/).map((r) => <p dir="auto" translate="no">{r}</p>)}</>}
        </div>
      </article>
      <aside class="side" aria-label={t('Article details')}>
        {!!a.galley && <a class="button accent" href={preview?.pdf ?? `/article/${a.id}/pdf`}>{t('Read the full text (PDF)')}</a>}
        <a class="button quiet" href="#citation" data-cite={preview ? undefined : `/article/${a.id}`}>{t('Cite this article')}</a>
        <section class="block"><h2>{t('Article details')}</h2><dl class="facts">
          <div><dt>{t('Published')}</dt><dd><When at={a.published_at!} /></dd></div><div><dt>{t('Received')}</dt><dd><When at={a.submitted_at} /></dd></div>
          <div><dt>{t('Issue')}</dt><dd><a href={`/issues/${a.issue.id}`}>{issueName(a.issue)}</a></dd></div>
          {a.pages && <div><dt>{t('Pages')}</dt><dd dir="ltr">{a.pages}</dd></div>}
          {a.doi && <div><dt>DOI</dt><dd><a class="mono" dir="ltr" href={`https://doi.org/${a.doi}`}>{a.doi}</a></dd></div>}
          <div><dt>{t('Views')}</dt><dd>{number(a.views)}</dd></div><div><dt>{t('Downloads')}</dt><dd>{number(a.downloads)}</dd></div>
          {s.licence_name && <div><dt>{t('Licence')}</dt><dd>{s.licence_url ? <a href={s.licence_url} rel="license">{s.licence_name}</a> : s.licence_name}</dd></div>}
        </dl></section>
        {!preview && <section class="block"><h2>{t('Export')}</h2><ul><li><a href={`/article/${a.id}/ris`}>{t('RIS (EndNote, Zotero, Mendeley)')}</a></li><li><a href={`/article/${a.id}/bib`}>BibTeX</a></li><li><a href={`/article/${a.id}/jats`}>JATS XML</a></li></ul></section>}
        {extras}
      </aside>
    </div>
  </Page>)
}

publicRoutes.get('/article/:id/pdf', async (c) => {
  const a = await article(c)
  const file = await one<FileRow>(c.env.DB, "SELECT * FROM files WHERE submission_id = ? AND kind = 'galley' ORDER BY id DESC LIMIT 1", a.id)
  if (!file) throw new UserError('The full text of this article is not available.', 404)
  const response = await sendFile(c, file, { inline: `${(c.get('settings').acronym || 'article').toLowerCase().replace(/[^a-z0-9]/g, '')}-${a.id}.pdf` })
  if (response.status !== 304) countUse(c, a.id, 'downloads')
  return response
})
publicRoutes.get('/article/:id/cite', async (c) => {
  const style = c.req.query('style') ?? 'apa'
  if (!Object.hasOwn(STYLES, style)) throw new UserError('This citation style is not available.')
  const a = await article(c)
  return c.text(cite(a, c.get('settings'), style as Style, `${origin(c)}/article/${a.id}`))
})
publicRoutes.get('/article/:id/ris', async (c) => {
  const a = await article(c)
  return c.body(ris(a, c.get('settings'), `${origin(c)}/article/${a.id}`), 200, { 'content-type': 'application/x-research-info-systems; charset=utf-8', 'content-disposition': `attachment; filename="article-${a.id}.ris"` })
})
publicRoutes.get('/article/:id/jats', async (c) => {
  const a = await article(c)
  const notices = a.notice ? await all<Notice>(c.env.DB, 'SELECT * FROM notices WHERE submission_id = ? ORDER BY id DESC', a.id) : []
  return c.body(jats(a, c.get('settings'), notices, origin(c)), 200, { 'content-type': 'application/xml; charset=utf-8', 'content-disposition': `attachment; filename="article-${a.id}.xml"` })
})
publicRoutes.get('/article/:id/bib', async (c) => {
  const a = await article(c)
  return c.body(bibtex(a, c.get('settings'), `${origin(c)}/article/${a.id}`), 200, { 'content-type': 'application/x-bibtex; charset=utf-8', 'content-disposition': `attachment; filename="article-${a.id}.bib"` })
})

const PER_PAGE = 20
publicRoutes.get('/search', async (c) => {
  const q = (c.req.query('q') ?? '').trim().slice(0, 200)
  const section = /^\d{1,9}$/.test(c.req.query('section') ?? '') ? Number(c.req.query('section')) : 0
  const year = /^\d{4}$/.test(c.req.query('year') ?? '') ? Number(c.req.query('year')) : 0
  const page = Math.max(1, Math.min(1000, parseInt(c.req.query('page') ?? '1', 10) || 1))
  const [sections, years] = await Promise.all([
    all<{ id: number; title: string; title_ur: string }>(c.env.DB, 'SELECT id, title, title_ur FROM sections ORDER BY position'),
    all<{ year: number }>(c.env.DB, 'SELECT DISTINCT year FROM issues WHERE published_at IS NOT NULL ORDER BY year DESC'),
  ])
  const match = matchQuery(q)
  const where = ['1']
  const params: (string | number)[] = []
  if (match) { where.push('s.id IN (SELECT rowid FROM article_search WHERE article_search MATCH ?)'); params.push(match) }
  if (section) { where.push('s.section_id = ?'); params.push(section) }
  if (year) { where.push('i.year = ?'); params.push(year) }
  // Text that holds no letters or digits cannot match anything
  const asked = !!(q || section || year)
  const results = asked && !(q && !match) ? await articles(c.env.DB, where.join(' AND '), [...params, PER_PAGE + 1, (page - 1) * PER_PAGE], 'ORDER BY s.published_at DESC, s.id DESC LIMIT ? OFFSET ?') : []
  const link = (p: number) => `/search?${new URLSearchParams({ q, section: section ? String(section) : '', year: year ? String(year) : '', page: String(p) })}`
  return c.html(<Page c={c} title={q ? `${t('Search')}: ${q}` : t('Search')} citing>
    <div class="page-head"><h1>{t('Search')}</h1></div>
    <form class="panel fields" role="search">
      <Field label={t('Title, author, keyword, abstract or DOI')} name="q" type="search" value={q} optional />
      <div class="pair">
        <Field label={t('Section')} name="section" optional value={section || ''} options={[['', t('All sections')], ...sections.map((x) => [x.id, both(x.title, x.title_ur)] as const)]} />
        <Field label={t('Year')} name="year" optional value={year || ''} options={[['', t('All years')], ...years.map((y) => [y.year, String(y.year)] as const)]} />
      </div>
      <div><button class="button">{t('Search')}</button></div>
    </form>
    {asked && <section class="space">
      <h2 class="results">{results.length ? t('Results') : t('No articles match your search')}</h2>
      <ul class="cards">{results.slice(0, PER_PAGE).map((a) => <li><ArticleCard a={a} showIssue /></li>)}</ul>
      <nav class="row" aria-label={t('Result pages')}>{page > 1 && <a class="button quiet" href={link(page - 1)}>{t('Newer')}</a>}{results.length > PER_PAGE && <a class="button quiet" href={link(page + 1)}>{t('Older')}</a>}</nav>
    </section>}
  </Page>)
})

/** Shown by the browser when there is no connection. It is kept once for all readers, so it speaks both languages. */
publicRoutes.get('/offline', (c) => c.html(<Page c={c} title="No connection"><section class="panel prose offline"><h1 lang="en" dir="ltr">You are offline</h1><p lang="en" dir="ltr">This page needs a connection. The pages and articles you opened before still open:</p>
  <h2 lang="ur" dir="rtl">آپ آف لائن ہیں</h2><p lang="ur" dir="rtl">اس صفحے کے لیے انٹرنیٹ درکار ہے۔ جو صفحات اور مضامین آپ پہلے کھول چکے ہیں وہ اب بھی کھل سکتے ہیں:</p>
  <ul data-kept></ul><p><button type="button" class="button" translate="no" data-again>Try again <span lang="ur">· دوبارہ کوشش کریں</span></button></p></section></Page>))

publicRoutes.get('/announcements', async (c) => {
  const items = await all<Announcement>(c.env.DB, 'SELECT * FROM announcements ORDER BY published_at DESC, id DESC LIMIT 100')
  return c.html(<Page c={c} title={t('Announcements')}><div class="page-head"><h1>{t('Announcements')}</h1></div><div class="panel">{items.length ? <News items={items} heading="h2" /> : <p>{t('There are no announcements yet.')}</p>}</div></Page>)
})
publicRoutes.get('/announcements/:id', async (c) => {
  const n = await one<Announcement>(c.env.DB, 'SELECT * FROM announcements WHERE id = ?', id(c))
  if (!n) throw new UserError('This announcement was not found.', 404)
  const body = (lang() === 'ur' && n.body_ur) || n.body
  return c.html(<Page c={c} title={pageTitle(n)} description={plain(body)}><nav class="crumbs" aria-label={t('Breadcrumb')}><a href="/announcements">{t('Announcements')}</a></nav><article class="panel"><h1 {...ownUrdu(n.title_ur)}>{pageTitle(n)}</h1><p class="muted"><When at={n.published_at} /></p><div class="prose" {...ownUrdu(n.body_ur)}>{markup(body)}</div></article></Page>)
})
publicRoutes.get('/board', async (c) => {
  const people = await all<Member>(c.env.DB, 'SELECT * FROM board ORDER BY position, id')
  return c.html(<Page c={c} title={t('Editorial board')}><div class="page-head"><h1>{t('Editorial board')}</h1></div><div class="panel">
    {people.length ? <div class="stack">{[...new Map(people.map((p) => [p.role, people.find((x) => x.role === p.role && x.role_ur)?.role_ur]))].map(([role, urdu]) => <section><h2>{both(role, urdu)}</h2><ul class="entries bare">{people.filter((p) => p.role === role).map((p) => <li><strong {...ownUrdu(p.name_ur)}>{both(p.name, p.name_ur)}</strong><p class="muted" {...ownUrdu(p.affiliation_ur)}>{both(p.affiliation, p.affiliation_ur)}</p></li>)}</ul></section>)}</div> : <p>{t('The editorial board will be announced here.')}</p>}
  </div></Page>)
})
publicRoutes.get('/p/:slug', async (c) => {
  const user = c.get('user')
  const p = await one<PageLink & { body: string; body_ur: string; published: number }>(c.env.DB, 'SELECT * FROM pages WHERE slug = ?', c.req.param('slug'))
  if (!p || (!p.published && !user?.is_editor && !user?.is_admin)) throw new UserError('This page was not found.', 404)
  const urdu = lang() === 'ur'
  const body = fill(c.get('settings'), (urdu && p.body_ur) || p.body)
  const title = pageTitle(p)
  return c.html(<Page c={c} title={title} description={plain(body)}><article class="panel"><h1>{title}</h1>{urdu && !p.body_ur && <p class="muted" data-english-only>{t('This page is available in English only.')}</p>}{!p.published && <p class="warning">{t('This page is a draft. Only editors can see it.')}</p>}<div class="prose" {...(urdu && p.body_ur ? URDU : { lang: urdu ? 'en' : undefined, dir: 'auto' })}>{markup(body)}</div></article></Page>)
})
