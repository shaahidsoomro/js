import { raw } from 'hono/html'
import type { Child, FC, PropsWithChildren } from 'hono/jsx'
import type { Article, Author, C, Status } from '../types'
import { STYLES } from '../lib/cite'
import { COUNTRIES } from '../lib/form'
import { date, number, safeUrl } from '../lib/text'

export const origin = (c: C) => c.get('settings').site_url?.replace(/\/+$/, '') || new URL(c.req.url).origin

const NOTICES: Record<string, string> = {
  saved: 'Your changes are saved.', sent: 'Your submission has been received.', revised: 'Your revised manuscript has been sent to the editor.', withdrawn: 'The submission has been withdrawn.',
  accepted: 'Thank you for agreeing to review. The manuscript is available below.', declined: 'Thank you for letting us know.', reviewed: 'Thank you. Your review has been sent to the editor.',
  invited: 'The invitation is on its way.', decided: 'The decision is recorded and the author will be notified.', cancelled: 'The review has been cancelled.', scheduled: 'The article is scheduled.',
  published: 'The issue is published.', live: 'The article is published.', verified: 'Your email address is confirmed. You can now sign in.', password: 'Your password is changed. Please sign in.', welcome: 'You are the first administrator. Please complete the journal settings.',
}

const Switches = () => (
  <>
    <div class="switch" role="group" aria-label="Colour mode">
      {['light', 'ivory', 'dark'].map((m) => <button type="button" data-set-mode={m} aria-pressed={m === 'light' ? 'true' : 'false'}>{m[0]!.toUpperCase() + m.slice(1)}</button>)}
    </div>
    <div class="switch" role="group" aria-label="Text size">
      {[['small', 'A−'], ['normal', 'A'], ['large', 'A+']].map(([size, label]) => <button type="button" data-set-text={size} aria-pressed={size === 'normal' ? 'true' : 'false'} aria-label={`${size} text`}>{label}</button>)}
    </div>
  </>
)

export const Page: FC<PropsWithChildren<{ c: C; title?: string; description?: string; head?: Child; citing?: boolean }>> = ({ c, title, description, head, citing, children }) => {
  const s = c.get('settings')
  const user = c.get('user')
  const path = c.req.path
  const notice = NOTICES[c.req.query('ok') ?? '']
  const nav: [string, string][] = [['/current', 'Current'], ['/issues', 'Archive'], ['/announcements', 'Announcements'], ['/board', 'Editorial board'], ['/p/about', 'About']]
  return (
    <>{raw('<!DOCTYPE html>')}<html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{title ? `${title} | ${s.name}` : s.name}</title>
        {description && <meta name="description" content={description.slice(0, 300)} />}
        {s.launched !== '1' && <meta name="robots" content="noindex" />}
        <link rel="icon" href="/icon.svg" type="image/svg+xml" />
        <link rel="alternate" type="application/rss+xml" title={`${s.name}: new articles`} href="/rss.xml" />
        <link rel="stylesheet" href="/site.css" />
        <script src="/prefs.js"></script>
        <script src="/site.js" type="module"></script>
        {head}
      </head>
      <body>
        <a class="skip" href="#main">Skip to content</a>
        <header>
          <div class="bar"><div class="wrap">
            <div class="row mono">
              {s.issn_online && <span>e-ISSN: {s.issn_online}</span>}
              {s.issn_print && <span>p-ISSN: {s.issn_print}</span>}
            </div>
            <div class="row">
              <Switches />
              {user ? (
                <>
                  <a href="/dashboard">Dashboard</a>
                  {!!(user.is_editor || user.is_admin) && <a href="/editor">Editorial office</a>}
                  <a href="/profile">Profile</a>
                  <form method="post" action="/logout" data-plain><button class="link">Sign out</button></form>
                </>
              ) : <><a href="/register">Register</a><a href="/login">Sign in</a></>}
            </div>
          </div></div>
          <div class="masthead"><div class="wrap">
            <a class="brand" href="/">
              <span class="monogram" aria-hidden="true">{(s.acronym || s.name || 'J')[0]}</span>
              <span class="brand-text"><strong>{s.acronym}</strong><span>{s.name}</span></span>
            </a>
            <button type="button" class="nav-toggle button" aria-expanded="false" aria-controls="nav">Menu</button>
            <nav class="nav" id="nav" aria-label="Main">
              {nav.map(([href, label]) => <a href={href} aria-current={path === href ? 'page' : undefined}>{label}</a>)}
              <a class="search" href="/search">Search</a>
            </nav>
          </div></div>
          {s.launched !== '1' && <div class="preview-note" role="note">This site is being prepared and is hidden from search engines.</div>}
        </header>
        <main id="main">
          {notice && <p class="notice" role="status">{notice}</p>}
          {children}
        </main>
        {citing && <CiteDialog />}
        <footer class="footer"><div class="wrap">
          <div class="footer-grid">
            <div>
              <h2>{s.name}</h2>
              <p>Published by <a href={safeUrl(s.publisher_url ?? '') ?? '/'}>{s.publisher}</a></p>
              {s.licence_name && <p>{s.licence_url ? <a href={s.licence_url} rel="license">{s.licence_name}</a> : s.licence_name}</p>}
            </div>
            <nav aria-label="Read"><h2>Read</h2><ul class="bare">
              <li><a href="/current">Current issue</a></li><li><a href="/issues">Archive</a></li><li><a href="/search">Search</a></li><li><a href="/rss.xml">RSS feed</a></li>
            </ul></nav>
            <nav aria-label="Publish"><h2>Publish</h2><ul class="bare">
              <li><a href="/submit">Submit a manuscript</a></li>
              {c.get('pages').map((p) => <li><a href={`/p/${p.slug}`}>{p.title}</a></li>)}
            </ul></nav>
            <div><h2>Editorial office</h2>
              {s.address && <p class="keep">{s.address}</p>}
              {s.phone && <p><a href={`tel:${s.phone.replace(/[^+\d]/g, '')}`}>{s.phone}</a></p>}
              {s.contact_email ? <p><a href={`mailto:${s.contact_email}`}>{s.contact_email}</a></p> : <p><a href="/board">Editorial board</a></p>}
            </div>
          </div>
          <div class="footer-base">© {new Date().getUTCFullYear()} {s.publisher}</div>
        </div></footer>
      </body>
    </html></>
  )
}

