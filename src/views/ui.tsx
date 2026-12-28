import { raw } from 'hono/html'
import type { Child, FC, PropsWithChildren } from 'hono/jsx'
import type { Article, C, NoticeKind, PageLink, Settings, Stage, Status } from '../types'
import { STYLES } from '../lib/cite'
import { issueName } from '../lib/db'
import { both, type Lang, lang, LANGS, t } from '../lib/i18n'
import { day, date, names, number, safeUrl } from '../lib/text'
import { type Item, LANGUAGES } from '../lib/front'
import { helpFor } from '../lib/help'
import { logoOf } from '../lib/logos'
import { ROLES } from '../lib/practice'
import { UNDO_ID } from '../lib/undo'
import { active } from '../plugins'

export { origin } from '../lib/access'
export { names }

const NOTICES: Record<string, string> = {
  orcid: 'Your review is now in your ORCID record.',
  doisgiven: 'The articles have their DOIs. They are sent to Crossref within the next hour or so.', doisagain: 'They are sent to Crossref again within a few minutes.', doischecked: 'The DOIs were looked up. The result is below.', issnchecked: 'The ISSN Portal has answered. The result is below.',
  mailagain: 'The email goes out again within a few minutes. If it fails once more, see Waiting email below.', similarity: 'The similarity score is saved.',
  mailbox: 'The mailbox is connected. Waiting email is sent within a few minutes.', testmail: 'The test email is on its way. If it does not arrive within a few minutes, see Email below.',
  twostep: 'Two-step sign-in is on. One thing is left: create your recovery codes.', twostepoff: 'Two-step sign-in is off.',
  backup: 'The backup is on. Files are copied a few at a time.', backingup: 'The backup has started. Reload this page in a moment to see the result.',
  example: 'An example is on its way to your address.',
  trashed: 'It is in the trash, and can be restored for 30 days.', restored: 'It is back as it was.', purged: 'It is deleted for good.', undone: 'The change was undone.', moved: 'The submission has moved.', draft: 'Your draft is saved. You can go on whenever you like.',
  document: 'The document is stored.', certified: 'The certificate is issued. The reviewer gets an email with a link to it.', saved: 'Your changes are saved.', sent: 'Your submission has been received.', revised: 'Your revised manuscript has been sent to the editor.', withdrawn: 'The submission has been withdrawn.',
  accepted: 'Thank you for agreeing to review. The manuscript is available below.', declined: 'Thank you for letting us know.', reviewed: 'Thank you. Your review has been sent to the editor.',
  closed: 'The submission is closed. The email to the author leaves in ten minutes, and until then you can undo it.', reopened: 'The submission is open again. The email to the author leaves in ten minutes, and until then you can undo it.', reviewmoved: 'The new date is saved. The reviewer gets an email about it.',
  invited: 'The invitation leaves in ten minutes. Until then you can undo it.', reminded: 'The reminder is on its way.', lookedup: 'The title and references were looked up.', decided: 'The decision is recorded. The email to the author leaves in ten minutes, and until then you can undo it.', cancelled: 'The review has been cancelled. The email leaves in ten minutes.', scheduled: 'The article is scheduled.',
  published: 'The issue is published.', planned: 'The date is set. The issue goes online by itself.', unplanned: 'The date is taken back. The issue stays hidden until you publish it.',
  asked: 'The invitation is on its way.', cancelledreview: 'The review has been cancelled.', advised: 'Thank you. The journal’s editors have your recommendation.',
  alertsent: 'Please look in your mailbox. If this address is not on the list yet, we have sent it a link to confirm.', alerton: 'Your address is confirmed. You will get an email when a new issue is published.', alertoff: 'Your address is deleted. You will get no more emails about new issues.', live: 'The article is published.', stagesent: 'Thank you. The file or answer has been sent.', paymentsent: 'Thank you. The editorial office will check this and reply by email.', queued: 'The DOI is waiting to be registered.', verified: 'Your email address is confirmed. You can now sign in.', password: 'Your password is changed. Please sign in.', welcome: 'You are the first administrator. Please complete the journal settings.',
}

