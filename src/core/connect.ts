import { open, seal } from './crypto.ts'
import { json, mustNotHold, type Q } from './db.ts'

export type Kind = 'payment' | 'courier' | 'whatsapp'
export type Conn = { storeId: number; kind: Kind; provider: string; enabled: boolean; live: boolean; keys: Record<string, string>; settings: Record<string, any> }
const aad = (storeId: number, kind: Kind, provider: string) => `${storeId}:${kind}:${provider}`

export async function getConn(q: Q, storeId: number, kind: Kind, provider: string): Promise<Conn | null> {
  const [r] = await q`select * from integrations where store_id = ${storeId} and kind = ${kind} and provider = ${provider}`
  return r ? { storeId, kind, provider, enabled: r.enabled, live: r.live, keys: open(r.secrets, aad(storeId, kind, provider)) ?? {}, settings: r.settings } : null
}
/** Blank key fields keep their saved value, so the form never has to show a secret again. */
export async function saveConn(q: Q, storeId: number, kind: Kind, provider: string, v: { enabled: boolean; live: boolean; keys?: Record<string, string>; settings: Record<string, unknown> }) {
  const old = await getConn(q, storeId, kind, provider)
  const keys = { ...old?.keys }
  for (const [k, x] of Object.entries(v.keys ?? {})) if (x.trim()) keys[k] = x.trim()
  const sealed = Object.keys(keys).length ? seal(keys, aad(storeId, kind, provider)) : null
  await q`insert into integrations (store_id, kind, provider, enabled, live, secrets, settings) values (${storeId}, ${kind}, ${provider}, ${v.enabled}, ${v.live}, ${sealed}, ${json(v.settings)})
    on conflict (store_id, kind, provider) do update set enabled = excluded.enabled, live = excluded.live, secrets = excluded.secrets, settings = excluded.settings, updated_at = now()`
}
export const disconnect = (q: Q, storeId: number, kind: Kind, provider: string) => q`delete from integrations where store_id = ${storeId} and kind = ${kind} and provider = ${provider}`

/** fetch with a timeout and the provider's own error text. `unsure` on the error means we cannot know whether they acted on it. */
export async function api<T = any>(url: string, o: { method?: string; headers?: Record<string, string>; body?: unknown; form?: Record<string, string>; timeout?: number; error?: (d: any) => string | undefined } = {}): Promise<T> {
  mustNotHold('Waiting for another server')
  const host = new URL(url).hostname, r = await fetch(url, {
    method: o.method ?? (o.body || o.form ? 'POST' : 'GET'), signal: AbortSignal.timeout(o.timeout ?? 15_000),
    headers: { Accept: 'application/json', ...(o.body ? { 'Content-Type': 'application/json' } : o.form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}), ...o.headers },
    body: o.body ? JSON.stringify(o.body) : o.form ? new URLSearchParams(o.form).toString() : undefined,
  }).catch((e) => { throw Object.assign(new Error(`${host} did not answer${e?.name === 'TimeoutError' ? ' in time' : ''}.`), { unsure: true }) })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(new Error(o.error?.(d) || `${host} answered with an error (${r.status}).`), { unsure: r.status >= 500 })
  return d as T
}
