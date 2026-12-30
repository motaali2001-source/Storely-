// Shiprocket: one account that books Delhivery, Blue Dart, Xpressbees, DTDC, Ekart and more.
import { api, getConn, type Conn } from './connect.ts'
import { read, tenant, UserError } from './db.ts'
import { phone10 } from './format.ts'
import { advance, event, fullOrder } from './orders.ts'
import type { Fulfilment, FulfilmentStatus, Store } from './types.ts'

const BASE = process.env.SHIPROCKET_API_URL || 'https://apiv2.shiprocket.in/v1/external'
const tokens = new Map<number, { t: string; exp: number }>()
const srError = (d: any) => d?.message || (d?.errors && Object.values(d.errors).flat().join(' '))

async function login(c: Conn, force = false) {
  const hit = tokens.get(c.storeId)
  if (hit && !force && hit.exp > Date.now()) return hit.t
  const r = await api<{ token: string }>(`${BASE}/auth/login`, { body: { email: c.keys.email, password: c.keys.password }, error: srError })
  tokens.set(c.storeId, { t: r.token, exp: Date.now() + 8 * 864e5 })
  return r.token
}
async function call<T = any>(c: Conn, path: string, body?: unknown): Promise<T> {
  const go = async (force: boolean) => api<T>(BASE + path, { headers: { Authorization: `Bearer ${await login(c, force)}` }, body, error: srError, timeout: 20_000 })
  try { return await go(false) } catch (e: any) { if (/\(401\)|unauthori|token/i.test(e.message)) return go(true); throw e }
}
export const testShiprocket = (c: Conn) => login(c, true)

/** Courier wording → our parcel status. Order matters: "undelivered" contains "delivered". */
export function courierStatus(text: unknown): FulfilmentStatus | null {
  const s = String(text ?? '').toLowerCase()
  if (/\brto\b|return(ed)? to (origin|seller)/.test(s)) return 'returned'
  if (/undelivered|not delivered|failed|exception|\bndr\b|lost|damaged/.test(s)) return 'failed'
  if (/\bdelivered/.test(s)) return 'delivered'
  if (/out for|transit|shipped|dispatch|reached|arrived|hub|picked/.test(s)) return 'picked'
  return null
}

export async function bookShiprocket(store: Store, number: number, parcelId: number, box: { kg?: number; l?: number; b?: number; h?: number }, actor: string) {
  const { conn, o } = await tenant(store.id, async (q) => ({ conn: await getConn(q, store.id, 'courier', 'shiprocket'), o: await fullOrder(q, store.id, { number }) }))
  if (!conn?.enabled) throw new UserError('Connect Shiprocket first, under Delivery.')
  const f = o?.parcels.find((p) => p.id === parcelId)
  if (!o || !f) throw new UserError('Parcel not found.')
  const items = o.items.filter((i) => i.fulfilment_id === f.id), [first, ...rest] = o.name.split(' ')
  const share = items.reduce((a, i) => a + i.total, 0), a = o.address, s = conn.settings
  const made = f.provider_ref ? { shipment_id: f.provider_ref } : await call(conn, '/orders/create/adhoc', {
    order_id: `${store.slug}-${o.number}-${f.id}`, order_date: new Date(o.created_at.getTime() + 330 * 60000).toISOString().slice(0, 16).replace('T', ' '), pickup_location: s.pickup || 'Primary',
    billing_customer_name: first, billing_last_name: rest.join(' ') || '.', billing_address: a.line1, billing_address_2: [a.line2, a.landmark].filter(Boolean).join(', '), billing_city: a.city, billing_pincode: a.pincode, billing_state: a.state, billing_country: 'India', billing_email: o.email ?? store.email ?? '', billing_phone: phone10(o.phone), shipping_is_billing: true,
    order_items: items.map((i) => ({ name: [i.title, i.variant].filter(Boolean).join(' '), sku: i.sku || `V${i.variant_id}`, units: i.qty, selling_price: i.price / 100, hsn: i.hsn ?? undefined })),
    payment_method: o.payment_status === 'paid' ? 'Prepaid' : 'COD', shipping_charges: o.shipping / 100, transaction_charges: o.cod_fee / 100, total_discount: items.reduce((x, i) => x + i.discount, 0) / 100, sub_total: share / 100,
    length: box.l || s.length || 25, breadth: box.b || s.breadth || 20, height: box.h || s.height || 5, weight: Math.max(0.05, box.kg || s.weight || 0.5),
  })
  if (!made.shipment_id) throw new UserError(srError(made) || 'Shiprocket did not accept the order.')
  await tenant(store.id, (q) => q`update fulfilments set provider = 'shiprocket', provider_ref = ${String(made.shipment_id)} where store_id = ${store.id} and id = ${f.id}`)
  const awb = await call(conn, '/courier/assign/awb', { shipment_id: Number(made.shipment_id) }), d = awb.response?.data ?? {}
  if (!d.awb_code) throw new UserError(d.awb_assign_error || srError(awb) || 'Shiprocket could not assign a courier. Check your wallet balance and pickup address.')
  const [label] = await Promise.all([call(conn, '/courier/generate/label', { shipment_id: [Number(made.shipment_id)] }).catch(() => ({})), call(conn, '/courier/generate/pickup', { shipment_id: [Number(made.shipment_id)] }).catch(() => ({}))])
  await tenant(store.id, async (q) => {
    await q`update fulfilments set status = 'packed', packed_at = coalesce(packed_at, now()), awb = ${d.awb_code}, courier = ${d.courier_name ?? 'Shiprocket'}, tracking_url = ${`https://shiprocket.co/tracking/${d.awb_code}`}, label_url = ${label.label_url ?? null}, updated_at = now() where store_id = ${store.id} and id = ${f.id}`
    await q`update orders set status = 'packed', updated_at = now() where store_id = ${store.id} and id = ${o.id} and status in ('new', 'confirmed')`
    await event(q, store.id, o.id, 'parcel', `Booked with ${d.courier_name ?? 'Shiprocket'}. Tracking number ${d.awb_code}. Pickup requested.`, actor)
  })
}

export async function courierUpdate(storeId: number, awb: string, status: unknown, note: string) {
  const to = courierStatus(status)
  const [[f]] = await read(storeId, (q) => [q<Fulfilment[]>`select * from fulfilments where store_id = ${storeId} and awb = ${awb}`])
  if (!f) return []
  await tenant(storeId, (q) => q`update fulfilments set synced_at = now() where store_id = ${storeId} and id = ${f.id}`)
  if (!to || to === f.status || ['delivered', 'returned', 'cancelled'].includes(f.status)) return []
  if (to !== 'picked' && ['packed', 'accepted', 'new'].includes(f.status)) await advance(storeId, f.id, 'picked', 'courier', { skipOtp: true })
  return (await advance(storeId, f.id, to, 'courier', { skipOtp: true, note })).productIds
}
export async function syncCourier(storeId: number, awb: string) {
  const conn = await tenant(storeId, (q) => getConn(q, storeId, 'courier', 'shiprocket'))
  if (!conn?.enabled) return []
  const d = await call(conn, `/courier/track/awb/${encodeURIComponent(awb)}`), t = d.tracking_data ?? {}
  return courierUpdate(storeId, awb, t.shipment_track?.[0]?.current_status, t.shipment_track_activities?.[0]?.location ?? '')
}
