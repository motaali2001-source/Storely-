// Merchants bring their own domain. A TXT record proves they own it; a CNAME or A record sends visitors here.
import { promises as dns } from 'node:dns'
import { api } from './connect.ts'
import { db, isUnique, UserError } from './db.ts'
import { token } from './crypto.ts'
import { env } from './env.ts'
import { normalHost, twin } from './hosts.ts'
import { forgetHosts, type HostHit } from './stores.ts'
import type { Store } from './types.ts'

const HOST = /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/
export type Domain = { hostname: string; store_id: number; status: 'pending' | 'active'; is_primary: boolean; verify_token: string; last_error: string | null; checked_at: Date | null; created_at: Date }

const vercel = env.vercel.token && env.vercel.project
const vc = (path: string, body?: unknown, method?: string) => api(`https://api.vercel.com${path}${env.vercel.team ? `?teamId=${env.vercel.team}` : ''}`, { method, body, headers: { Authorization: `Bearer ${env.vercel.token}` }, error: (d) => d?.error?.message })

export async function addDomain(store: Store, input: string): Promise<Domain> {
  const h = normalHost(input)
  if (!HOST.test(h)) throw new UserError('Enter a full domain, such as www.yourbrand.com.', 'hostname')
  if (h === env.platformDomain || h.endsWith(`.${env.platformDomain}`)) throw new UserError(`${store.slug}.${env.platformDomain} is already yours. Add a domain you own.`, 'hostname')
  try {
    const [d] = await db`insert into domains (hostname, store_id, verify_token) values (${h}, ${store.id}, ${'verify-' + token(12)}) returning *`
    if (vercel) {
      await vc(`/v10/projects/${env.vercel.project}/domains`, { name: h }).catch((e) => { if (!/already/i.test(e.message)) throw e })
      const other = twin(h); if (other) await vc(`/v10/projects/${env.vercel.project}/domains`, { name: other, redirect: h, redirectStatusCode: 308 }).catch(() => {})
    }
    return d as unknown as Domain
  } catch (e) { if (isUnique(e)) throw new UserError('This domain is already connected to a store.', 'hostname'); throw e }
}
export async function removeDomain(storeId: number, hostname: string) {
  await db`delete from domains where hostname = ${hostname} and store_id = ${storeId}`
  if (vercel) for (const h of [twin(hostname), hostname]) if (h) await vc(`/v9/projects/${env.vercel.project}/domains/${h}`, undefined, 'DELETE').catch(() => {})
  forgetHosts()
}
export async function setPrimary(storeId: number, hostname: string | null) {
  await db.begin(async (q) => {
    await q`update domains set is_primary = false where store_id = ${storeId} and is_primary`
    if (hostname) await q`update domains set is_primary = true where store_id = ${storeId} and hostname = ${hostname} and status = 'active'`
  })
  forgetHosts()
}
/** A host answers only for domains that were added to the project there. On Vercel the platform can do that itself (VERCEL_API_TOKEN), otherwise it is done by hand. Until the host answers, the store keeps its address, or shoppers would be sent to a page that does not exist. */
export const WHERE = env.host === 'vercel' ? 'Vercel, under Domains' : 'Netlify, under Domain management'
export const SWITCH_ON = 'Your records are right. We still have to switch the domain on, which can take a day.'
const answers = (h: string) => fetch(`https://${h}/api/health`, { redirect: 'manual', signal: AbortSignal.timeout(8000) }).then(async (r) => r.ok && (await r.json()).ok === true).catch(() => false)
export async function checkDomain(hostname: string): Promise<Domain | null> {
  const [d] = (await db`select * from domains where hostname = ${hostname}`) as unknown as [Domain?]
  if (!d) return null
  const wrong: string[] = []
  if (!env.skipDnsCheck) {
    const txt = await dns.resolveTxt(`_storely.${d.hostname}`).then((r) => r.map((x) => x.join('').trim()), () => null)
    if (!txt) wrong.push('The TXT record is not there yet.')
    else if (!txt.includes(d.verify_token)) wrong.push('The TXT record has a different value.')
    const names = await dns.resolveCname(d.hostname).then((r) => r.map((x) => x.toLowerCase().replace(/\.$/, '')), () => [] as string[]), ips = await dns.resolve4(d.hostname).catch(() => [] as string[])
    const target = names.includes(env.cnameTarget) || (!!env.serverIp && ips.includes(env.serverIp)) || (env.host === 'vercel' && names.some((n) => n.endsWith('.vercel-dns.com') || /\.vercel-dns-\d+\.com$/.test(n)))
    if (!target) wrong.push(names.length || ips.length ? `The domain points to ${[...names, ...ips].slice(0, 2).join(', ')} instead of us.` : 'The domain does not point to us yet.')
    if (!wrong.length && env.host && !(await answers(d.hostname))) wrong.push(vercel ? 'Your records are right. The secure connection is being made, which takes a few minutes.' : SWITCH_ON)
  }
  const ok = !wrong.length
  const [r] = await db`update domains set status = ${ok ? 'active' : 'pending'}, last_error = ${wrong.join(' ') || null}, checked_at = now(), verified_at = case when ${ok} then coalesce(verified_at, now()) end,
      is_primary = case when ${ok} then is_primary or not exists (select 1 from domains x where x.store_id = domains.store_id and x.is_primary) else false end where hostname = ${hostname} returning *`
  forgetHosts()
  return r as unknown as Domain
}
/** Caddy asks this before getting a certificate, so nobody can make the server request thousands of them. */
export async function tlsAllowed(host: string, resolve: (h: string) => Promise<HostHit>) {
  const h = normalHost(host), root = new URL(env.appUrl).hostname
  return h === root || h === env.platformDomain || h === `www.${env.platformDomain}` || h === env.cnameTarget || !!(await resolve(h))
}
