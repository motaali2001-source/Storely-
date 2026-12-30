import Link from 'next/link'
import { tenant } from '#core/db.ts'
import { tillList, tillNow } from '#core/desk.ts'
import { ago, money, moneyRound, plural } from '#core/format.ts'
import { primaryDomain, storeUrl } from '#core/stores.ts'
import type { Outlet } from '#core/types.ts'
import { tillDrawer, tillQuote, tillSell } from '#admin/actions/till.ts'
import { Drawer, DrawerLog } from '#admin/drawer.tsx'
import { Till } from '#admin/till.tsx'
import { Head, None, Panel, Segs } from '#ui/kit.tsx'
import { quickPicks, tillShop } from '#web/counter.ts'
import { need } from '#web/session.ts'
export const metadata = { title: 'Counter' }
type Sale = { id: number; number: number; name: string; phone: string; total: number; created_at: Date; staff: string | null; n: number }
export default async function Counter({ params, searchParams }: { params: Promise<{ store: string }>; searchParams: Promise<{ shop?: string }> }) {
  const s = await need((await params).store, 'orders'), id = s.store.id, slug = s.store.slug, sp = await searchParams
  const shops = await tenant(id, (q) => q<Outlet[]>`select * from outlets where store_id = ${id} and active order by kind = 'partner', position, id`), shop = shops.find((o) => o.id === Number(sp.shop)) ?? shops[0]
  if (!shop) return <div className="main slim"><Head title="Counter" /><section className="panel"><None icon="store" title="Add a shop first" action={s.can('delivery') && <Link className="b pri" href={`/admin/${slug}/shops`}>Shops</Link>}>A counter belongs to a shop, so the stock is counted in the right place.</None></section></div>
  const [{ now, tills, bills }, T, quick, domain] = await Promise.all([tenant(id, async (q) => ({ now: await tillNow(q, id, shop.id), tills: await tillList(q, id, null, 12), bills: await q<Sale[]>`select o.id, o.number, o.name, o.phone, o.total, o.created_at, o.staff, (select coalesce(sum(qty), 0)::int from order_items i where i.store_id = o.store_id and i.order_id = o.id) as n from orders o where o.store_id = ${id} and o.mode = 'counter' and o.created_at > now() - interval '7 days' and exists (select 1 from fulfilments f where f.store_id = o.store_id and f.order_id = o.id and f.outlet_id = ${shop.id}) order by o.created_at desc limit 8` })), tillShop(s.store, shop, true), quickPicks(id, shop), primaryDomain(id)])
  return <div className="main"><Head title="Counter" sub={`Bills made here count down the stock of ${shop.name}`} />{shops.length > 1 && <div className="panel" style={{ marginBottom: '1rem' }}><Segs at={String(shop.id)} items={shops.map((o, i) => [String(o.id), o.name, i ? `/admin/${slug}/till?shop=${o.id}` : `/admin/${slug}/till`])} /></div>}
    <div className="two"><Till key={shop.id} shop={T} store={s.store.name} quick={quick} find={`/admin/${slug}/variants?till=1&outlet=${shop.id}&q=`} bill={`${storeUrl(s.store, domain)}/o/`} print={`/admin-print/${slug}/bill/`} quote={tillQuote.bind(null, slug, shop.id)} sell={tillSell.bind(null, slug, shop.id)} />
      <div className="stack"><Panel title="Cash drawer"><Drawer now={now} act={tillDrawer.bind(null, slug, shop.id)} /></Panel>
        {bills.length > 0 && <Panel title="Latest bills"><ul>{bills.map((b) => <li key={b.id}><Link className="line" href={`/admin/${slug}/orders/${b.number}`} style={{ gridTemplateColumns: '1fr auto' }}><span><b className="strong">{b.number}</b> {b.phone ? b.name : ''}<br /><span className="mute small">{plural(b.n, 'piece')}, {ago(b.created_at)}{b.staff && `, ${b.staff}`}</span></span><b className="strong">{money(b.total)}</b></Link></li>)}</ul></Panel>}
        {tills.some((t) => t.closed_at) && <Panel title="Drawer, earlier days" action={<span className="mute small">{moneyRound(tills.reduce((a, t) => a + (t.closed_at ? (t.counted ?? 0) - (t.expected ?? 0) : 0), 0))} difference in all</span>}><DrawerLog rows={tills} shop={shops.length > 1} /></Panel>}</div></div></div>
}
