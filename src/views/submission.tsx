import type { FC } from 'hono/jsx'
import { type Author, type FileRow, type Issue, type Submission, UserError } from '../types'
import { issueName } from '../lib/db'
import { countries, country, email, orcid, type readForm, strings, text } from '../lib/form'
import { ror } from '../lib/ror'
import { day } from '../lib/text'
import { both, lang, LANGS, t } from '../lib/i18n'
import { Field } from './ui'

type Form = Awaited<ReturnType<typeof readForm>>
/** What authors declare. Stored with the submission and published with the article. */
export const DECLARATIONS = [
  ['funding', 'Funding', 'Name the funders and grant numbers, or write that there was no funding.'],
  ['conflicts', 'Conflicts of interest', 'Name any financial or personal interest of any author, or write that there are none.'],
  ['ethics', 'Ethical approval and consent', 'For research with people: who approved it, how they consented, and how confidentiality is protected. Otherwise write that it does not apply.'],
  ['data_access', 'Data availability', 'Say where readers can find the data, or why they cannot be shared.'],
  ['ai_use', 'Use of AI tools', 'Name each tool and what you used it for, or write that you used none. Spelling and grammar checks need no statement.'],
] as const
type Declarations = Record<(typeof DECLARATIONS)[number][0], string>
export const Statements: FC<{ s: Partial<Declarations> & { declarations?: string }; heading?: 'h3' | 'h4' }> = ({ s, heading: H = 'h3' }) => <>
  {DECLARATIONS.filter(([k]) => s[k]).map(([k, label]) => <><H>{t(label)}</H><p class="keep" dir="auto">{s[k]}</p></>)}{s.declarations && <p class="keep" dir="auto">{s.declarations}</p>}
</>

export type NewAuthor = Omit<Author, 'id' | 'submission_id'>

const AuthorRow: FC<{ a?: Partial<NewAuthor>; n: number }> = ({ a, n }) => (
  <fieldset class="author"><legend>{t('Author')}{' '}{n}</legend>
    <div class="fields">
      <div class="pair"><Field label={t('Given name')} name="author_given" id={`given-${n}`} value={a?.given_name} max={100} /><Field label={t('Family name')} name="author_family" id={`family-${n}`} value={a?.family_name} max={100} /></div>
      <div class="pair"><Field label={t('Email')} name="author_email" id={`email-${n}`} type="email" value={a?.email} max={254} /><Field label={t('ORCID iD')} name="author_orcid" id={`orcid-${n}`} value={a?.orcid} optional /></div>
      <div class="pair"><Field label={t('Affiliation')} name="author_affiliation" id={`aff-${n}`} value={a?.affiliation} max={300} optional /><Field label={t('Country')} name="author_country" id={`country-${n}`} value={a?.country} options={countries()} optional /></div>
      <div class="pair"><Field label={t('ROR ID of the affiliation')} name="author_ror" id={`ror-${n}`} value={a?.ror} max={60} optional /><FindPlace /></div>
    </div>
    <button type="button" class="button danger small" data-remove hidden>{t('Remove this author')}</button>
  </fieldset>
)

/** Looks the affiliation up in the public registry. Shown by the browser script, which does the work. */
const FindPlace = () => <div class="ror" data-ror hidden><button type="button" class="button quiet small" data-ror-find>{t('Find the affiliation in ROR')}</button><p role="status" data-ror-status></p><ul class="bare" data-ror-list></ul></div>