/** The figures and the river from the Association's logo. */
/** The logo in the header: an uploaded one, or the Association's mark. The journal's name stands beside it. */
export const HeaderLogo: FC<{ s: Settings }> = ({ s }) => { const logo = logoOf(s, 'header'); return logo ? <img class="own-logo" src={logo.link} alt="" width={logo.width} height={logo.height} /> : <Mark /> }
export const Mark = () => <svg class="mark" aria-hidden="true"><use href="/brand.svg#mark" /></svg>

const Switches = () => (
  <>
    <div class="switch" role="group" aria-label={t('Colour mode')}>
      {['light', 'ivory', 'dark'].map((m) => <button type="button" data-set-mode={m} aria-pressed={m === 'light' ? 'true' : 'false'}>{t(m[0]!.toUpperCase() + m.slice(1))}</button>)}
    </div>
    <div class="switch" role="group" dir="ltr" aria-label={t('Text size')}>
      {[['small', 'A−'], ['normal', 'A'], ['large', 'A+']].map(([size, label]) => <button type="button" data-set-text={size} aria-pressed={size === 'normal' ? 'true' : 'false'} aria-label={t({ small: 'Small text', normal: 'Normal text', large: 'Large text' }[size!]!)}>{label}</button>)}
    </div>
  </>
)

/** The same page in the other language. */
const LanguageLink: FC<{ c: C }> = ({ c }) => {
  const other: Lang = lang() === 'ur' ? 'en' : 'ur'
  const query = new URLSearchParams(c.req.method === 'GET' ? new URL(c.req.url).search : '')
  query.delete('ok')
  query.set('lang', other)
  return <a class="language" translate="no" href={`${c.req.method === 'GET' ? c.req.path : '/'}?${query}`} hreflang={other} lang={other}>{LANGS[other]}</a>
}
/** News that moves along above the header. The browser script starts the movement and offers the pause button; without it the bar can be scrolled. */
const Ticker: FC<{ items: Item[] }> = ({ items }) => <section class="ticker" aria-label={t('News')}><strong class="ticker-name" aria-hidden="true">{t('News')}</strong>
  <div class="ticker-view" tabindex={0}><div class="ticker-track"><ul>{items.map((x) => <li dir="auto">{x.link ? <a href={x.link}>{x.text}</a> : x.text}</li>)}</ul></div></div>
  <button type="button" hidden data-ticker aria-label={t('Pause the moving news')} aria-pressed="false"><svg viewBox="0 0 16 16" aria-hidden="true"><path class="pause" d="M4 3h3v10H4zM9 3h3v10H9z" /><path class="play" d="M4 2.5v11l9-5.5z" /></svg></button></section>
const Languages: FC<{ c: C }> = ({ c }) => <dialog id="languages" aria-labelledby="languages-title"><h2 id="languages-title">{t('Read in your language')}</h2>
  <p>{t('The journal’s own languages. On the Urdu pages, texts that are only in English are translated by machine:')}</p><ul class="language-list">{(Object.entries(LANGS) as [Lang, string][]).map(([code, name]) => <li><a class="button quiet" href={`${c.req.path}?lang=${code}`} lang={code} data-own aria-current={lang() === code ? 'true' : undefined}>{name}</a></li>)}</ul>
  <h3>{t('Machine translation')}</h3><ul class="language-list">{Object.entries(LANGUAGES).map(([code, name]) => <li><button type="button" class="button quiet" lang={code} data-language={code}>{name}</button></li>)}</ul>
  <p class="muted">{t('Your browser makes the translation, and the text you read is not sent anywhere. The first time, it downloads a language file of 15 to 40 MB. PDF files are not translated.')}</p><form method="dialog"><button class="button quiet">{t('Close')}</button></form></dialog>
/** Phrases the browser script shows. */
const PHRASES = ['Show the original texts', 'Translating the texts that are only in English. The first time takes longer, because a language file is downloaded.', 'Some texts on this page are translated by machine and can contain mistakes. If they differ, the English page is correct.', 'The remaining English texts could not be translated. Please reload the page and try again, or use a newer browser.', 'You are offline. Pages and articles you opened before can still be read.', 'You are online again.', 'Reading the file…', 'Nothing was changed, because these fields are filled in already.', 'The details could not be read from this file. Please fill them in yourself.', 'Filled in from your file. Please check:', 'Chosen:', 'Choose the right one:', 'Nothing was found. Try the full English name, or leave the ROR ID empty.', 'Draft saved at {time}.', 'The draft could not be saved. Please keep a copy of your text.', 'Delete this draft and start again?', 'The file is larger than 1 MB.', 'Copied', 'Copy failed', 'Please wait…', 'Author', 'Showing {shown} of {total}', 'The citation could not be loaded. Please try again.', 'The connection failed. Nothing you typed was lost; please try again.']

