import { db } from '#core/db.ts'
import { date, moneyRound, plural } from '#core/format.ts'
import type { PlanCoupon } from '#core/platform.ts'
import type { Plan } from '#core/types.ts'
import { dropCoupon, putCoupon } from '#admin/actions/platform.ts'
import { CouponForm } from '#admin/ops-forms.tsx'
import { Do } from '#ui/client.tsx'
import { Badge, Head, None } from '#ui/kit.tsx'
import { ops } from '#web/session.ts'
export const metadata = { title: 'Coupons for plans' }
export default async function Coupons() {
  await ops()
  const [rows, plans] = await Promise.all([db<(PlanCoupon & { off: number; stores: number })[]>`select c.*, coalesce(p.off, 0)::bigint as off, coalesce(p.stores, 0) as stores from plan_coupons c left join lateral (select sum(off) as off, count(distinct store_id)::int as stores from plan_payments where coupon = c.code and status = 'paid') p on true order by c.active desc, c.created_at desc`, db<Plan[]>`select id, name from plans order by position`]), P = plans.map((p) => [p.id, p.name] as const), over = (c: PlanCoupon) => !c.active || (c.ends_at && c.ends_at < new Date()) || (c.usage_limit != null && c.used >= c.usage_limit)
  return <div className="main slim"><Head title="Coupons for plans" sub="Money off when a store pays for its plan" back={['Plans', '/ops/plans']}><CouponForm action={putCoupon.bind(null, null)} plans={P} /></Head><section className="panel">{rows.length ? <ul style={{ padding: '.25rem 1.1rem' }}>{rows.map((c) => <li key={c.code} className="line acts"><div><b className="strong">{c.code}</b> <Badge tone={over(c) ? '' : 'good'}>{over(c) ? 'Off' : 'Works'}</Badge><p>{c.off_bps / 100}% off {c.times === 1 ? 'the first payment' : `${plural(c.times, 'payment')}`}{c.period && `, ${c.period === 'year' ? 'yearly' : 'monthly'} only`}{c.plans.length > 0 && `, for ${c.plans.map((p) => plans.find((x) => x.id === p)?.name ?? p).join(' and ')}`}</p><p className="mute small">{[c.title, c.used ? `Used ${plural(c.used, 'time')} by ${plural(c.stores, 'store')}, ${moneyRound(Number(c.off))} given` : 'Not used yet', c.usage_limit && `up to ${plural(c.usage_limit, 'time')}`, c.ends_at && `until ${date(c.ends_at)}`].filter(Boolean).join('. ')}.</p></div><span className="rowx nowr" style={{ '--gap': '.35rem' } as any}><CouponForm action={putCoupon.bind(null, c.code)} plans={P} coupon={c} />{!c.used && <Do action={dropCoupon.bind(null, c.code)} className="b sm bare" confirm={`Remove ${c.code}?`}>Remove</Do>}</span></li>)}</ul> : <None icon="tag" title="No coupons yet">Give an agency, an event or a first-time customer a code to type when they choose a plan.</None>}</section></div>
}
