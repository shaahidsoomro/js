import { type C, type FileRow, UserError } from '../types'
import { now } from './db'
import { t } from './i18n'

const MAX_BYTES = 20 * 1024 * 1024
const TYPES: Record<string, string> = {
  pdf: 'application/pdf', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  odt: 'application/vnd.oasis.opendocument.text', rtf: 'application/rtf', tex: 'application/x-tex', zip: 'application/zip',
}
const IMAGES: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' }
export const ACCEPT = Object.keys(TYPES).map((t) => `.${t}`).join(',')

/** Store an upload in R2 and return the statement that records it. */
export async function storeFile(c: C, value: unknown, submission: number, kind: FileRow['kind'], round: number) {
  if (!(value instanceof File) || value.size === 0) throw new UserError('Please choose a file.')
  if (value.size > MAX_BYTES) throw new UserError('The file is larger than 20 MB.', 413)
  const extension = value.name.split('.').pop()?.toLowerCase() ?? ''
  const types = kind === 'receipt' ? { pdf: TYPES.pdf!, ...IMAGES } : TYPES
  const mime = Object.hasOwn(types, extension) ? types[extension] : undefined
  if (!mime || (kind === 'galley' && extension !== 'pdf')) throw new UserError(kind === 'galley' ? 'Please choose a PDF file.' : t('Accepted file types: {types}.', { types: Object.keys(types).join(', ') }))
  if (extension === 'pdf' && (await value.slice(0, 5).text()) !== '%PDF-') throw new UserError('This file is not a valid PDF.')
  const key = `submissions/${submission}/${crypto.randomUUID()}.${extension}`
  await c.env.FILES.put(key, value.stream(), { httpMetadata: { contentType: mime } })
  return c.env.DB.prepare('INSERT INTO files (submission_id, kind, round, r2_key, name, mime, size, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(submission, kind, round, key, value.name.replace(/[^\p{L}\p{N}._ -]/gu, '_').slice(-120), mime, value.size, c.get('user')?.id ?? null, now())
}

/** Send a stored file. `anonymous` replaces the uploaded name, which can identify its author. */
export async function sendFile(c: C, file: FileRow, options: { anonymous?: boolean; inline?: string } = {}) {
  const object = await c.env.FILES.get(file.r2_key, options.inline ? { range: c.req.raw.headers, onlyIf: c.req.raw.headers } : {})
  if (!object) throw new UserError('This file is missing.', 404)
  const extension = file.name.split('.').pop()
  const name = options.inline ?? (options.anonymous ? `manuscript-${file.submission_id}-round-${file.round}.${extension}` : file.name)
  const headers = new Headers({
    'content-type': file.mime, etag: object.httpEtag, 'accept-ranges': 'bytes',
    'content-disposition': `${options.inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name)}`,
    'cache-control': options.inline ? 'public, max-age=0, must-revalidate' : 'private, no-store',
  })
  if (!('body' in object)) return new Response(null, { status: 304, headers })
  if (options.inline && c.req.header('range') && object.range && 'offset' in object.range) {
    const start = object.range.offset ?? 0
    const length = object.range.length ?? object.size - start
    headers.set('content-range', `bytes ${start}-${start + length - 1}/${object.size}`)
    headers.set('content-length', String(length))
    return new Response(object.body, { status: 206, headers })
  }
  headers.set('content-length', String(object.size))
  return new Response(object.body, { headers })
}
