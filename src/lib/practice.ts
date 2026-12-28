import type { Env } from '../types'
import { all, inDays, reindex } from './db'
import { insertRows } from './undo'

/** Who a visitor can play in the practice journal. The practice database holds these people and nobody real. */
export const ROLES = { editor: 'Editor', author: 'Author', reviewer: 'Reviewer', copyeditor: 'Copyeditor' } as const
export type Role = keyof typeof ROLES
export const isRole = (v: string): v is Role => Object.hasOwn(ROLES, v)
export const addressOf = (role: string) => `${role}@practice.invalid`

/** Pages that open real accounts or real services. They stay outside the practice journal. */
export const REAL_ONLY = /^\/(login|register|setup|forgot|reset|verify|check-email|logout)(\/|$)|^\/profile\/(password|two-step)|^\/editor\/settings\/(mail|backup)(\/|$)|^\/editor\/users\/\d+\/(link|two-step)$/

/** The same site on the practice database: no mailbox, no Crossref, no Google, and its files kept apart. */
export function practiceEnv(env: Env): Env {
  const place = (key: string) => `practice/${key}`
  const files = {
    get: (key: string, type: 'arrayBuffer') => env.FILES.get(place(key), type),
    // What people upload while practising disappears by itself
    put: (key: string, value: ArrayBuffer) => env.FILES.put(place(key), value, { expirationTtl: 30 * 86_400 }),
    // The sample file belongs to every sample article
    delete: async (key: string) => { if (key !== SAMPLE) await env.FILES.delete(place(key)) },
  } as unknown as KVNamespace
  return { DB: env.PRACTICE!, FILES: files, AUTH_LIMIT: env.AUTH_LIMIT, MAIL_FROM: 'nobody@practice.invalid', VERSION: env.VERSION }
}

const SAMPLE = 'sample.pdf'
const pdf = () => {
  const stream = 'BT /F1 18 Tf 60 760 Td (Sample file of the practice journal) Tj 0 -30 Td /F1 12 Tf (This is not a real article.) Tj ET'
  const objects = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>', `<</Length ${stream.length}>>stream\n${stream}\nendstream`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>']
  let out = '%PDF-1.4\n'
  const offsets = objects.map((o, i) => { const at = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return at })
  return `${out}xref\n0 6\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${out.length}\n%%EOF`
}

type Paper = { title: string; status: string; stage?: string; days: number; round?: number; issue?: number; pages?: string; editor?: boolean }
/** One submission or more at every stage, so that each task can be tried. All of it is invented. */
const PAPERS: Paper[] = [
  { title: 'Household economies and seasonal migration in upland villages', status: 'published', stage: 'ready', days: 90, issue: 1, pages: '1-18' },
  { title: 'Listening to elders: oral history as method and obligation', status: 'published', stage: 'ready', days: 90, issue: 1, pages: '19-37' },
  { title: 'Ritual kinship and mutual aid during flood recovery', status: 'submitted', days: 2 },
  { title: 'Schooling, language choice and belonging in a border town', status: 'submitted', days: 9 },
  { title: 'Markets after dark: informal vending and the night-time city', status: 'in_review', days: 35, editor: true },
  { title: 'Digital remittances and changing obligations of care', status: 'in_review', days: 30, editor: true },
  { title: 'Water, work and waiting in a peri-urban settlement', status: 'revisions', days: 20, editor: true },
  { title: 'Craft apprenticeship and the transmission of tacit knowledge', status: 'accepted', stage: 'copyediting', days: 12, editor: true },
  { title: 'Shrines, roads and the making of a pilgrimage town', status: 'accepted', stage: 'proof_author', days: 8, editor: true },
  { title: 'Naming the wind: weather words among coastal fishers', status: 'accepted', stage: 'ready', days: 5, editor: true },
  { title: 'Tea stalls as public rooms', status: 'scheduled', stage: 'ready', days: 4, issue: 2, pages: '1-16', editor: true },
]
const ABSTRACT = 'This is practice text standing in for an abstract. It describes an invented study, its setting, the methods used and what was found, at about the length a reader would expect from an article in the social sciences.'

export const isFilled = async (env: Env) => !!(await env.PRACTICE!.prepare('SELECT 1 FROM users LIMIT 1').first())