const CiteDialog = () => (
  <dialog id="cite" aria-labelledby="cite-title">
    <h2 id="cite-title">Cite this article</h2>
    <div class="field"><label for="cite-style">Style</label><select id="cite-style">{Object.entries(STYLES).map(([value, label]) => <option value={value}>{label}</option>)}</select></div>
    <p id="cite-output" aria-live="polite"></p>
    <div class="row">
      <button type="button" class="button" data-copy-from="cite-output">Copy</button>
      <a class="button quiet" data-format="ris" href="#">RIS</a><a class="button quiet" data-format="bib" href="#">BibTeX</a>
      <form method="dialog"><button class="button quiet">Close</button></form>
    </div>
  </dialog>
)

export const names = (authors: Author[]) => authors.map((a) => `${a.given_name} ${a.family_name}`).join(', ')

export const ArticleCard: FC<{ a: Article; heading?: 'h2' | 'h3'; showIssue?: boolean }> = ({ a, heading: H = 'h3', showIssue }) => (
  <article class="card">
    <div class="card-top">
      <span class="tag">{a.section}</span>
      <span class="mono">{showIssue && `Vol. ${a.issue.volume} No. ${a.issue.number} · `}{a.pages && `pp. ${a.pages} · `}<time datetime={a.published_at!.slice(0, 10)}>{a.published_at!.slice(0, 10)}</time></span>
    </div>
    <H><a class="title-link" href={`/article/${a.id}`}>{a.title}</a></H>
    <p class="authors">{names(a.authors)}</p>
    <div class="meta">
      {a.doi && <><a class="doi mono" href={`https://doi.org/${a.doi}`}>{a.doi}</a><button type="button" class="button quiet small" data-copy={`https://doi.org/${a.doi}`}>Copy DOI</button></>}
      <span><strong>{number(a.views)}</strong> views</span><span><strong>{number(a.downloads)}</strong> downloads</span>
    </div>
    <div class="card-actions">
      <details><summary class="button quiet">Abstract<span class="sr">: {a.title}</span></summary><p class="keep">{a.abstract}</p></details>
      <a class="button quiet" href={`/article/${a.id}#citation`} data-cite={`/article/${a.id}`}>Cite<span class="sr">: {a.title}</span></a>
      {!!a.galley && <a class="button pdf" href={`/article/${a.id}/pdf`}>PDF<span class="sr">: {a.title}</span></a>}
    </div>
  </article>
)

type FieldProps = { label: string; name: string; value?: string | number | null; hint?: Child; type?: string; optional?: boolean; max?: number; rows?: number; options?: readonly (readonly [string | number, string])[]; autocomplete?: string; accept?: string; id?: string; min?: number | string }
export const Field: FC<FieldProps> = ({ label, name, value, hint, type = 'text', optional, max, rows, options, autocomplete, accept, id = `f-${name}`, min }) => {
  const common = { id, name, required: !optional, 'aria-describedby': hint ? `${id}-hint` : undefined }
  return (
    <div class="field">
      <label for={id}>{label}{optional && <span class="muted"> (optional)</span>}</label>
      {options ? <select {...common}>{options.map(([v, l]) => <option value={v} selected={String(v) === String(value ?? '')}>{l}</option>)}</select>
        : rows ? <textarea {...common} rows={rows} maxlength={max}>{value ?? ''}</textarea>
        : <input {...common} type={type} value={value ?? undefined} maxlength={max} autocomplete={autocomplete} accept={accept} min={min} />}
      {hint && <small id={`${id}-hint`}>{hint}</small>}
    </div>
  )
}
export const Check: FC<{ name: string; label: Child; checked?: boolean; required?: boolean; value?: string }> = ({ name, label, checked, required, value = '1' }) => (
  <label class="check"><input type="checkbox" name={name} value={value} checked={checked} required={required} /><span>{label}</span></label>
)
export const countries = [['', 'Not stated'], ...COUNTRIES] as const

export const STATUS: Record<Status, [string, string]> = {
  submitted: ['Submitted', 'act'], in_review: ['In review', ''], revisions: ['Revisions requested', 'act'], accepted: ['Accepted', 'good'],
  scheduled: ['Scheduled', 'good'], published: ['Published', 'good'], declined: ['Declined', 'bad'], withdrawn: ['Withdrawn', 'bad'],
}
export const StatusTag: FC<{ status: Status }> = ({ status }) => <span class={`status ${STATUS[status][1]}`}>{STATUS[status][0]}</span>
export const When: FC<{ at: string }> = ({ at }) => <time datetime={at}>{date(at)}</time>