export interface Section { id: number; title: string; description: string; title_ur: string; description_ur: string }
export const SubmissionFields: FC<{ s?: Partial<Submission>; authors: Partial<NewAuthor>[]; sections: Section[]; specials?: Issue[] }> = ({ s, authors, sections, specials = [] }) => (
  <>
    <div class="fields" data-step={t('The article')}>
    <Field label={t('Section')} name="section" value={s?.section_id} options={sections.map((x) => [x.id, both(x.title, x.title_ur)] as const)} />
    {sections.some((x) => x.description) && <details><summary>{t('About the sections')}</summary><dl class="facts prose">{sections.filter((x) => x.description).map((x) => <><dt><strong>{both(x.title, x.title_ur)}</strong></dt><dd class="left">{both(x.description, x.description_ur)}</dd></>)}</dl></details>}
    {specials.length > 0 && <Field label={t('Special issue')} name="special" value={s?.special_id} optional options={[['', t('No, for a regular issue')], ...specials.map((i) => [i.id, both(i.title, i.title_ur) || issueName(i)] as const)]} />}
    <Field label={t('Language of the article')} name="language" value={s?.language ?? lang()} options={[['en', LANGS.en], ['ur', LANGS.ur]]} />
    <Field label={t('Title')} name="title" value={s?.title} max={400} />
    <Field label={t('Abstract')} name="abstract" value={s?.abstract} rows={9} max={6000} />
    <Field label={t('Keywords')} name="keywords" value={s?.keywords} max={500} hint={t('Separate with semicolons.')} />
    <details open={!!s?.title_alt}><summary>{t('Title and abstract in the other language')}</summary><div class="fields space"><p class="muted">{t('Required in English for articles written in Urdu. Optional in Urdu for articles written in English.')}</p>
      <Field label={t('Translated title')} name="title_alt" value={s?.title_alt} max={400} optional /><Field label={t('Translated abstract')} name="abstract_alt" value={s?.abstract_alt} rows={7} max={6000} optional /></div></details>
    </div>
    <div data-authors data-step={t('Authors')}>
      <div class="author-rows">{authors.map((a, i) => <AuthorRow a={a} n={i + 1} />)}</div>
      {/* IDs repeat in added rows, so labels there wrap nothing; aria-label carries the name */}
      <template><AuthorRowTemplate /></template>
      <button type="button" class="button quiet" data-add hidden>{t('Add an author')}</button>
    </div>
    <div class="fields" data-step={t('References and declarations')}>
    <Field label={t('References')} name="refs" value={s?.refs} rows={6} max={60000} optional hint={t('One reference per line.')} />
    <fieldset class="fields"><legend>{t('Declarations')}</legend><p class="muted">{t('These statements are published with the article. Until then only editors see them, not reviewers.')}</p>
      {DECLARATIONS.map(([k, label, hint]) => <Field label={t(label)} name={k} value={s?.[k]} rows={3} max={2000} hint={t(hint)} />)}</fieldset>
    </div>
  </>
)

const AuthorRowTemplate = () => {
  const input = (label: string, name: string, type = 'text', required = true, max = 300) => <label class="field"><strong>{t(label)}{!required && <span class="muted">{' '}{t('(optional)')}</span>}</strong><input name={name} type={type} required={required} maxlength={max} /></label>
  return (
    <fieldset class="author"><legend>{t('Author')}</legend><div class="fields">
      <div class="pair">{input('Given name', 'author_given', 'text', true, 100)}{input('Family name', 'author_family', 'text', true, 100)}</div>
      <div class="pair">{input('Email', 'author_email', 'email', true, 254)}{input('ORCID iD', 'author_orcid', 'text', false)}</div>
      <div class="pair">{input('Affiliation', 'author_affiliation', 'text', false)}<label class="field"><strong>{t('Country')}<span class="muted">{' '}{t('(optional)')}</span></strong><select name="author_country">{countries().map(([v, l]) => <option value={v}>{l}</option>)}</select></label></div>
      <div class="pair">{input('ROR ID of the affiliation', 'author_ror', 'text', false, 60)}<FindPlace /></div>
    </div><button type="button" class="button danger small" data-remove>{t('Remove this author')}</button></fieldset>
  )
}

