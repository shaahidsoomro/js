import { createHmac, randomBytes } from 'node:crypto'

// Codes from an authenticator app: TOTP, RFC 6238, with the settings every app supports
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const STEP = 30_000

export const newSecret = () => [...randomBytes(32)].map((b) => ALPHABET[b & 31]).join('')
const bytes = (secret: string) => {
  const bits = [...secret].map((ch) => ALPHABET.indexOf(ch).toString(2).padStart(5, '0')).join('')
  return Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)))
}
export function codeAt(secret: string, step: number) {
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(step))
  const mac = createHmac('sha1', bytes(secret)).update(counter).digest()
  return String((mac.readUInt32BE(mac[19]! & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}
export const stepNow = () => Math.floor(Date.now() / STEP)
/** The time step a code belongs to, allowing for a clock that is up to 30 seconds off. Zero when it is wrong. */
export const stepOf = (secret: string, code: string) => [0, -1, 1].map((d) => stepNow() + d).find((step) => codeAt(secret, step) === code) ?? 0

export const appAddress = (secret: string, account: string, journal: string) =>
  `otpauth://totp/${encodeURIComponent(`${journal}:${account}`)}?secret=${secret}&issuer=${encodeURIComponent(journal)}`

/** Ten codes that each work once, for when the phone is lost. */
export const newRecoveryCodes = () => Array.from({ length: 10 }, () => [...randomBytes(12)].map((b) => ALPHABET[b & 31]).join('').toLowerCase().replace(/(.{4})(?=.)/g, '$1-'))
