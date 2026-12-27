// The publisher's documents: storing them, and saying in time when one runs out.
import { type C, type FileRow, type User, UserError } from '../types'
import { all } from './db'
import { mail } from './mail'
import { inPakistan, mailDate } from './text'

export const DOCUMENT_KINDS = { registration: 'Registration', agreement: 'Agreement or licence', membership: 'Membership', identifier: 'ISSN and DOI', indexing: 'Indexing', finance: 'Finance and tax', policy: 'Policy or minutes', other: 'Other' } as const
export type DocumentKind = keyof typeof DOCUMENT_KINDS
export interface Doc { id: number; title: string; kind: DocumentKind; note: string; issued_on: string; expires_on: string; remind_days: number; admin_only: number; replaces: number | null; r2_key: string; name: string; mime: string; size: number; created_at: string; reminded: number; backup_id: string }
export const DOCUMENT_ACCEPT = '.pdf,.doc,.docx,.jpg,.jpeg,.png'
const MIME: Record<string, string> = { pdf: 'application/pdf', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', jpg: 'image/jpeg', png: 'image/png' }
const STARTS: Record<string, number[]> = { pdf: [0x25, 0x50, 0x44, 0x46], doc: [0xd0, 0xcf, 0x11, 0xe0], docx: [0x50, 0x4b], jpg: [0xff, 0xd8, 0xff], png: [0x89, 0x50, 0x4e, 0x47] }

/** Store a document. Returns what its row needs. */
export async function storeDocument(c: C, value: unknown): Promise<Pick<Doc, 'r2_key' | 'name' | 'mime' | 'size'>> {
  if (!(value instanceof File) || value.size === 0) throw new UserError('Please choose a file.')
  if (value.size > 1024 * 1024) throw new UserError('The file is larger than 1 MB. Scan it in grey at 150 dots per inch to make it smaller.', 413)
  const extension = (value.name.split('.').pop()?.toLowerCase() ?? '').replace('jpeg', 'jpg')
  const content = await value.arrayBuffer()
  const bytes = new Uint8Array(content, 0, Math.min(8, content.byteLength))
  // What the file really is, whatever its name says
  if (!Object.hasOwn(STARTS, extension) || !STARTS[extension]!.every((b, i) => bytes[i] === b)) throw new UserError('This is not a PDF, DOC, DOCX, JPG or PNG file.')
  const key = `documents/${crypto.randomUUID()}.${extension}`
  try { await c.env.FILES.put(key, content) } catch (e) {
    console.error(e)
    throw new UserError('The file could not be stored. Please try again later.', 503)
  }
  return { r2_key: key, name: value.name.replace(/[^\p{L}\p{N}._ -]/gu, '_').slice(-120), mime: MIME[extension]!, size: content.byteLength }
}
/** A document as the functions for submission files know it. */
export const asFile = (d: Doc) => d as unknown as FileRow

/** SQL: this document (d) has not been replaced by a newer one. */
export const CURRENT = 'NOT EXISTS (SELECT 1 FROM documents n WHERE n.replaces = d.id)'
/** Every document this person may open, those that run out first at the top. */
export const documentsFor = (db: D1Database, admin: boolean) => all<Doc & { current: number }>(db, `SELECT d.*, ${CURRENT} AS current FROM documents d WHERE d.admin_only = 0 OR ? = 1 ORDER BY d.expires_on = '', d.expires_on, d.title, d.id DESC`, admin ? 1 : 0)

export const today = () => inPakistan(new Date()).date
const daysTo = (date: string) => Math.round((Date.parse(date) - Date.parse(today())) / 86_400_000)
/** 0 while there is time, 1 once it is time to renew, 2 in the last week, 3 after the last day. */
export const stageOf = (d: Pick<Doc, 'expires_on' | 'remind_days'>) => { if (!d.expires_on) return 0; const left = daysTo(d.expires_on); return left < 0 ? 3 : left <= 7 ? 2 : left <= d.remind_days ? 1 : 0 }
export const validity = (d: Pick<Doc, 'expires_on' | 'remind_days'>): [string, string] => {
  if (!d.expires_on) return ['', 'No end date']
  const left = daysTo(d.expires_on), stage = stageOf(d)
  return stage === 3 ? ['bad', 'Expired'] : [stage === 2 ? 'bad' : stage ? 'act' : 'good', left === 0 ? 'Ends today' : left === 1 ? '1 day left' : stage ? `${left} days left` : 'Valid']
}

/** The day's reminders: one when it is time to renew, one a week before the end, and one after it. */
export async function remindDocuments(db: D1Database, site: string) {
  const dated = await all<Doc>(db, `SELECT d.* FROM documents d WHERE d.expires_on <> '' AND d.reminded < 3 AND ${CURRENT}`)
  const due = dated.filter((d) => stageOf(d) > d.reminded)
  if (!due.length) return []
  // Claimed first, so that two rounds do not both write
  const claimed = (await db.batch<{ id: number }>(due.map((d) => db.prepare('UPDATE documents SET reminded = ? WHERE id = ? AND reminded = ? RETURNING id').bind(stageOf(d), d.id, d.reminded)))).flatMap((r) => r.results.map((x) => x.id))
  const people = await all<User>(db, 'SELECT * FROM users WHERE (is_admin = 1 OR is_publisher = 1) AND disabled = 0')
  return due.filter((d) => claimed.includes(d.id)).flatMap((d) => people.filter((u) => u.is_admin || !d.admin_only).map((u) =>
    mail(db, u, 'document_due', { paper: d.title, expiry: `${stageOf(d) === 3 ? 'ended' : 'ends'} on ${mailDate(d.expires_on)}` }, site && `${site}/publisher/office/documents`)))
}
