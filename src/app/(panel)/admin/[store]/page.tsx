import Link from 'next/link'
import { dashboard, type Range } from '#core/analytics.ts'
import { read } from '#core/db.ts'
import { count, moneyRound, moneyShort, plural } from '#core/format.ts'
import { Trend } from '#ui/client.tsx'
import { Icon, type IconName } from '#ui/icon.tsx'
import { Bars, Delta, Head, Panel, Segs, Thumb } from '#ui/kit.tsx'
import { staff } from '#web/session.ts'

type P = { params: Promise<{ store: string }>; searchParams: Promise<{ days?: string; no?: string }> }
export default async function Home({ params, searchParams }: P) {
  const s = await staff((await params).store), sp = await searchParams, days = ([1, 7, 30, 90].includes(Number(sp.days)) ? Number(sp.days) : 30) as Range, base = `/admin/${s.store.slug}`, id = s.store.id
  const [d, [[x]]] = await Promise.all([dashboard(id, days, s.store.timezone), read(id, (q) => [q`select exists (select 1 from products where store_id = ${id} and status = 'active') as product, exists (select 1 from integrations where store_id = ${id} and kind = 'payment' and enabled and provider <> 'cod') as pay,
    exists (select 1 from outlets where store_id = ${id} and address ->> 'line1' is not null) as address, exists (select 1 from domains where store_id = ${id} and status = 'active') as domain, exists (select 1 from orders where store_id = ${id}) as sold, (select count(*)::int from order_events e where e.store_id = ${id} and e.kind = 'attention' and e.created_at > now() - interval '3 days') as attention, (select count(*)::int from returns where store_id = ${id} and status in ('asked', 'received')) as back, (select count(*)::int from reviews where store_id = ${id} and status = 'waiting') as words`])])
  const todo: [boolean, string, string, string][] = [[x!.product, 'Add your first product', 'A photo, a price and how many you have.', '/products/new'], [x!.address, 'Add your shop address', 'Used for delivery, invoices and Google.', '/shops'], [x!.pay, 'Set up online payments', 'Razorpay, Cashfree, PayU, Stripe or your UPI ID.', '/payments'], [!!s.store.logo || s.store.theme.sections.some((c) => c.type === 'hero' && c.image), 'Make it look like your brand', 'Colours, fonts, logo and banner.', '/theme'], [x!.domain, 'Use your own web address', 'Such as www.yourbrand.com.', '/domains']]
  const left = todo.filter(([ok]) => !ok), f = d.funnel, pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : ''), aov = d.now.orders ? Math.round(d.now.sales / d.now.orders) : 0, aovPrev = d.prev.orders ? Math.round(Number(d.prev.sales) / d.prev.orders) : 0
  const jobs: [string, number, IconName, string, string][] = [['new', d.open.new ?? 0, 'bell', 'to accept', '/orders?tab=new'], ['confirmed', d.open.confirmed ?? 0, 'box', 'to pack', '/orders?tab=pack'], ['packed', d.open.packed ?? 0, 'truck', 'ready to send', '/orders?tab=pack'], ['attention', x!.attention, 'alert', 'need attention', '/orders?tab=attention'], ['back', x!.back, 'return', x!.back === 1 ? 'return' : 'returns', '/returns'], ...(s.can('products') ? [['words', x!.words, 'star', x!.words === 1 ? 'review' : 'reviews', '/reviews?tab=waiting'] as [string, number, IconName, string, string]] : [])]
  return <div className="main">
    <Head title="Home" sub={d.live ? `${plural(d.live, 'person', 'people')} in your store right now` : 'Nobody is in your store this minute'} />
    {sp.no && <p className="note warn" style={{ marginBottom: '1rem' }}>Your role does not open that page. Ask the store owner if you need it.</p>}
    <div className="stack">
      {left.length > 0 && !(x!.sold && left.length < 2) && <Panel title={`Finish setting up: ${todo.length - left.length} of ${todo.length} done`} flush><ul style={{ padding: '.5rem 1.1rem' }}>{left.slice(0, 3).map(([, t, h, p]) => <li key={t}><Link href={base + p} className="line" style={{ gridTemplateColumns: '1fr auto' }}><span><b className="strong">{t}</b><br /><span className="mute">{h}</span></span><Icon n="chevron" size={20} /></Link></li>)}</ul></Panel>}
      {s.can('orders') && jobs.some(([, n]) => n > 0) && <section className="panel todo">{jobs.filter(([, n], i) => i < 3 || n > 0).map(([k, n, i, l, h]) => <Link key={k} href={base + h} className="rowx nowr" style={{ '--gap': '.8rem' } as any}><Icon n={i} size={26} className={n && (k === 'new' || k === 'attention') ? 'warn' : 'mute'} /><span className="fig"><b>{count(n)}</b><span>{l}</span></span></Link>)}</section>}
      <section className="panel"><Segs at={String(days)} items={[['1', 'Today', `${base}?days=1`], ['7', '7 days', `${base}?days=7`], ['30', '30 days', base], ['90', '90 days', `${base}?days=90`]]} />
        <Trend days={d.series.map((p) => p.day)} series={[
          { key: 'sales', label: 'Sales', money: true, total: d.now.sales >= 1e7 ? moneyShort(d.now.sales) : moneyRound(d.now.sales), delta: <Delta now={d.now.sales} prev={Number(d.prev.sales)} days={days} />, values: d.series.map((p) => p.sales) },
          { key: 'orders', label: 'Orders', total: count(d.now.orders), delta: <Delta now={d.now.orders} prev={d.prev.orders} days={days} />, values: d.series.map((p) => p.orders) },
          { key: 'aov', label: 'Average order', money: true, total: moneyRound(aov), delta: <Delta now={aov} prev={aovPrev} days={days} />, values: d.series.map((p) => (p.orders ? Math.round(p.sales / p.orders) : 0)) },
          { key: 'visitors', label: 'Visitors', total: count(d.now.visitors), delta: <Delta now={d.now.visitors} prev={d.prev.visitors} days={days} />, values: d.series.map((p) => p.visitors) }]} /></section>
      <div className="mason">
        <Panel title="From visit to order"><Bars empty="Visits will show up here once people open your store." format={count} rows={[{ label: 'Visited the store', n: f.visitors }, { label: 'Added to bag', n: f.cart, note: pct(f.cart, f.visitors) }, { label: 'Started checkout', n: f.checkout, note: pct(f.checkout, f.visitors) }, { label: 'Ordered', n: f.orders, note: pct(f.orders, f.visitors) }].filter((r) => f.visitors || r.n)} /></Panel>
        <Panel title="Where visitors come from"><Bars empty="Share your store link to get your first visitors." format={count} rows={d.sources.map((r) => ({ label: r.key, n: r.n, note: pct(r.n, d.sources.reduce((a, b) => a + b.n, 0)) }))} /></Panel>
        <Panel title="Best sellers" action={<Link className="link" href={`${base}/products`}>All products</Link>}>{d.top.length ? <ul>{d.top.slice(0, 5).map((t) => <li key={t.id}><Link className="line" href={`${base}/products/${t.id}`}><Thumb src={t.image} /><span className="strong">{t.title}</span><span className="strong">{moneyRound(Number(t.sales))}</span><span className="mute">{plural(t.units, 'piece')} sold</span></Link></li>)}</ul> : <p className="mute">Your best sellers will be listed here after your first orders.</p>}</Panel>
        <Panel title="Running low" action={<Link className="link" href={`${base}/stock?low=1`}>Update stock</Link>}>{d.low.length ? <ul>{d.low.map((p) => <li key={p.id}><Link className="line" href={`${base}/products/${p.id}`} style={{ gridTemplateColumns: '1fr auto' }}><span>{p.title}</span><span className={p.stock ? 'warn strong' : 'bad strong'}>{p.stock ? `${p.stock} left` : 'Sold out'}</span></Link></li>)}</ul> : <p className="mute">Everything is well stocked.</p>}</Panel>
      </div>
    </div></div>
}
