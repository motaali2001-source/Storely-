// Webhooks from payment gateways, WhatsApp and couriers. Each one proves who it is before anything changes.
import { getConn, type Kind } from '#core/connect.ts'
import { courierUpdate } from '#core/couriers.ts'
import { same } from '#core/crypto.ts'
import { tenant } from '#core/db.ts'
import { provider } from '#core/payments/index.ts'
import { storeById } from '#core/stores.ts'
import { receive, webhookOk } from '#core/whatsapp.ts'
import { kick } from '#web/action.ts'
import { purgeProducts } from '#web/cache.ts'
import { getStore } from '#web/data.ts'
import { settle } from '#web/pay.ts'

type C = { params: Promise<{ slug: string; provider: string }> }
/** Shiprocket refuses webhook addresses containing "sr" or "kr", which many shop names do, so the store may also be given as ~id. */
const load = async (slug: string, kind: Kind, code: string) => { const s = /^~\d+$/.test(slug) ? await storeById(Number(slug.slice(1))) : await getStore(slug); return { s, conn: s && (await tenant(s.id, (q) => getConn(q, s.id, kind, code))) } }
export async function POST(req: Request, { params }: C) {
  const { slug, provider: code } = await params, raw = await req.text()
  if (raw.length > 500_000) return new Response('Too large', { status: 413 })
  if (code === 'whatsapp') {
    const { s, conn } = await load(slug, 'whatsapp', 'meta')
    if (!s || !conn || !webhookOk(conn, raw, req.headers.get('x-hub-signature-256'))) return new Response('Refused', { status: 401 })
    await tenant(s.id, (q) => receive(q, s.id, JSON.parse(raw)))
    return new Response('ok')
  }
  if (code === 'courier') {
    const { s, conn } = await load(slug, 'courier', 'shiprocket')
    if (!s || !conn || !same(conn.settings.hookToken, req.headers.get('x-api-key'))) return new Response('Refused', { status: 401 })
    const b = JSON.parse(raw); purgeProducts(s.id, await courierUpdate(s.id, String(b.awb ?? ''), b.current_status ?? b.shipment_status, String(b.scans?.at(-1)?.location ?? ''))); kick()
    return new Response('ok')
  }
  const p = provider(code), { s, conn } = await load(slug, 'payment', code)
  if (!p || !s || !conn) return new Response('Not found', { status: 404 })
  let r
  try { r = p.webhook({ raw, headers: req.headers, conn }) } catch { return new Response('Refused', { status: 401 }) }
  if (r) { await settle(s.id, code, r); kick() }
  return new Response('ok')
}
/** Meta's one-time check when the webhook address is saved. */
export async function GET(req: Request, { params }: C) {
  const { slug, provider: code } = await params, q = new URL(req.url).searchParams
  if (code !== 'whatsapp') return new Response('Not found', { status: 404 })
  const { conn } = await load(slug, 'whatsapp', 'meta')
  return q.get('hub.mode') === 'subscribe' && same(conn?.settings.verifyToken, q.get('hub.verify_token')) ? new Response(q.get('hub.challenge')) : new Response('Refused', { status: 403 })
}
