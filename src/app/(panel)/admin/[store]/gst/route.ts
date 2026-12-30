import { toCsv } from '#core/catalog.ts'
import { tenant } from '#core/db.ts'
import { gstMonth } from '#core/gst.ts'
import { audit } from '#core/stores.ts'
import { need } from '#web/session.ts'

/** One month of sales, ready for the GST return or the accountant. */
export async function GET(req: Request, { params }: { params: Promise<{ store: string }> }) {
  const s = await need((await params).store, 'analytics'), month = new URL(req.url).searchParams.get('month') ?? ''
  if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(month)) return new Response('Pick a month.', { status: 400 })
  const r = await tenant(s.store.id, async (q) => { await audit(q, s.store.id, s.user.name, 'exported', 'GST report', month); return gstMonth(q, s.store, month) }), p = (n: number) => (n / 100).toFixed(2), tax = (x: typeof r.total) => [p(x.taxable), p(x.igst), p(x.cgst), p(x.sgst)]
  const csv = toCsv([`${s.store.legal_name || s.store.name}, GSTIN ${s.store.gstin ?? 'not set'}, sales in ${month}`], [
    [], ['Sales by state and rate'], ['State', 'State code', 'Rate %', 'Taxable value', 'IGST', 'CGST', 'SGST or UTGST'], ...r.states.map((x) => [x.state || 'Not known', x.code, x.bps / 100, ...tax(x)]), ['Total', '', '', ...tax(r.total)],
    [], ['Sales by HSN code'], ['HSN', 'Rate %', 'Pieces', 'Taxable value', 'IGST', 'CGST', 'SGST or UTGST'], ...r.hsn.map((x) => [x.hsn || 'Not set', x.bps / 100, x.qty || '', ...tax(x)]),
    [], ['Cancelled orders and returned pieces are left out. Refunds given without a return are not taken off.'],
  ])
  return new Response(csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${s.store.slug}-gst-${month}.csv"` } })
}
