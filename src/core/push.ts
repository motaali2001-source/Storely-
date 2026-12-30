// Notifications on phones and computers, straight to the browser makers' own push servers (RFC 8030, 8291 and 8292). No extra service, no extra key.
import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign as ecSign, type KeyObject } from 'node:crypto'
import { db, UserError, type Q } from './db.ts'
import { env } from './env.ts'
import { enqueue } from './jobs.ts'
import { checkUrl, post } from './net.ts'

export type PushKind = 'user' | 'seller' | 'rider'
export type Note = { title: string; body?: string; url: string; tag?: string }
const b64 = (b: Buffer | string) => Buffer.from(b).toString('base64url')
let mine: { pub: Buffer; key: KeyObject } | undefined
/** Our own key pair comes from APP_SECRET, so every server has the same one and there is nothing to set up. */
function keys() {
  if (mine) return mine
  const d = Buffer.from(hkdfSync('sha256', env.secret, 'storely', 'web-push', 32)), ec = createECDH('prime256v1'); ec.setPrivateKey(d)
  const pub = ec.getPublicKey()
  return (mine = { pub, key: createPrivateKey({ key: { kty: 'EC', crv: 'P-256', d: b64(d), x: b64(pub.subarray(1, 33)), y: b64(pub.subarray(33)) }, format: 'jwk' }) })
}
export const pushKey = () => b64(keys().pub)

/** RFC 8291: only the browser that made the subscription can read the message. */
export function encrypt(text: string, p256dh: string, auth: string, salt = randomBytes(16)): Buffer {
  const them = Buffer.from(p256dh, 'base64url'), ec = createECDH('prime256v1'), us = ec.generateKeys(), shared = ec.computeSecret(them)
  const ikm = Buffer.from(hkdfSync('sha256', shared, Buffer.from(auth, 'base64url'), Buffer.concat([Buffer.from('WebPush: info\0'), them, us]), 32))
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, 'Content-Encoding: aes128gcm\0', 16)), nonce = Buffer.from(hkdfSync('sha256', ikm, salt, 'Content-Encoding: nonce\0', 12)), c = createCipheriv('aes-128-gcm', cek, nonce)
  const size = Buffer.alloc(5); size.writeUInt32BE(4096); size[4] = us.length
  return Buffer.concat([salt, size, us, c.update(Buffer.concat([Buffer.from(text), Buffer.from([2])])), c.final(), c.getAuthTag()])
}
function ticket(endpoint: string) {
  const head = `${b64('{"typ":"JWT","alg":"ES256"}')}.${b64(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: `mailto:${env.supportEmail}` }))}`
  return `vapid t=${head}.${b64(ecSign('sha256', Buffer.from(head), { key: keys().key, dsaEncoding: 'ieee-p1363' }))}, k=${pushKey()}`
}

export async function saveSub(kind: PushKind, subjectId: number, storeId: number | null, raw: any, agent: string | null) {
  const p = String(raw?.keys?.p256dh ?? ''), a = String(raw?.keys?.auth ?? ''), endpoint = checkUrl(String(raw?.endpoint ?? '')).toString()
  if (Buffer.from(p, 'base64url').length !== 65 || Buffer.from(a, 'base64url').length !== 16 || endpoint.length > 1000) throw new UserError('This browser cannot get notifications.')
  await db`insert into push_subs (kind, subject_id, store_id, endpoint, p256dh, auth, agent) values (${kind}, ${subjectId}, ${storeId}, ${endpoint}, ${p}, ${a}, ${agent?.slice(0, 200) ?? null}) on conflict (endpoint) do update set kind = excluded.kind, subject_id = excluded.subject_id, store_id = excluded.store_id, p256dh = excluded.p256dh, auth = excluded.auth`
}
export const dropSub = (kind: PushKind, subjectId: number, endpoint: string) => db`delete from push_subs where endpoint = ${endpoint} and kind = ${kind} and subject_id = ${subjectId}`
/** One job for each phone, so a phone that is gone never holds up the others. */
export async function pushTo(kind: PushKind, ids: number[], note: Note) {
  if (!ids.length) return 0
  const subs = await db`select id from push_subs where kind = ${kind} and subject_id = any(${ids}::bigint[]) limit 500`
  for (const s of subs) await enqueue(db as unknown as Q, null, 'push.send', { sub: s.id, note })
  return subs.length
}
export async function sendPush(id: number, note: Note) {
  const [s] = await db`select endpoint, p256dh, auth from push_subs where id = ${id}`
  if (!s) return
  const r = await post(s.endpoint, { TTL: '14400', Urgency: 'high', 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', Authorization: ticket(s.endpoint) }, encrypt(JSON.stringify(note), s.p256dh, s.auth))
  // 404 and 410 mean the person turned notifications off or removed the app.
  if ([404, 410].includes(r.status)) await db`delete from push_subs where id = ${id}`
  else if (r.status >= 400) throw new Error(`The push service answered ${r.status}: ${r.body.slice(0, 160)}`)
}
