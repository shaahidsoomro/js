import type { FC } from 'hono/jsx'
import { type Author, type FileRow, type Submission, UserError } from '../types'
import { country, email, orcid, type readForm, strings, text } from '../lib/form'
import { day } from '../lib/text'
import { countries, Field } from './ui'

type Form = Awaited<ReturnType<typeof readForm>>
export type NewAuthor = Omit<Author, 'id' | 'submission_id'>

const AuthorRow: FC<{ a?: Partial<NewAuthor>; n: number }> = ({ a, n }) => (
  <fieldset class="author"><legend>Author {n}</legend>
    <div class="fields">
      <div class="pair"><Field label="Given name" name="author_given" id={`given-${n}`} value={a?.given_name} max={100} /><Field label="Family name" name="author_family" id={`family-${n}`} value={a?.family_name} max={100} /></div>
      <div class="pair"><Field label="Email" name="author_email" id={`email-${n}`} type="email" value={a?.email} max={254} /><Field label="ORCID iD" name="author_orcid" id={`orcid-${n}`} value={a?.orcid} optional /></div>
      <div class="pair"><Field label="Affiliation" name="author_affiliation" id={`aff-${n}`} value={a?.affiliation} max={300} optional /><Field label="Country" name="author_country" id={`country-${n}`} value={a?.country} options={countries} optional /></div>
    </div>
    <button type="button" class="button danger small" data-remove hidden>Remove this author</button>
  </fieldset>
)

export const SubmissionFields: FC<{ s?: Partial<Submission>; authors: Partial<NewAuthor>[]; sections: { id: number; title: string; description: string }[] }> = ({ s, authors, sections }) => (
  <>
    <Field label="Section" name="section" value={s?.section_id} options={sections.map((x) => [x.id, x.title] as const)} />
    {sections.some((x) => x.description) && <details><summary>About the sections</summary><dl class="facts prose">{sections.filter((x) => x.description).map((x) => <><dt><strong>{x.title}</strong></dt><dd class="left">{x.description}</dd></>)}</dl></details>}
    <Field label="Title" name="title" value={s?.title} max={400} />
    <Field label="Abstract" name="abstract" value={s?.abstract} rows={9} max={6000} />
    <Field label="Keywords" name="keywords" value={s?.keywords} max={500} hint="Separate with semicolons." />
    <div data-authors>
      <div class="author-rows">{authors.map((a, i) => <AuthorRow a={a} n={i + 1} />)}</div>
      {/* IDs repeat in added rows, so labels there wrap nothing; aria-label carries the name */}
      <template><AuthorRowTemplate /></template>
      <button type="button" class="button quiet" data-add hidden>Add an author</button>
    </div>
    <Field label="References" name="refs" value={s?.refs} rows={6} max={60000} optional hint="One reference per line." />
    <Field label="Declarations" name="declarations" value={s?.declarations} rows={5} max={5000} hint="State funding sources and any conflicts of interest, or that there are none. For research with people, also state informed consent, how confidentiality is protected, and any ethical approval. Editors see this; reviewers do not." />
  </>
)

const AuthorRowTemplate = () => {
  const input = (label: string, name: string, type = 'text', required = true, max = 300) => <label class="field"><strong>{label}{!required && <span class="muted"> (optional)</span>}</strong><input name={name} type={type} required={required} maxlength={max} /></label>
  return (
    <fieldset class="author"><legend>Author</legend><div class="fields">
      <div class="pair">{input('Given name', 'author_given', 'text', true, 100)}{input('Family name', 'author_family', 'text', true, 100)}</div>
      <div class="pair">{input('Email', 'author_email', 'email', true, 254)}{input('ORCID iD', 'author_orcid', 'text', false)}</div>
      <div class="pair">{input('Affiliation', 'author_affiliation', 'text', false)}<label class="field"><strong>Country<span class="muted"> (optional)</span></strong><select name="author_country">{countries.map(([v, l]) => <option value={v}>{l}</option>)}</select></label></div>
    </div><button type="button" class="button danger small" data-remove>Remove this author</button></fieldset>
  )
}

export function readSubmission(f: Form, sections: { id: number }[]) {
  const section = Number(text(f, 'section', 'Section'))
  if (!sections.some((s) => s.id === section)) throw new UserError('Please choose a section from the list.')
  const [given, family, mails, ids, places, nations] = ['given', 'family', 'email', 'orcid', 'affiliation', 'country'].map((k) => strings(f, `author_${k}`)) as [string[], string[], string[], string[], string[], string[]]
  if (!given.length || given.length > 50) throw new UserError('Please name between 1 and 50 authors.')
  const authors: NewAuthor[] = given.map((g, i) => {
    if (!g || !family[i] || !mails[i]) throw new UserError(`Author ${i + 1}: given name, family name and email are required.`)
    if (Math.max(g.length, family[i]!.length) > 100 || (places[i] ?? '').length > 300) throw new UserError(`Author ${i + 1}: a field is too long.`)
    return { given_name: g, family_name: family[i]!, email: email(mails[i]!), orcid: orcid(ids[i] ?? ''), affiliation: places[i] ?? '', country: country(nations[i] ?? '') }
  })
  if (new Set(authors.map((a) => a.email)).size !== authors.length) throw new UserError('Each author needs a different email address.')
  return { section, title: text(f, 'title', 'Title', { max: 400 }).replace(/\s+/g, ' '), abstract: text(f, 'abstract', 'Abstract', { max: 6000 }), keywords: text(f, 'keywords', 'Keywords', { max: 500 }), refs: text(f, 'refs', 'References', { max: 60000, optional: true }), declarations: text(f, 'declarations', 'Declarations', { max: 5000 }), authors }
}

export const saveAuthors = (db: D1Database, submission: number, authors: NewAuthor[]) => [
  db.prepare('DELETE FROM authors WHERE submission_id = ?').bind(submission),
  ...authors.map((a, i) => db.prepare('INSERT INTO authors (submission_id, position, given_name, family_name, email, affiliation, country, orcid) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(submission, i, a.given_name, a.family_name, a.email, a.affiliation, a.country, a.orcid)),
]

export const Files: FC<{ files: FileRow[]; anonymous?: boolean }> = ({ files, anonymous }) => files.length ? (
  <ul class="entries bare">{files.map((f) => <li><a href={`/files/${f.id}`}>{anonymous ? `Manuscript, round ${f.round}` : f.name}</a><p class="muted">{{ manuscript: `Manuscript, round ${f.round}`, review: 'Attached to a review', galley: 'Published PDF' }[f.kind]} · {Math.max(1, Math.round(f.size / 1024))} KB · {day(f.created_at)}</p></li>)}</ul>
) : <p class="muted">No files.</p>
