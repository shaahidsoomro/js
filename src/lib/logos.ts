// Logos that administrators upload in place of the Association's own one.
import { type Settings, UserError } from '../types'
import { one } from './db'
import { LOGO } from './logo'

export const MAX_IMAGE = 100 * 1024
export const IMAGE_ACCEPT = '.png,.jpg,.jpeg'
/** Width and height as the file states them, or zeros. */
function sizeOf(b: Buffer, mime: string): [number, number] {
  if (mime === 'image/png') return b.length >= 24 ? [b.readUInt32BE(16), b.readUInt32BE(20)] : [0, 0]
  for (let i = 2; i + 9 < b.length && b[i] === 0xff;) {
    const marker = b[i + 1]!
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)]
    i += 2 + b.readUInt16BE(i + 2)
  }
  return [0, 0]
}
/** A small PNG or JPG picture from a form, or null when none was chosen. */
export async function readImage(value: unknown, label: string) {
  if (!(value instanceof File) || !value.size) return null
  if (value.size > MAX_IMAGE) throw new UserError(`${label}: the picture is larger than 100 KB. About 700 pixels wide is enough.`, 413)
  const b = Buffer.from(await value.arrayBuffer())
  // What the file really is, whatever its name says
  const mime = b.subarray(0, 8).equals(Buffer.from('\x89PNG\r\n\x1a\n', 'latin1')) ? 'image/png' : b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ? 'image/jpeg' : ''
  if (!mime) throw new UserError(`${label}: this is not a PNG or JPG picture.`)
  const [width, height] = sizeOf(b, mime)
  return { mime, data: b.toString('base64'), width, height }
}

export type LogoKey = 'header' | 'email'
/** The setting names the version and the size, so that a page needs no look at the picture itself. */
export function logoOf(s: Settings | Record<string, string | undefined>, key: LogoKey) {
  const [version, width, height] = (s[`logo_${key}`] ?? '').split(' ')
  return version && Number(width) > 0 && Number(height) > 0 ? { link: `/logo/${key}?v=${version}`, width: Number(width), height: Number(height) } : null
}
/** The size in an email: as large as fits in 260 by 80. */
export function emailLogoSize(s: Record<string, string | undefined>) {
  const logo = logoOf(s, 'email')
  if (!logo) return { width: 260, height: 0 }
  const scale = Math.min(260 / logo.width, 80 / logo.height, 1)
  return { width: Math.max(1, Math.round(logo.width * scale)), height: Math.max(1, Math.round(logo.height * scale)) }
}
export const storedLogo = (db: D1Database, key: string) => one<{ mime: string; data: string }>(db, 'SELECT mime, data FROM logos WHERE key = ?', key)
export async function emailLogo(db: D1Database, s: Record<string, string | undefined>) {
  return (logoOf(s, 'email') && await storedLogo(db, 'email')) || { mime: 'image/png', data: LOGO }
}
export const asLink = (x: { mime: string; data: string }) => `data:${x.mime};base64,${x.data}`
