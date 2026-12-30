import { notFound } from 'next/navigation'
import { PrintButton } from '#admin/print.tsx'
import { invoiceNo, planTax, type Party, type PlanPayment } from '#core/billing.ts'
import { read } from '#core/db.ts'
import { date, money, phoneShow } from '#core/format.ts'
import { need } from '#web/session.ts'

type P = { params: Promise<{ store: string; id: string }> }
export const metadata = { title: 'Plan invoice' }
/** What a brand paid the platform. Everything on it comes from the copy saved on the day of payment. */
export default async function PlanInvoicePage({ params }: P) {
  const { store: slug, id } = await params, { store } = await need(slug, 'staff')
  const [[p]] = await read(store.id, (q) => [q<PlanPayment[]>`select * from plan_payments where store_id = ${store.id} and id = ${Number(id) || 0} and status = 'paid'`])
  if (!p?.invoice) notFound()
  const i = p.invoice, t = planTax(p, i), Who = ({ x }: { x: Party }) => <>{x.address && <p>{[x.address, x.address.includes(x.state) ? '' : x.state].filter(Boolean).join(', ')}</p>}{x.gstin && <p>GSTIN {x.gstin}</p>}{x.phone && <p>{phoneShow(x.phone)}</p>}{x.email && <p>{x.email}</p>}</>
  return <main className="bill"><p className="noprint right"><PrintButton /></p>
    <header><div><h1>{i.from.name}</h1><Who x={i.from} /></div><div className="right"><h2>{i.bps ? 'Tax invoice' : 'Receipt'}</h2><p>{invoiceNo(p.invoice_no)}</p><p>{date(p.paid_at!)}</p></div></header>
    <section><div><b>Billed to</b><p>{i.to.name}</p><Who x={i.to} /></div>{i.bps > 0 && <div><b>Place of supply</b><p>{t.state}{t.code && ` (${t.code})`}</p><p>Tax payable on reverse charge: No</p></div>}</section>
    <div className="wide"><table><thead><tr><th>Service</th>{i.bps > 0 && <><th>SAC</th><th className="amt">Taxable value</th><th className="amt">GST</th></>}<th className="amt">Amount</th></tr></thead>
      <tbody><tr><td>{i.plan} plan<small>{date(i.starts)} to {date(i.ends)}</small></td>{i.bps > 0 && <><td>{i.sac}</td><td className="amt">{money(t.taxable)}</td><td className="amt">{money(t.tax)}<small>{i.bps / 100}%</small></td></>}<td className="amt">{money(p.amount)}</td></tr></tbody></table></div>
    <dl>{i.bps > 0 && <><dt>Taxable value</dt><dd>{money(t.taxable)}</dd>{t.taxes.map((x) => <div key={x.name}><dt>{x.name}</dt><dd>{money(x.amount)}</dd></div>)}</>}<dt className="sum">Total</dt><dd className="sum">{money(p.amount)}</dd><dt>Paid</dt><dd>{p.gateway_payment_id}</dd></dl>
    <footer><p>Thank you.</p>{i.bps > 0 && <p className="sign">For {i.from.name}<span>Authorised signatory</span></p>}</footer></main>
}
