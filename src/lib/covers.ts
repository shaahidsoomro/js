import { type C, type Env, type FileRow, type Issue, UserError } from '../types'
import { clearCopies, forgetCopies, restore } from './backup'
import { put } from './store'

export const COVER_ACCEPT = '.jpg,.jpeg,.png,.webp'
const MAX_BYTES = 1024 * 1024
const MIME: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }
/** What the picture really is, whatever its name says. */
const kindOf = (b: Buffer) => (b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ? 'jpg' : b.subarray(0, 8).equals(Buffer.from('\x89PNG\r\n\x1a\n', 'latin1')) ? 'png' : b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' ? 'webp' : '')

/** Store a cover picture. Returns its key and size. */
export async function storeCover(c: C, issue: number, value: unknown) {
  if (!(value instanceof File) || value.size === 0) throw new UserError('Please choose a picture.')
  if (value.size > MAX_BYTES) throw new UserError('The file is larger than 1 MB.', 413)
  const content = await value.arrayBuffer()
  const kind = kindOf(Buffer.from(content))
  if (!kind) throw new UserError('This file is not a JPG, PNG or WebP picture.')
  const key = `covers/${issue}/${crypto.randomUUID()}.${kind}`
  try { await put(c.env, key, content) } catch (e) {
    console.error(e)
    throw new UserError('The picture could not be stored. Please try again later.', 503)
  }
  return { key, size: content.byteLength }
}
/** Delete a picture that no issue uses any more, with its copy. */
export async function dropCover(env: Env, i: Pick<Issue, 'cover_key' | 'cover_copy'>) {
  if (i.cover_key) await env.FILES.delete(i.cover_key).catch((e) => console.error(e))
  if (!i.cover_copy) return
  await forgetCopies(env.DB, [i.cover_copy]).run()
  await clearCopies(env)
}

/** A new picture gets a new address, so browsers may keep each one for good. */
export const coverLink = (i: Issue) => `/issues/${i.id}/cover?v=${i.cover_key!.split('/').pop()!.slice(0, 8)}`

export async function sendCover(c: C, i: Issue) {
  const body = await c.env.FILES.get(i.cover_key!, 'arrayBuffer') ?? await restore(c.env, { id: i.id, backup_id: i.cover_copy, size: i.cover_size, r2_key: i.cover_key } as FileRow)
  if (!body) throw new UserError('This file is missing.', 404)
  return new Response(body, { headers: { 'content-type': MIME[i.cover_key!.split('.').pop()!] ?? 'application/octet-stream', 'cache-control': i.published_at ? 'public, max-age=31536000, immutable' : 'private, no-store' } })
}
