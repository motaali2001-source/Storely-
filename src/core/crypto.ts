import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto'
import { env } from './env.ts'

export const token = (bytes = 24) => randomBytes(bytes).toString('base64url')
export const digits = (n = 6) => String(randomInt(0, 10 ** n)).padStart(n, '0')
export const sha256 = (s: string) => createHash('sha256').update(s).digest()
export const sha512hex = (s: string) => createHash('sha512').update(s).digest('hex')
export const hmacHex = (key: string, s: string | Buffer) => createHmac('sha256', key).update(s).digest('hex')
export const hmacB64 = (key: string | Buffer, s: string | Buffer) => createHmac('sha256', key).update(s).digest('base64')
export function same(a: string | undefined | null, b: string | undefined | null) {
  if (!a || !b) return false
  const x = createHash('sha256').update(a).digest(), y = createHash('sha256').update(b).digest()
  return timingSafeEqual(x, y)
}

const derive = (label: string) => Buffer.from(hkdfSync('sha256', env.secret, 'storely', label, 32))
let sealKey: Buffer | undefined

/** Encrypts a merchant's gateway keys. `aad` ties the text to one store and provider, so rows cannot be swapped. */
export function seal(value: unknown, aad: string) {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', (sealKey ??= derive('integrations')), iv).setAAD(Buffer.from(aad))
  const body = Buffer.concat([c.update(JSON.stringify(value), 'utf8'), c.final()])
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), body.toString('base64url')].join('.')
}
export function open<T = Record<string, string>>(sealed: string | null | undefined, aad: string): T | null {
  if (!sealed) return null
  try {
    const [, iv, tag, body] = sealed.split('.')
    const d = createDecipheriv('aes-256-gcm', (sealKey ??= derive('integrations')), Buffer.from(iv!, 'base64url')).setAAD(Buffer.from(aad))
    d.setAuthTag(Buffer.from(tag!, 'base64url'))
    return JSON.parse(Buffer.concat([d.update(Buffer.from(body!, 'base64url')), d.final()]).toString('utf8'))
  } catch { return null }
}

/** Short signed values for links that must not be guessable: theme previews, cart recovery, unsubscribe. */
export const sign = (s: string) => createHmac('sha256', derive('links')).update(s).digest('base64url').slice(0, 27)
export const verify = (s: string, sig: string | undefined | null) => same(sign(s), sig)

// scrypt at N=2^15, r=8, p=3: one of OWASP's recommended settings, about 32 MB per hash.
const S = { N: 32768, r: 8, p: 3, maxmem: 96 * 1024 * 1024 }
const kdf = (pw: string, salt: Buffer) => new Promise<Buffer>((ok, no) => scrypt(pw.normalize('NFKC'), salt, 32, S, (e, k) => (e ? no(e) : ok(k))))
export async function hashPassword(pw: string) {
  const salt = randomBytes(16)
  return `s1$${salt.toString('base64url')}$${(await kdf(pw, salt)).toString('base64url')}`
}
const DUMMY = `s1$${Buffer.alloc(16).toString('base64url')}$${Buffer.alloc(32).toString('base64url')}`
/** Always does the full work, even for an unknown account, so timing does not reveal who has one. */
export async function checkPassword(pw: string, stored: string | null | undefined) {
  const [, salt, key] = (stored || DUMMY).split('$')
  const got = await kdf(pw, Buffer.from(salt!, 'base64url'))
  return timingSafeEqual(got, Buffer.from(key!, 'base64url')) && !!stored
}

// Two-step sign-in codes (RFC 6238), for any authenticator app.
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
export function totpSecret() {
  return [...randomBytes(20)].map((b) => B32[b & 31]).join('')
}
export function totpAt(secret: string, step: number) {
  let bits = ''
  for (const ch of secret) bits += B32.indexOf(ch).toString(2).padStart(5, '0')
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)))
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(step))
  const h = createHmac('sha1', key).update(msg).digest()
  const o = h[19]! & 15
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0')
}
export function checkTotp(secret: string, code: string, now = Date.now()) {
  const step = Math.floor(now / 30000)
  return [-1, 0, 1].some((d) => same(totpAt(secret, step + d), code.replace(/\s/g, '')))
}
