import { toCsv } from '#core/catalog.ts'
import { db } from '#core/db.ts'
import { monthly, stage, STAGE } from '#admin/ops.ts'
import { ops } from '#web/session.ts'
/** Every store with its owner, plan and sales, for your own sheets. */
export async function GET() {
  await ops()
  const rows = await db`select s.name, s.slug, ${stage(db)} as stage, p.name as plan, ${monthly(db)} as mrr, s.email, s.phone, s.created_at, coalesce(s.renews_at, s.trial_ends_at) as ends, r.name as partner, o.n, o.gmv, o.last from stores s join plans p on p.id = s.plan_id left join partners r on r.id = s.partner_id left join lateral (select count(*)::int as n, coalesce(sum(total - refunded), 0)::bigint as gmv, max(created_at) as last from orders where store_id = s.id and status not in ('pending', 'cancelled')) o on true order by s.id`
  const day = (d: Date | null) => (d ? new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 10) : '')
  return new Response(toCsv(['Store', 'Address', 'Stage', 'Plan', 'Pays a month', 'Email', 'Phone', 'Opened', 'Plan or trial ends', 'Partner', 'Orders', 'Sales', 'Last order'], rows.map((r) => [r.name, r.slug, STAGE[r.stage]!.label, r.plan, (Number(r.mrr) / 100).toFixed(2), r.email, r.phone, day(r.created_at), day(r.ends), r.partner, r.n, (Number(r.gmv) / 100).toFixed(2), day(r.last)])), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="stores.csv"' } })
}
