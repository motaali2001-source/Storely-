// Calling addresses that people typed in. The address is checked and used in one step, so nobody can point our server at its own private network.
import { lookup as resolve } from 'node:dns'
import { request as http } from 'node:http'
import { request as https } from 'node:https'
import { mustNotHold, UserError } from './db.ts'
import { env } from './env.ts'

export const privateIp = (ip: string) => /^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])|22[4-9]|2[3-5]\d)\b/.test(ip) || /^(::1?$|f[cd]|fe[89ab]|::ffff:|64:ff9b:)/i.test(ip)
/** Only for tests and local work, where the other side really is on this machine. */
const local = () => !env.prod && process.env.ALLOW_PRIVATE_CALLS === '1'
export function checkUrl(raw: string): URL {
  let u: URL
  try { u = new URL(raw.trim()) } catch { throw new UserError('Enter a full address that starts with https://', 'url') }
  if (local()) return u
  if (u.protocol !== 'https:') throw new UserError('The address must start with https://', 'url')
  if (u.username || u.password) throw new UserError('Leave the password out of the address.', 'url')
  if (/^[\d.]+$/.test(u.hostname) || u.hostname.startsWith('[') || !u.hostname.includes('.') || /\.(local|internal|localhost|lan|home|test)$/.test(u.hostname)) throw new UserError('That address is not on the public internet.', 'url')
  return u
}
export type Answer = { status: number; body: string; ms: number }
export function post(raw: string, headers: Record<string, string>, body: string | Buffer, timeout = 10_000): Promise<Answer> {
  mustNotHold('Calling another server')
  const u = checkUrl(raw), t0 = Date.now()
  return new Promise((ok, no) => {
    const req = (u.protocol === 'https:' ? https : http)(u, {
      method: 'POST', headers: { ...headers, 'Content-Length': String(Buffer.byteLength(body)) }, signal: AbortSignal.timeout(timeout),
      // The connection goes to exactly the address that was checked, even if the name points somewhere else a moment later.
      lookup: (host, opts, done) => resolve(host, { ...opts, all: true }, (e, ips) => { const list = ips as unknown as { address: string; family: number }[]; if (e) return done(e, '', 4); if (!local() && list.some((i) => privateIp(i.address))) return done(new Error('That address is not on the public internet.'), '', 4); if ((opts as any).all) (done as any)(null, list); else done(null, list[0]!.address, list[0]!.family) }),
    }, (r) => {
      const parts: Buffer[] = []; let n = 0
      r.on('data', (c: Buffer) => { n += c.length; if (n < 20_000) parts.push(c) }); r.on('end', () => ok({ status: r.statusCode ?? 0, body: Buffer.concat(parts).toString('utf8'), ms: Date.now() - t0 })); r.on('error', no)
    })
    req.on('error', (e: any) => no(new Error(e?.name === 'TimeoutError' || e?.name === 'AbortError' ? `${u.hostname} did not answer in ${timeout / 1000} seconds` : e?.code === 'ENOTFOUND' ? `${u.hostname} does not exist` : e?.code === 'ECONNREFUSED' ? `${u.hostname} refused the connection` : String(e?.message ?? e))))
    req.end(body)
  })
}
