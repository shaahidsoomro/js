import { type C, type FileRow, UserError } from '../types'
import { Unreadable, withoutNames } from './anonymous'
import { restore } from './backup'
import { now } from './db'
import { t } from './i18n'
import { put } from './store'

const MAX_BYTES = 1024 * 1024
const TYPES: Record<string, string> = {
  pdf: 'application/pdf', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
}
const IMAGES: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' }
export const ACCEPT = Object.keys(TYPES).map((t) => `.${t}`).join(',')

/** Store an upload in Workers KV and return the statement that records it. */
export async function storeFile(c: C, value: unknown, submission: number, kind: FileRow['kind'], round: number) {
  if (!(value instanceof File) || value.size === 0) throw new UserError('Please choose a file.')
  if (value.size > MAX_BYTES) throw new UserError('The file is larger than 1 MB.', 413)
  const extension = value.name.split('.').pop()?.toLowerCase() ?? ''
  const types = kind === 'receipt' ? { pdf: TYPES.pdf!, ...IMAGES } : TYPES
  const mime = Object.hasOwn(types, extension) ? types[extension] : undefined
  if (!mime || (kind === 'galley' && extension !== 'pdf')) throw new UserError(kind === 'galley' ? 'Please choose a PDF file.' : t('Accepted file types: {types}.', { types: Object.keys(types).join(', ') }))
  if (extension === 'pdf' && (await value.slice(0, 5).text()) !== '%PDF-') throw new UserError('This file is not a valid PDF.')
  let content = await value.arrayBuffer()
  // Reviewers read manuscripts, and must not learn from them who wrote them
  if (kind === 'manuscript') {
    try { content = new Uint8Array(withoutNames(Buffer.from(content), extension)).buffer } catch (e) {
      if (!(e instanceof Unreadable)) throw e
      console.warn(e.message)
      throw new UserError('The names saved inside this file could not be removed. Please open it, save it again as DOCX or PDF without a password or comments, and choose the new file.')
    }
  }
  const digest = kind === 'manuscript' ? Buffer.from(await crypto.subtle.digest('SHA-256', content)).toString('hex') : ''
  const key = `submissions/${submission}/${crypto.randomUUID()}.${extension}`
  try {
    await put(c.env, key, content)
  } catch (e) {
    console.error(e)
    throw new UserError(t('The file could not be stored. Please try again later, or write to the editorial office.'), 503)
  }
  return c.env.DB.prepare('INSERT INTO files (submission_id, kind, round, r2_key, name, mime, size, uploaded_by, created_at, digest) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(submission, kind, round, key, value.name.replace(/[^\p{L}\p{N}._ -]/gu, '_').slice(-120), mime, content.byteLength, c.get('user')?.id ?? null, now(), digest)
}

/** Send a stored file. `anonymous` replaces the uploaded name, which can identify its author. */
export async function sendFile(c: C, file: FileRow, options: { anonymous?: boolean; inline?: string } = {}) {
  // A key is never written twice, so it also identifies the content
  const etag = `"${file.r2_key.split('/').pop()}"`
  const fresh = options.inline !== undefined && (c.req.header('if-none-match') ?? '').split(',').some((x) => x.trim().replace(/^W\//, '') === etag)
  const body = fresh ? null : (await c.env.FILES.get(file.r2_key, 'arrayBuffer')) ?? (await restore(c.env, file))
  if (!fresh && !body) throw new UserError('This file is missing.', 404)
  const extension = file.name.split('.').pop()
  const name = options.inline ?? (options.anonymous ? `manuscript-${file.submission_id}-round-${file.round}.${extension}` : file.name)
  const headers = new Headers({
    'content-type': file.mime, etag, 'accept-ranges': 'bytes',
    'content-disposition': `${options.inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name)}`,
    'cache-control': options.inline ? 'public, max-age=0, must-revalidate' : 'private, no-store',
  })
  if (!body) return new Response(null, { status: 304, headers })
  // PDF viewers ask for one part of a file at a time
  const range = options.inline ? /^bytes=(\d*)-(\d*)$/.exec(c.req.header('range') ?? '') : null
  if (range && (range[1] || range[2])) {
    const size = body.byteLength
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]))
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1
    if (start > end) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } })
    headers.set('content-range', `bytes ${start}-${end}/${size}`)
    return new Response(body.slice(start, end + 1), { status: 206, headers })
  }
  return new Response(body, { headers })
}
