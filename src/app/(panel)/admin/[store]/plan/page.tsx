import { aiLeft } from '#core/assistant.ts'
import { billingReady, invoiceNo, type PlanPayment } from '#core/billing.ts'
import { aiReady } from '#core/claude.ts'
import { read } from '#core/db.ts'
import { env } from '#core/env.ts'
import { count, date, money } from '#core/format.ts'
import { planLines, plans, usage } from '#core/stores.ts'
import { PlanPicker } from '#admin/plan-picker.tsx'
import { Badge, Head, Panel } from '#ui/kit.tsx'
import { need } from '#web/session.ts'
export const metadata = { title: 'Plan and billing' }
export default async function PlanPage({ params }: { params: Promise<{ store: string }> }) {
  const s = await need((await params).store, 'staff'), id = s.store.id
  const [all, u, ai, [paid]] = await Promise.all([plans(), usage(s.store), aiLeft(s.store), read(id, (q) => [q<(PlanPayment & { plan: string })[]>`select pp.id, p.name as plan, pp.amount, pp.paid_at, pp.gateway_payment_id, pp.invoice_no, pp.invoice, pp.coupon, pp.off from plan_payments pp join plans p on p.id = pp.plan_id where pp.store_id = ${id} and pp.status = 'paid' order by pp.id desc limit 24`])])
  const bar = (l: string, n: number, max: number | null) => <li><span>{l}</span><span className="right"><b className="strong">{count(n)}</b><span className="mute">{max == null ? ', no limit' : ` of ${count(max)}`}</span></span>{max != null && <span className="bar" aria-hidden><i style={{ width: `${Math.min(100, (n / max) * 100)}%`, background: n >= max ? 'var(--bad)' : undefined }} /></span>}</li>
  return <div className="main"><Head title="Plan and billing" /><div className="stack">
    <Panel><div className="rowx apart" style={{ alignItems: 'start', '--gap': '2rem' } as any}><div><h2>{u.plan.name} {u.trialDaysLeft != null ? <Badge tone={u.trialDaysLeft > 3 ? 'info' : 'warn'}>Free trial, {u.trialDaysLeft} days left</Badge> : u.locked ? <Badge tone="bad">Ended</Badge> : null}</h2><p className="mute" style={{ paddingTop: '.3rem' }}>{s.store.renews_at ? `Paid until ${date(s.store.renews_at)}` : s.store.trial_ends_at ? `Trial ends ${date(s.store.trial_ends_at)}` : 'No end date'}. {u.locked && 'Your store stays open to shoppers, but you need a plan to make changes.'}</p></div><ul className="bars" style={{ flex: '1 1 16rem', maxWidth: '26rem' }}>{bar('Products', u.products, u.plan.product_limit)}{bar('Staff', u.staff, u.plan.staff_limit)}{bar('Shops', u.outlets, u.plan.outlet_limit)}{aiReady() && ai.limit !== 0 && bar('Assistant answers this month', ai.used, ai.limit)}</ul></div></Panel>
    {!billingReady() && <p className="note">Online billing is not switched on for this platform yet. Write to {env.supportEmail} to change your plan.</p>}
    <PlanPicker slug={s.store.slug} at={s.store.renews_at ? s.store.plan_id : null} canPay={billingReady()} gst={!!env.company.gstin} plans={all.map((p) => ({ id: p.id, name: p.name, blurb: p.blurb, price: p.price, yearly: p.yearly, features: planLines(p, aiReady()) }))} />
    {paid.length > 0 && <Panel title="Invoices" flush><div className="tw" style={{ paddingTop: '.4rem' }}><table className="tbl"><tbody>{paid.map((p) => <tr key={p.id}><td><a className="link" href={`/admin-print/${s.store.slug}/plan/${p.id}`} target="_blank">{invoiceNo(p.invoice_no)}</a></td><td>{date(p.paid_at!)}</td><td>{p.plan}{p.invoice && <span className="mute">, {date(p.invoice.starts)} to {date(p.invoice.ends)}</span>}</td><td className="mute xs">{p.gateway_payment_id}</td><td className="num strong">{money(p.amount)}{p.off > 0 && <div className="mute small">{money(p.off)} off with {p.coupon}</div>}</td></tr>)}</tbody></table></div></Panel>}</div></div>
}
