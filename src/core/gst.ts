// What a GST invoice and the monthly return need, worked out from saved orders. Amounts in paise.
import type { Q } from './db.ts'
import { GST_CODE, stateFromPin } from './geo.ts'
import { taxInside } from './pricing.ts'
import type { Order, OrderItem, Store } from './types.ts'

type Seller = Pick<Store, 'gstin' | 'address'>
/** Union territories without their own assembly charge UTGST where a state would charge SGST. */
const UTGST = new Set(['04', '26', '31', '35', '38'])
export const sellerCode = (s: Seller) => s.gstin?.slice(0, 2) || GST_CODE[s.address.state ?? ''] || ''
/** Where the goods end up: the delivery address, or the shop itself when the buyer collects. */
export const placeOfSupply = (s: Seller, o: { address: { state?: string }; pincode: string | null; mode: string }) => (o.mode === 'pickup' || o.mode === 'counter' ? s.address.state : o.address.state || stateFromPin(o.pincode ?? '')) || s.address.state || ''
/** Same state: half central, half state tax. Another state: all of it is IGST. */
export function splitTax(tax: number, seller: string, buyer: string): { name: 'IGST' | 'CGST' | 'SGST' | 'UTGST'; amount: number }[] {
  if (seller && buyer && seller !== buyer) return [{ name: 'IGST', amount: tax }]
  const half = Math.floor(tax / 2)
  return [{ name: 'CGST', amount: tax - half }, { name: UTGST.has(seller) ? 'UTGST' : 'SGST', amount: half }]
}

/** An invoice for what the customer kept. `adjust` is a refund or charge that no returned item explains. */
export function bill(s: Seller, o: Pick<Order, 'address' | 'pincode' | 'mode' | 'shipping' | 'cod_fee' | 'fee_bps' | 'total' | 'refunded'>, items: OrderItem[]) {
  const lines = items.flatMap((i) => {
    const n = i.qty - i.returned, part = (v: number) => Math.round((v * n) / i.qty)
    return n > 0 ? [{ id: i.id, title: i.title, variant: i.variant, sku: i.sku, hsn: i.hsn, bps: i.tax_bps, qty: n, price: i.price, discount: part(i.discount), tax: part(i.tax), total: part(i.total), taxable: part(i.total) - part(i.tax) }] : []
  })
  const fees = lines.length ? o.shipping + o.cod_fee : 0, feeTax = taxInside(fees, o.fee_bps), sum = (k: 'tax' | 'total') => lines.reduce((a, l) => a + l[k], 0)
  const state = placeOfSupply(s, o), code = GST_CODE[state] ?? '', tax = sum('tax') + feeTax, gross = sum('total') + fees, due = o.total - o.refunded
  return { lines, fees, feeTax, tax, taxable: gross - tax, taxes: splitTax(tax, sellerCode(s), code), adjust: due - gross, due, state, code }
}

type Row = { state: string; code: string; bps: number; hsn: string; qty: number; taxable: number; igst: number; cgst: number; sgst: number }
/** One month of sales for the GST return: by state and rate, and by HSN code. Cancelled orders and returned pieces are left out. */
export async function gstMonth(q: Q, s: Seller & Pick<Store, 'id' | 'timezone'>, month: string): Promise<{ states: Row[]; hsn: Row[]; total: Row }> {
  const first = `${month}-01`, when = q`o.store_id = ${s.id} and o.status not in ('pending', 'cancelled') and o.mode <> 'digital' and o.created_at >= (${first}::date::timestamp at time zone ${s.timezone}) and o.created_at < ((${first}::date + interval '1 month') at time zone ${s.timezone})`
  const place = q`coalesce(o.address ->> 'state', '') as state, coalesce(left(o.pincode, 3), '') as pin, o.mode`
  const raw = await q<{ state: string; pin: string; mode: string; bps: number; hsn: string; qty: number; total: number; tax: number }[]>`select ${place}, i.tax_bps as bps, coalesce(i.hsn, '') as hsn, sum(i.qty - i.returned)::int as qty,
      sum(round(i.total::numeric * (i.qty - i.returned) / i.qty))::bigint as total, sum(round(i.tax::numeric * (i.qty - i.returned) / i.qty))::bigint as tax
      from orders o join order_items i on i.store_id = o.store_id and i.order_id = o.id where ${when} and i.returned < i.qty group by 1, 2, 3, 4, 5
    union all select ${place}, o.fee_bps, 'Delivery', 0, sum(o.shipping + o.cod_fee)::bigint, sum(o.shipping + o.cod_fee - round((o.shipping + o.cod_fee) * 10000.0 / (10000 + o.fee_bps)))::bigint
      from orders o where ${when} and o.shipping + o.cod_fee > 0 and exists (select 1 from order_items i where i.store_id = o.store_id and i.order_id = o.id and i.returned < i.qty) group by 1, 2, 3, 4`
  const mine = sellerCode(s), blank = (state: string, bps: number, hsn: string): Row => ({ state, code: GST_CODE[state] ?? '', bps, hsn, qty: 0, taxable: 0, igst: 0, cgst: 0, sgst: 0 })
  const states = new Map<string, Row>(), hsn = new Map<string, Row>(), total = blank('', 0, '')
  for (const r of raw) {
    const state = placeOfSupply(s, { address: { state: r.state }, pincode: r.pin, mode: r.mode }), parts = splitTax(Number(r.tax), mine, GST_CODE[state] ?? ''), get = (m: Map<string, Row>, k: string, make: () => Row) => m.get(k) ?? (m.set(k, make()), m.get(k)!)
    for (const x of [get(states, `${state}|${r.bps}`, () => blank(state, r.bps, '')), get(hsn, `${r.hsn}|${r.bps}`, () => blank('', r.bps, r.hsn)), total]) {
      x.qty += r.qty; x.taxable += Number(r.total) - Number(r.tax)
      for (const p of parts) x[p.name === 'IGST' ? 'igst' : p.name === 'CGST' ? 'cgst' : 'sgst'] += p.amount
    }
  }
  const by = (a: Row, b: Row) => b.taxable - a.taxable
  return { states: [...states.values()].sort(by), hsn: [...hsn.values()].sort(by), total }
}