/** Empty the practice journal and fill it again. Texts and settings are copied from the real one; people and articles are invented. */
export async function fillPractice(real: Env) {
  const db = real.PRACTICE!
  const copy = async (table: string, columns: string) => all<Record<string, unknown>>(real.DB, `SELECT ${columns} FROM ${table}`)
  const [settings, pages, sections, letters, questions] = await Promise.all([copy('settings', 'key, value'), copy('pages', 'slug, title, body, title_ur, body_ur, position, published'), copy('sections', 'id, title, position, open, description, title_ur, description_ur'), copy('letters', 'id, name, decision, body'), copy('review_questions', '*')])
  const name = (settings.find((x) => x.key === 'name')?.value as string | undefined) ?? 'Journal'
  const values = settings.map(({ key, value }) => ({ key, value: key === 'name' ? `${name} (practice)` : key === 'launched' ? '0' : key === 'accepting' ? '1' : /^plugin_/.test(key as string) && key !== 'plugin_related' ? '0' : key === 'backup_folder' || /^(cert_.*_image|logo_.*)$/.test(key as string) ? '' : value }))
  const at = (days: number) => inDays(-days)
  const person = (id: number, given_name: string, family_name: string, email: string, roles: Partial<Record<'is_admin' | 'is_editor' | 'is_reviewer' | 'is_copyeditor', number>> = {}) => ({ id, email, given_name, family_name, affiliation: 'Example University', country: 'PK', is_admin: 0, is_editor: 0, is_reviewer: 0, is_copyeditor: 0, ...roles, verified_at: at(200), created_at: at(200) })
  const people = [
    person(1, 'Practice', 'Editor', addressOf('editor'), { is_admin: 1, is_editor: 1 }), person(2, 'Practice', 'Author', addressOf('author')), person(3, 'Practice', 'Reviewer', addressOf('reviewer'), { is_reviewer: 1 }), person(4, 'Practice', 'Copyeditor', addressOf('copyeditor'), { is_copyeditor: 1 }),
    person(5, 'Sana', 'Example', 'sana@practice.invalid', { is_reviewer: 1 }), person(6, 'Daniel', 'Sample', 'daniel@practice.invalid', { is_reviewer: 1 }), person(7, 'Leila', 'Specimen', 'leila@practice.invalid', { is_editor: 1 }),
  ]
  const section = (sections[0]?.id as number | undefined) ?? 1
  const papers = PAPERS.map((p, i) => ({
    id: i + 1, submitter_id: 2, section_id: section, issue_id: p.issue ?? null, title: p.title, abstract: ABSTRACT, keywords: 'practice; example; fieldwork', refs: 'Example, A. (2020). An invented reference. Example Press.\nSample, D. (2018). Another invented reference. Journal of Examples, 4(2), 11-29.',
    note: '', status: p.status, round: 1, pages: p.pages ?? '', doi: '', stage: p.stage ?? '', staff_id: p.stage === 'copyediting' ? null : p.stage === 'proof_author' ? 4 : null, editor_id: p.editor ? 1 : null, language: 'en',
    funding: 'None.', conflicts: 'None.', ethics: 'Invented for practice.', data_access: 'There are no data.', ai_use: 'None.', submitted_at: at(p.days + 5), published_at: p.status === 'published' ? at(p.days) : null, updated_at: at(p.days),
  }))
  const file = (id: number, submission_id: number, kind: string) => ({ id, submission_id, kind, round: 1, r2_key: SAMPLE, name: `${kind}.pdf`, mime: 'application/pdf', size: 1000, uploaded_by: 2, created_at: at(5) })
  const galleys = papers.filter((p) => ['proof_author', 'ready'].includes(p.stage))
  const review = (submission_id: number, reviewer_id: number, status: string, due: number, recommendation: string | null = null) => ({ submission_id, reviewer_id, round: 1, status, due_at: at(due), recommendation, comments_author: recommendation ? 'Practice review: the material is rich. Please say more about how the people interviewed were chosen.' : '', comments_editor: recommendation ? 'Practice note: worth publishing after small changes.' : '', invited_at: at(due + 28), completed_at: recommendation ? at(due) : null })
  await db.batch([
    // The rest goes with the submissions and people it belongs to
    ...['submissions', 'undo', 'trash', 'issues', 'subscribers', 'pack_facts', 'issn_checks', 'documents', 'certificate_images', 'logos', 'review_questions', 'audit', 'uploads', 'old_copies', 'login_tries', 'cases', 'integrity_reports', 'announcements', 'letters', 'messages', 'board', 'outbox', 'sections', 'users', 'pages', 'settings', 'article_search'].map((t) => db.prepare(`DELETE FROM ${t}`)),
    ...insertRows(db, 'settings', values), ...insertRows(db, 'pages', pages), ...insertRows(db, 'sections', sections), ...insertRows(db, 'letters', letters), ...insertRows(db, 'review_questions', questions), ...insertRows(db, 'users', people),
    ...insertRows(db, 'issues', [{ id: 1, volume: 1, number: 1, year: new Date().getUTCFullYear(), published_at: at(90) }, { id: 2, volume: 1, number: 2, year: new Date().getUTCFullYear(), published_at: null }]),
    ...insertRows(db, 'submissions', papers),
    ...insertRows(db, 'authors', papers.map((p) => ({ submission_id: p.id, position: 0, given_name: 'Practice', family_name: 'Author', email: addressOf('author'), affiliation: 'Example University', country: 'PK' }))),
    ...insertRows(db, 'files', [...papers.map((p) => file(p.id, p.id, 'manuscript')), ...galleys.map((p) => file(p.id + 100, p.id, 'galley'))]),
    // One ready to decide, and one with a late reviewer and an invitation the reviewer can answer
    ...insertRows(db, 'reviews', [review(5, 5, 'completed', 3, 'minor'), review(5, 6, 'completed', 5, 'accept'), review(6, 5, 'accepted', 4), review(6, 3, 'invited', -20), review(7, 5, 'completed', 25, 'major'), review(7, 6, 'completed', 24, 'minor'), review(8, 3, 'completed', 20, 'accept')]),
    ...insertRows(db, 'decisions', [{ submission_id: 7, round: 1, editor_id: 1, decision: 'revisions', message: 'Practice decision: please answer both reviews.', created_at: at(20) }, ...papers.filter((p) => p.id >= 8).map((p) => ({ submission_id: p.id, round: 1, editor_id: 1, decision: 'accept', message: 'Practice decision: congratulations.', created_at: at(14) }))]),
    ...insertRows(db, 'events', papers.map((p) => ({ submission_id: p.id, user_id: 2, action: 'Submitted', created_at: p.submitted_at }))),
    ...insertRows(db, 'announcements', [{ id: 1, title: 'Practice announcement', body: 'Change this text, preview it, delete it and restore it from the trash.', published_at: at(10) }]),
    ...insertRows(db, 'board', [{ name: 'Example Person', role: 'Editor-in-chief', affiliation: 'Example University', position: 0 }]),
  ])
  await db.batch(await reindex(db, papers.filter((p) => p.status === 'published').map((p) => p.id)))
  await real.FILES.put(`practice/${SAMPLE}`, pdf())
}