export const Page: FC<PropsWithChildren<{ c: C; title?: string; description?: string; head?: Child; citing?: boolean }>> = ({ c, title, description, head, citing, children }) => {
  const s = c.get('settings')
  const user = c.get('user')
  const path = c.req.path
  const front = c.get('front')
  const plugins = active(s)
  const footerPages = (fits: (slug: string) => boolean) => c.get('pages').filter((p) => fits(p.slug)).map((p) => <li><a href={`/p/${p.slug}`}>{pageTitle(p)}</a></li>)
  const notice = NOTICES[c.req.query('ok') ?? '']
  const practice = c.get('practice')
  const undo = c.req.query('undo') ?? ''
  const help = user ? helpFor(path) : undefined
  const nav: [string, string][] = [['/current', 'Current'], ['/issues', 'Archive'], ['/announcements', 'Announcements'], ['/board', 'Editorial board'], ['/p/about', 'About']]
  return (
    <>{raw('<!DOCTYPE html>')}<html lang={lang()} dir={lang() === 'ur' ? 'rtl' : 'ltr'}>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{title ? `${title} | ${s.name}` : s.name}</title>
        {description && <meta name="description" content={description.slice(0, 300)} />}
        {s.launched !== '1' && <meta name="robots" content="noindex" />}
        <link rel="icon" href="/icon.svg" type="image/svg+xml" />
        <link rel="alternate" type="application/rss+xml" title={`${s.name}: new articles`} href="/rss.xml" />
        <link rel="manifest" href="/manifest.webmanifest" /><link rel="apple-touch-icon" href="/app/apple-180.png" />
        <meta name="theme-color" content="#000000" /><meta name="apple-mobile-web-app-title" content={s.acronym || s.name} />
        <link rel="stylesheet" href="/site.css" />
        <script src="/prefs.js"></script>
        <script src="/site.js" type="module"></script>
        {head}
        {plugins.map((p) => p.head?.(s))}
      </head>
      <body data-phrases={lang() === 'en' ? undefined : JSON.stringify(Object.fromEntries(PHRASES.map((p) => [p, t(p)])))}>
        <a class="skip" href="#main">{t('Skip to content')}</a>
        {front && front.ticker.length > 0 && <Ticker items={front.ticker} />}
        <header>
          <div class="bar"><div class="wrap">
            <div class="row mono">
              {s.issn_online && <span>e-ISSN: {s.issn_online}</span>}
              {s.issn_print && <span>p-ISSN: {s.issn_print}</span>}
            </div>
            <div class="row">
              {!/^\/(editor|guest|publisher\/office)\//.test(`${path}/`) && <LanguageLink c={c} />}
              {front && <button type="button" class="link" hidden data-languages aria-haspopup="dialog">{t('More languages')}</button>}
              <Switches />
              {user ? (
                <>
                  <a href="/dashboard">{t('Dashboard')}</a>
                  {!!(user.is_editor || user.is_admin) && <a href="/editor">{t('Editorial office')}</a>}
                  {!!user.is_publisher && !user.is_admin && <a href="/publisher/office">{t('Publisher office')}</a>}
                  <a href="/profile">{t('Profile')}</a>
                  {!practice && <form method="post" action="/logout" data-plain><button class="link">{t('Sign out')}</button></form>}
                </>
              ) : <><a href="/register">{t('Register')}</a><a href="/login">{t('Sign in')}</a></>}
            </div>
          </div></div>
          <div class="masthead"><div class="wrap">
            <a class="brand" href="/">
              <HeaderLogo s={s} />
              <span class="brand-text" lang="en" translate="no"><strong>{s.acronym}</strong><span>{s.name}</span></span>
            </a>
            <button type="button" class="nav-toggle button" aria-expanded="false" aria-controls="nav">{t('Menu')}</button>
            <nav class="nav" id="nav" aria-label={t('Main')}>
              {nav.map(([href, label]) => <a href={href} aria-current={path === href ? 'page' : undefined}>{t(label)}</a>)}
              <a class="search" href="/search">{t('Search')}</a>
            </nav>
          </div></div>
          {practice && <div class="practice-note"><div class="wrap row"><strong>{t('Practice journal: nothing here is real.')}</strong>
            <form method="post" action="/practice/as" class="row" data-plain><span>{t('You are the')}</span>{Object.entries(ROLES).map(([role, label]) => <button class="button small" name="role" value={role} aria-pressed={practice.role === role ? 'true' : 'false'}>{t(label)}</button>)}</form>
            <a href="/practice/mail">{t('Emails it would send')}</a><form method="post" action="/practice/leave" data-plain><button class="button small">{t('Leave')}</button></form></div></div>}
          {s.launched !== '1' && !practice && <div class="preview-note" role="note">{t('This site is being prepared and is hidden from search engines.')}</div>}
        </header>
        <main id="main">
          {notice && <div class="notice row"><p role="status">{t(notice)}</p>{UNDO_ID.test(undo) && /^\/(editor|publisher\/office)/.test(path) && <form method="post" action={`/editor/undo/${undo}`}><button class="button quiet small">Undo</button></form>}</div>}
          {help && <details class="help"><summary>{t('Help with this page')}</summary><ul>{help.map((x) => <li>{t(x)}</li>)}</ul>{path.startsWith('/editor') && !practice && <p>To try something without risk, open the <a href="/editor/practice">practice journal</a>.</p>}</details>}
          {children}
        </main>
        {citing && <CiteDialog />}
        {front && <Languages c={c} />}
        <footer class="footer"><div class="wrap">
          <div class="footer-grid">
            <div class="footer-about">
              <svg class="logo" role="img" aria-label="Pakistan Anthropological Association"><use href="/brand.svg#logo" /></svg>
              <h2 lang="en" translate="no">{s.name}</h2>
              {(s.issn_online || s.issn_print) && <p dir="ltr">{[s.issn_online && `ISSN ${s.issn_online} (online)`, s.issn_print && `ISSN ${s.issn_print} (print)`].filter(Boolean).join(' · ')}</p>}
              <p>{t('Published by')}{' '}<a translate="no" href={safeUrl(s.publisher_url ?? '') ?? '/'}>{s.publisher}{s.publisher_short && ` (${s.publisher_short})`}</a></p>
              {s.publisher_registration && <p class="small" dir="auto">{t(s.publisher_registration)}</p>}
              {plugins.map((p) => p.footer?.(s))}
            </div>
            <nav aria-label={t('Read')}><h2>{t('Read')}</h2><ul class="bare">
              <li><a href="/current">{t('Current issue')}</a></li><li><a href="/issues">{t('Archive')}</a></li><li><a href="/announcements">{t('Announcements')}</a></li><li><a href="/search">{t('Search')}</a></li><li><a href="/alerts">{t('New issues by email')}</a></li><li><a href="/rss.xml">{t('RSS feed')}</a></li>
            </ul></nav>
            <nav aria-label={t('Publish')}><h2>{t('Publish')}</h2><ul class="bare">
              <li><a href="/submit">{t('Submit a manuscript')}</a></li><li><a href="/calls">{t('Calls for papers')}</a></li>{footerPages((slug) => slug === 'guidelines')}
            </ul></nav>
            <nav aria-label={t('About')}><h2>{t('About')}</h2><ul class="bare">
              {footerPages((slug) => slug !== 'guidelines')}<li><a href="/board">{t('Editorial board')}</a></li>{s.publisher_page === '1' && <li><a href="/publisher">{t('About the publisher')}</a></li>}{s.integrity_year && <li><a href={`/integrity/${s.integrity_year}`}>{t('Integrity report')}</a></li>}
            </ul></nav>
            <div class="footer-contact"><h2>{t('Contact')}</h2><address><dl>
              {s.contact_email && <div><dt>{t('Journal desk')}</dt><dd><a href={`mailto:${s.contact_email}`}>{s.contact_email}</a></dd></div>}
              {s.publisher_email && <div><dt>{t('General inquiries')}</dt><dd><a href={`mailto:${s.publisher_email}`}>{s.publisher_email}</a></dd></div>}
              {s.phone && <div><dt>{t('Landline')}</dt><dd><a dir="ltr" href={`tel:${s.phone.replace(/[^+\d]/g, '')}`}>{s.phone}</a></dd></div>}
              {s.address && <div><dt>{t('Office address')}</dt><dd class="keep" dir="auto" translate="no">{s.address.split('\n').filter((l) => l.trim() !== s.publisher).join('\n').split(/(\S+-\d\S*)/).map((x, i) => (i % 2 ? <span class="whole">{x}</span> : x))}</dd></div>}
            </dl></address></div>
          </div>
          {front?.visits && <dl class="visits"><div><dt>{t('Visits')}</dt><dd>{number(front.visits.total)}</dd></div><div><dt>{t('Today')}</dt><dd>{number(front.visits.today)}</dd></div><div><dt>{t('Counted since')}</dt><dd><When at={front.visits.since} /></dd></div></dl>}
          <div class="app-offer" hidden data-app><p>{t('Keep the journal on your home screen. Articles you have opened can be read without a connection.')}</p><button type="button" class="button">{t('Install the app')}</button>
            <p hidden data-app-ios>{t('On an iPhone or iPad, open this page in Safari, press Share, and choose “Add to Home Screen”.')}</p></div>
          <div class="footer-base"><span dir="ltr" translate="no">© {new Date().getUTCFullYear()} {s.publisher}{s.licence_name && <>{' · '}{s.licence_url ? <a href={s.licence_url} rel="license">{s.licence_name}</a> : s.licence_name}</>}</span><span>{t('Designed, Developed, and Maintained by')} <a href="https://www.mentisera.pk" rel="noopener" dir="ltr" translate="no">MENTISERA</a></span></div>
        </div></footer>
      </body>
    </html></>
  )
}

const CiteDialog = () => (
  <dialog id="cite" aria-labelledby="cite-title">
    <h2 id="cite-title">{t('Cite this article')}</h2>
    <div class="field"><label for="cite-style">{t('Style')}</label><select id="cite-style">{Object.entries(STYLES).map(([value, label]) => <option value={value}>{label}</option>)}</select></div>
    <p id="cite-output" dir="auto" translate="no" aria-live="polite"></p>
    <div class="row">
      <button type="button" class="button" data-copy-from="cite-output">{t('Copy')}</button>
      <a class="button quiet" data-format="ris" href="#">RIS</a><a class="button quiet" data-format="bib" href="#">BibTeX</a>
      <form method="dialog"><button class="button quiet">{t('Close')}</button></form>
    </div>
  </dialog>
)

export const NOTICE_KINDS: Record<NoticeKind, string> = { correction: 'Correction', concern: 'Expression of concern', retraction: 'Retraction' }
export const pageTitle = (p: Pick<PageLink, 'title' | 'title_ur'>) => (lang() === 'ur' && p.title_ur) || p.title

export const ArticleCard: FC<{ a: Article; heading?: 'h2' | 'h3'; showIssue?: boolean; /** Links to the preview, for an article that readers cannot open yet. */ preview?: boolean }> = ({ a, heading: H = 'h3', showIssue, preview }) => (
  <article class="card">
    <div class="card-top">
      <span><span class="tag">{both(a.section, a.section_ur)}</span>{a.notice && <> <a class={`status ${a.notice === 'correction' ? 'act' : 'bad'}`} href={`/article/${a.id}`}>{t(NOTICE_KINDS[a.notice])}</a></>}</span>
      <span class="mono">{showIssue && `${issueName(a.issue)} · `}{a.pages && <>{t('pp.')} <bdi dir="ltr">{a.pages}</bdi> · </>}<time dir="ltr" datetime={day(a.published_at!)}>{day(a.published_at!)}</time></span>
    </div>
    <H><a class="title-link" href={preview ? `/editor/submissions/${a.id}/preview` : `/article/${a.id}`} lang={a.language} dir="auto">{a.title}</a></H>
    <p class="authors" dir="auto" translate="no">{names(a.authors)}</p>
    <div class="meta">
      {a.doi && <><a class="doi mono" dir="ltr" href={`https://doi.org/${a.doi}`}>{a.doi}</a><button type="button" class="button quiet small" data-copy={`https://doi.org/${a.doi}`}>{t('Copy DOI')}</button></>}
      <span><strong>{number(a.views)}</strong>{' '}{t('views')}</span><span><strong>{number(a.downloads)}</strong>{' '}{t('downloads')}</span>
    </div>
    <div class="card-actions">
      <details><summary class="button quiet">{t('Abstract')}<span class="sr">: {a.title}</span></summary><p class="keep" lang={a.language} dir="auto">{a.abstract}</p></details>
      {!preview && <a class="button quiet" href={`/article/${a.id}#citation`} data-cite={`/article/${a.id}`}>{t('Cite')}<span class="sr">: {a.title}</span></a>}
      {!!a.galley && !preview && <a class="button pdf" href={`/article/${a.id}/pdf`}>{t('PDF')}<span class="sr">: {a.title}</span></a>}
    </div>
  </article>
)

type FieldProps = { label: string; name: string; value?: string | number | null; hint?: Child; type?: string; optional?: boolean; max?: number; rows?: number; options?: readonly (readonly [string | number, string])[]; autocomplete?: string; accept?: string; id?: string; min?: number | string }
export const Field: FC<FieldProps> = ({ label, name, value, hint, type = 'text', optional, max, rows, options, autocomplete, accept, id = `f-${name}`, min }) => {
  if (type === 'file') hint = <>{t(accept === '.pdf' ? 'PDF, up to 1 MB.' : accept?.includes('.webp') ? 'JPG, PNG or WebP, up to 1 MB.' : accept === '.png,.jpg,.jpeg' ? 'PNG or JPG, up to 100 KB.' : accept?.includes('.jpg') && accept.includes('.doc') ? 'PDF, DOC, DOCX, JPG or PNG, up to 1 MB.' : accept?.includes('.jpg') ? 'PDF, JPG or PNG, up to 1 MB.' : 'PDF, DOC or DOCX, up to 1 MB.')}{hint && ' '}{hint}</>
  const common = { id, name, required: !optional, 'aria-describedby': hint ? `${id}-hint` : undefined }
  return (
    <div class="field">
      <label for={id}>{label}{optional && <span class="muted">{' '}{t('(optional)')}</span>}</label>
      {options ? <select {...common}>{options.map(([v, l]) => <option value={v} selected={String(v) === String(value ?? '')}>{l}</option>)}</select>
        : rows ? <textarea {...common} dir="auto" rows={rows} maxlength={max}>{value ?? ''}</textarea>
        : <input {...common} dir={type === 'file' ? undefined : 'auto'} type={type} value={value ?? undefined} maxlength={max} autocomplete={autocomplete} accept={accept} min={min} />}
      {hint && <small id={`${id}-hint`}>{hint}</small>}
    </div>
  )
}
export const Check: FC<{ name: string; label: Child; checked?: boolean; required?: boolean; value?: string }> = ({ name, label, checked, required, value = '1' }) => (
  <label class="check"><input type="checkbox" name={name} value={value} checked={checked} required={required} /><span>{label}</span></label>
)

export const STATUS: Record<Status, [string, string]> = {
  submitted: ['Submitted', 'act'], in_review: ['In review', ''], revisions: ['Revisions requested', 'act'], accepted: ['Accepted', 'good'],
  scheduled: ['Scheduled', 'good'], published: ['Published', 'good'], declined: ['Declined', 'bad'], withdrawn: ['Withdrawn', 'bad'],
}
export const StatusTag: FC<{ status: Status }> = ({ status }) => <span class={`status ${STATUS[status][1]}`}>{t(STATUS[status][0])}</span>
export const STAGES: Record<Exclude<Stage, ''>, string> = { copyediting: 'Copyediting', copyedit_author: 'Author checks the edits', typesetting: 'Typesetting', proof_author: 'Author checks the proof', ready: 'Ready to publish' }
export const When: FC<{ at: string }> = ({ at }) => <time datetime={at}>{date(at)}</time>