export function readSubmission(f: Form, sections: { id: number }[], specials: { id: number }[] = []) {
  const section = Number(text(f, 'section', 'Section'))
  if (!sections.some((s) => s.id === section)) throw new UserError('Please choose a section from the list.')
  const special = Number(text(f, 'special', 'Special issue', { optional: true })) || null
  if (special && !specials.some((i) => i.id === special)) throw new UserError('This special issue takes no more papers. Please choose another option.')
  const [given, family, mails, ids, places, nations, rors] = ['given', 'family', 'email', 'orcid', 'affiliation', 'country', 'ror'].map((k) => strings(f, `author_${k}`)) as [string[], string[], string[], string[], string[], string[], string[]]
  if (!given.length || given.length > 50) throw new UserError('Please name between 1 and 50 authors.')
  const authors: NewAuthor[] = given.map((g, i) => {
    if (!g || !family[i] || !mails[i]) throw new UserError(t('Author {n}: given name, family name and email are required.', { n: i + 1 }))
    if (Math.max(g.length, family[i]!.length) > 100 || (places[i] ?? '').length > 300) throw new UserError(t('Author {n}: a field is too long.', { n: i + 1 }))
    return { given_name: g, family_name: family[i]!, email: email(mails[i]!), orcid: orcid(ids[i] ?? ''), affiliation: places[i] ?? '', country: country(nations[i] ?? ''), ror: ror(rors[i] ?? '') }
  })
  if (new Set(authors.map((a) => a.email)).size !== authors.length) throw new UserError('Each author needs a different email address.')
  const language = text(f, 'language', 'Language of the article') === 'ur' ? 'ur' as const : 'en' as const
  const translated = { title_alt: text(f, 'title_alt', 'Translated title', { max: 400, optional: true }).replace(/\s+/g, ' '), abstract_alt: text(f, 'abstract_alt', 'Translated abstract', { max: 6000, optional: true }) }
  // Indexes and Crossref need English
  if (language === 'ur' && !(translated.title_alt && translated.abstract_alt)) throw new UserError('Please add the title and abstract in English.')
  return { section, special, language, ...translated, title: text(f, 'title', 'Title', { max: 400 }).replace(/\s+/g, ' '), abstract: text(f, 'abstract', 'Abstract', { max: 6000 }), keywords: text(f, 'keywords', 'Keywords', { max: 500 }), refs: text(f, 'refs', 'References', { max: 60000, optional: true }), declared: Object.fromEntries(DECLARATIONS.map(([k, label]) => [k, text(f, k, label, { max: 2000 })])) as Declarations, authors }
}

export const saveDeclarations = (db: D1Database, submission: number, d: Declarations) =>
  db.prepare(`UPDATE submissions SET ${DECLARATIONS.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`).bind(...DECLARATIONS.map(([k]) => d[k]), submission)
export const saveAuthors = (db: D1Database, submission: number, authors: NewAuthor[]) => [
  db.prepare('DELETE FROM authors WHERE submission_id = ?').bind(submission),
  ...authors.map((a, i) => db.prepare('INSERT INTO authors (submission_id, position, given_name, family_name, email, affiliation, country, orcid, ror) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(submission, i, a.given_name, a.family_name, a.email, a.affiliation, a.country, a.orcid, a.ror)),
]

export const Files: FC<{ files: FileRow[]; anonymous?: boolean }> = ({ files, anonymous }) => files.length ? (
  <ul class="entries bare">{files.map((f) => <li><a href={`/files/${f.id}`} dir="auto">{anonymous ? t('Manuscript, round {n}', { n: f.round }) : f.name}</a><p class="muted">{t({ manuscript: 'Manuscript, round {n}', review: 'Attached to a review', copyedit: 'Copyedited file', galley: 'Publication PDF', receipt: 'Payment receipt' }[f.kind], { n: f.round })} · <bdi dir="ltr">{t('{n} KB', { n: Math.max(1, Math.round(f.size / 1024)) })}</bdi> · <bdi dir="ltr">{day(f.created_at)}</bdi></p></li>)}</ul>
) : <p class="muted">{t('No files.')}</p>
