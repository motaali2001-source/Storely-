import { invoiceNo, planTax, type PlanPayment } from '#core/billing.ts'
import { toCsv } from '#core/catalog.ts'
import { db } from '#core/db.ts'
import { ops } from '#web/session.ts'

/** Every plan invoice of one month, for the platform's own GST return. */
export async function GET(req: Request) {
  await ops()
  const month = new URL(req.url).searchParams.get('month') ?? '', p = (n: number) => (n / 100).toFixed(2)
  if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(month)) return new Response('Pick a month.', { status: 400 })
  const rows = await db<PlanPayment[]>`select * from plan_payments where status = 'paid' and invoice is not null and paid_at >= (${`${month}-01`}::date::timestamp at time zone 'Asia/Kolkata') and paid_at < ((${`${month}-01`}::date + interval '1 month') at time zone 'Asia/Kolkata') order by invoice_no`
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }), sum = { taxable: 0, IGST: 0, CGST: 0, SGST: 0, total: 0 }
  const lines = rows.map((r) => {
    const i = r.invoice!, t = planTax(r, i), part = (...names: string[]) => t.taxes.filter((x) => names.includes(x.name)).reduce((a, x) => a + x.amount, 0), v = { taxable: t.taxable, IGST: part('IGST'), CGST: part('CGST'), SGST: part('SGST', 'UTGST'), total: r.amount }
    for (const k of Object.keys(sum) as (keyof typeof sum)[]) sum[k] += v[k]
    return [invoiceNo(r.invoice_no), day.format(r.paid_at!), i.to.name, i.to.gstin, t.state, t.code, i.plan, i.sac, i.bps / 100, ...Object.values(v).map(p), r.gateway_payment_id]
  })
  const csv = toCsv(['Invoice', 'Date', 'Billed to', 'GSTIN', 'State', 'State code', 'Plan', 'SAC', 'Rate %', 'Taxable value', 'IGST', 'CGST', 'SGST or UTGST', 'Total', 'Paid by'], [...lines, ['Total', '', '', '', '', '', '', '', '', ...Object.values(sum).map(p), '']])
  return new Response(csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="plan-invoices-${month}.csv"` } })
}
