import { notFound } from 'next/navigation'
import { getConn } from '#core/connect.ts'
import { tenant } from '#core/db.ts'
import { first, money, phonePretty, plural, time } from '#core/format.ts'
import { km } from '#core/geo.ts'
import { directions } from '#core/maps.ts'
import { creditFor, toCollect } from '#core/payouts.ts'
import { pushKey } from '#core/push.ts'
import { bestTrip, tripLink, type Stop } from '#core/trip.ts'
import type { Address, Order, OrderItem } from '#core/types.ts'
import { crewOut, riderCollected, riderPicked, riderPickedAll, riderTake } from '#crew/actions.ts'
import { CrewBell } from '#crew/forms.tsx'
import { Crew, riderTabs } from '#crew/frame.tsx'
import { rider } from '#crew/session.ts'
import { Bell, CrewDoor, DoorForm, FailForm, Toggle, Tracker } from '#crew/ui.tsx'
import { Do } from '#ui/client.tsx'
import { Icon } from '#ui/icon.tsx'
import { Badge, None } from '#ui/kit.tsx'
import { getStore, parseSite } from '#web/data.ts'

type P = { params: Promise<{ site: string }> }
export async function generateMetadata({ params }: P) { const { slug, base } = parseSite((await params).site); return { title: `${(await getStore(slug))?.name ?? ''} rider`, manifest: `${base}/rider/manifest.webmanifest` } }
type Shop = { id: number; name: string; phone: string | null; address: Address; lat: number | null; lng: number | null }
type Job = { id: number; status: string; rider_id: number | null; shop: Shop; o: Order; items: OrderItem[]; ids: number[] }
type Back = { id: number; status: string; fee: number; shop: Shop | null; o: Order; items: { title: string; variant: string; q: number }[] }
export default async function RiderHome({ params }: P) {
  const { slug, base } = parseSite((await params).site), s = await rider(slug)
  if (!s) { const store = await getStore(slug); if (!store) notFound(); return <CrewDoor slug={slug} kind="rider" name={store.name} /> }
  const id = s.store.id, me = s.me
  const { jobs, backs, upi } = await tenant(id, async (q) => {
    const shop = q`jsonb_build_object('id', x.id, 'name', x.name, 'phone', x.phone, 'address', x.address, 'lat', x.lat, 'lng', x.lng)`
    return { upi: await getConn(q, id, 'payment', 'upi'),
      jobs: await q<Job[]>`select f.id, f.status, f.rider_id, ${shop} as shop, to_jsonb(o) - 'find' as o, (select jsonb_agg(to_jsonb(i) order by i.id) from order_items i where i.store_id = f.store_id and i.order_id = f.order_id) as items, (select array_agg(z.id) from fulfilments z where z.store_id = f.store_id and z.order_id = f.order_id and z.status <> 'cancelled') as ids
        from fulfilments f join orders o on o.store_id = f.store_id and o.id = f.order_id join outlets x on x.store_id = f.store_id and x.id = f.outlet_id where f.store_id = ${id} and (f.rider_id = ${me.id} and f.status in ('new', 'accepted', 'packed', 'picked', 'failed') or ${me.online} and f.rider_id is null and f.status in ('accepted', 'packed') and o.mode = 'local') order by o.promise_at nulls last, f.id limit 40`,
      backs: await q<Back[]>`select r.id, r.status, r.rider_fee as fee, case when x.id is null then null else ${shop} end as shop, to_jsonb(o) - 'find' as o, (select jsonb_agg(jsonb_build_object('title', i.title, 'variant', i.variant, 'q', (e ->> 'q')::int)) from jsonb_array_elements(r.items) e join order_items i on i.store_id = r.store_id and i.id = (e ->> 'i')::bigint) as items
        from returns r join orders o on o.store_id = r.store_id and o.id = r.order_id left join outlets x on x.store_id = r.store_id and x.id = r.outlet_id where r.store_id = ${id} and r.rider_id = ${me.id} and r.status in ('approved', 'picked') order by r.id limit 20` }
  })
  const mine = jobs.filter((j) => j.rider_id === me.id), free = jobs.filter((j) => j.rider_id == null), bag = mine.filter((j) => j.status === 'picked'), fetch$ = mine.filter((j) => ['new', 'accepted', 'packed'].includes(j.status)), failed = mine.filter((j) => j.status === 'failed'), collect = backs.filter((r) => r.status === 'approved'), carry = backs.filter((r) => r.status === 'picked')
  const pay = upi?.enabled && upi.settings.upiId ? { id: upi.settings.upiId as string, name: s.store.name } : null, here = me.lat != null ? { lat: me.lat, lng: me.lng! } : null
  // Every place to go: shops, doors, and returns to collect. Then the shortest order that never delivers before it picks up.
  const shops = [...new Map(fetch$.map((j) => [j.shop.id, j.shop])).values()]
  const stops: Stop[] = [...shops.map((x) => ({ key: `s${x.id}`, lat: x.lat, lng: x.lng })), ...bag.map((j) => ({ key: `d${j.id}`, lat: j.o.lat, lng: j.o.lng })), ...fetch$.map((j) => ({ key: `d${j.id}`, lat: j.o.lat, lng: j.o.lng, after: `s${j.shop.id}` })), ...collect.map((r) => ({ key: `r${r.id}`, lat: r.o.lat, lng: r.o.lng }))]
  const trip = bestTrip(here, stops), at = (k: string) => stops.find((x) => x.key === k)!, map = tripLink(trip.order.map(at)), n = trip.order.length
  const far = (j: Job) => (j.o.lat != null && j.shop.lat != null ? `${(km(j.shop.lat, j.shop.lng!, j.o.lat, j.o.lng!) * 1.3).toFixed(1)} km` : null), when = (d: unknown) => (d ? `by ${time(d as string)}` : 'today'), cash = (j: Job) => toCollect(j.o, j.items, j.ids, j.id), pieces = (j: Job) => plural(j.items.filter((i) => i.fulfilment_id === j.id).reduce((a, i) => a + i.qty, 0), 'piece')
  const Links = ({ to, name, phone, text }: { to: { lat: number | null; lng: number | null; address: Address }; name: string; phone: string | null; text?: string }) => <span className="rowx"><a className="b sm" href={directions({ ...to, name } as any) ?? '#'} target="_blank" rel="noopener"><Icon n="pin" size={16} />Map</a>{phone && <a className="b sm" href={`tel:+${phone}`}><Icon n="phone" size={16} />Call</a>}{phone && text && <a className="b sm" href={`https://wa.me/${phone}?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener"><Icon n="chat" size={16} />WhatsApp</a>}</span>
  const Home = ({ o, text }: { o: Order; text: string }) => <div className="stop"><Icon n="pin" size={20} /><span><b className="strong">{o.name}</b><br />{[o.address.line1, o.address.line2, o.address.landmark, o.address.city].filter(Boolean).join(', ')}{o.note && <><br /><span className="mute">“{o.note}”</span></>}</span><Links to={o as any} name={o.address.line1 ?? o.name} phone={o.phone} text={text} /></div>
  const card = (k: string, i: number) => {
    const no = n > 1 && <span className="no">{i + 1}</span>, hot = i === 0 ? 'job hot' : 'job'
    if (k[0] === 's') {
      const shop = shops.find((x) => `s${x.id}` === k)!, list = fetch$.filter((j) => j.shop.id === shop.id), ready = list.filter((j) => j.status === 'packed')
      return <article key={k} className={hot}><div className="rowx nowr">{no}<h2>Pick up at {shop.name}</h2></div><div className="stop"><Icon n="store" size={20} /><span className="mute">{[shop.address.line1, shop.address.city].filter(Boolean).join(', ')}</span><Links to={shop} name={shop.name} phone={shop.phone} /></div>
        <ul>{list.map((j) => <li key={j.id} className="line" style={{ gridTemplateColumns: '1fr auto' }}><span><b className="strong">#{j.o.number}</b> {pieces(j)}<br /><span className="mute small">to {[j.o.address.line1, j.o.address.city].filter(Boolean).join(', ')}, {when(j.o.promise_at)}</span></span>{j.status === 'new' ? <Badge>Not accepted yet</Badge> : <Do action={riderPicked.bind(null, slug)} fields={{ parcel: j.id }} className={j.status === 'packed' && ready.length < 2 ? 'b pri' : 'b'}>{j.status === 'packed' ? 'I have it' : 'Still packing'}</Do>}</li>)}</ul>{ready.length > 1 && <Do action={riderPickedAll.bind(null, slug)} fields={{ shop: shop.id }} className="b pri big wide">I have all {ready.length}</Do>}</article>
    }
    if (k[0] === 'r') { const r = collect.find((x) => `r${x.id}` === k)!; return <article key={k} className={hot}><div className="rowx apart"><span className="rowx nowr">{no}<h2>Collect a return</h2></span><span className="mute">#{r.o.number}</span></div><Home o={r.o} text={`Hi ${first(r.o.name)}, I am coming to collect your ${s.store.name} return, order #${r.o.number}.`} /><ul>{(r.items ?? []).map((x, z) => <li key={z}>{x.q} × {x.title}{x.variant && `, ${x.variant}`}</li>)}</ul><p className="mute">You earn {money(r.fee)}. Do not give them any money: the store does that.</p><Do action={riderCollected.bind(null, slug)} fields={{ return: r.id }} className="b pri big wide">I have the pieces</Do></article> }
    const j = mine.find((x) => `d${x.id}` === k)!, own = j.items.filter((x) => x.fulfilment_id === j.id)
    if (j.status !== 'picked') return <article key={k} className="job later"><div className="rowx nowr">{no}<span><b className="strong">#{j.o.number} to {first(j.o.name)}</b><br /><span className="mute">{[j.o.address.line1, j.o.address.city].filter(Boolean).join(', ')}, {when(j.o.promise_at)}</span></span></div></article>
    return <article key={k} className={hot}><div className="rowx apart"><span className="rowx nowr">{no}<h2>#{j.o.number}</h2></span><span className="strong">{when(j.o.promise_at)}</span></div><Home o={j.o} text={`Hi ${first(j.o.name)}, I am bringing your ${s.store.name} order #${j.o.number}.`} /><p className={cash(j) ? 'due cash' : 'due'}>{cash(j) ? 'Collect' : 'Already paid'}<b>{money(cash(j))}</b></p>{j.o.try_at_door && <p className="note">They can try it on first. Wait up to 10 minutes.</p>}
      <DoorForm slug={slug} parcel={j.id} tryOn={j.o.try_at_door} minutes={10} unpaid={j.o.payment_status === 'unpaid'} extra={Math.min(...j.ids) === j.id ? j.o.shipping + j.o.cod_fee : 0} credit={creditFor(j.o, j.items, j.ids, j.id)} upi={pay && { ...pay, note: `Order ${j.o.number}` }} items={own.map((x) => ({ id: x.id, title: x.title, variant: x.variant, image: x.image, qty: x.qty, total: x.total }))} /><FailForm slug={slug} parcel={j.id} /></article>
  }
  return <Crew title={first(me.name)} sub={s.store.name} action={<Toggle slug={slug} kind="online" on={me.online} />} tabs={riderTabs(base, mine.length + collect.length)} at={`${base}/rider`}><Bell count={mine.length + free.length + collect.length} label="Something new to ride for" /><Tracker slug={slug} on={me.online} />
    {!me.online && <p className="note warn">You are off duty. Go on duty to see new deliveries.</p>}
    {n > 1 && <section className="job trip"><div><b className="strong">{plural(n, 'stop')}{trip.km != null && `, about ${trip.km} km`}</b><p className="mute small">In the shortest order from {here ? 'where you are' : 'the first shop'}</p></div>{map && <a className="b mari" href={map} target="_blank" rel="noopener"><Icon n="route" size={19} />{n > 4 ? 'Next 4 in Maps' : 'Open in Maps'}</a>}</section>}
    {trip.order.map(card)}
    {(carry.length > 0 || failed.length > 0) && <><h2>Bring back to the shop</h2>{failed.map((j) => <article key={j.id} className="job"><div className="rowx apart"><h2>#{j.o.number}</h2><span className="mute">to {j.shop.name}</span></div><p className="mute">Could not be delivered. The shop marks it when you hand it in.</p><Do action={riderPicked.bind(null, slug)} fields={{ parcel: j.id }} className="b wide">Try to deliver again</Do></article>)}{carry.map((r) => <article key={r.id} className="job"><div className="rowx apart"><h2>Return of #{r.o.number}</h2><span className="mute">to {r.shop?.name ?? 'the store'}</span></div><ul>{(r.items ?? []).map((x, z) => <li key={z}>{x.q} × {x.title}{x.variant && `, ${x.variant}`}</li>)}</ul>{r.shop && <div className="stop"><Icon n="store" size={20} /><span className="mute">{[r.shop.address.line1, r.shop.address.city].filter(Boolean).join(', ')}</span><Links to={r.shop} name={r.shop.name} phone={r.shop.phone} /></div>}</article>)}</>}
    {free.length > 0 && <><h2>Free to take</h2>{free.map((j) => <article key={j.id} className="job"><div className="rowx apart"><b className="strong">{j.shop.name}</b><span className="strong">Earn {money(me.fee)}</span></div><p className="mute">To {[j.o.address.line2, j.o.address.city].filter(Boolean).join(', ')}, {[pieces(j), far(j), when(j.o.promise_at)].filter(Boolean).join(', ')}</p><Do action={riderTake.bind(null, slug)} fields={{ parcel: j.id }} className="b mari big wide">Take it</Do></article>)}</>}
    {!jobs.length && !backs.length && <section className="job"><None icon="bike" title={me.online ? 'Nothing to deliver right now' : 'You are off duty'}>{me.online ? 'New deliveries ring here while this page is open. Switch on notifications to hear them always.' : ''}</None></section>}
    <CrewBell slug={slug} kind="rider" vapid={pushKey()} />{s.store.phone && <a className="b wide" href={`tel:+${s.store.phone}`}><Icon n="phone" size={18} />Call the store</a>}<p className="mute small" style={{ textAlign: 'center' }}>{phonePretty(me.phone)}</p><form action={crewOut.bind(null, slug, 'rider')} style={{ textAlign: 'center' }}><button className="link">Sign out</button></form></Crew>
}
