import { notFound } from 'next/navigation'
import { read } from '#core/db.ts'
import { ago, first, money, plural, time } from '#core/format.ts'
import { crewOut, shopStep } from '#crew/actions.ts'
import { Crew, sellerTabs } from '#crew/frame.tsx'
import { seller } from '#crew/session.ts'
import { pushKey } from '#core/push.ts'
import { CrewBell } from '#crew/forms.tsx'
import { Bell, CrewDoor, Problem, Toggle } from '#crew/ui.tsx'
import { Do, FormDialog } from '#ui/client.tsx'
import { Badge, None, Thumb } from '#ui/kit.tsx'
import { getStore, parseSite } from '#web/data.ts'

type P = { params: Promise<{ site: string }> }
export async function generateMetadata({ params }: P) { const { slug, base } = parseSite((await params).site); return { title: `${(await getStore(slug))?.name ?? ''} shop`, manifest: `${base}/seller/manifest.webmanifest` } }
type Job = { id: number; status: string; number: number; name: string; mode: string; note: string; promise_at: Date | null; created_at: Date; rider: string | null; total: number; items: { title: string; variant: string; qty: number; image: string | null; sku: string | null }[] }
export default async function Seller({ params }: P) {
  const { slug, base } = parseSite((await params).site), s = await seller(slug)
  if (!s) { const store = await getStore(slug); if (!store) notFound(); return <CrewDoor slug={slug} kind="seller" name={store.name} /> }
  const id = s.store.id, me = s.me
  const [jobs] = await read(id, (q) => [q<Job[]>`select f.id, f.status, o.number, o.name, o.mode, o.note, o.promise_at, o.created_at, r.name as rider, (select sum(i.total)::int from order_items i where i.store_id = f.store_id and i.fulfilment_id = f.id) as total,
      (select jsonb_agg(jsonb_build_object('title', i.title, 'variant', i.variant, 'qty', i.qty, 'image', i.image, 'sku', i.sku) order by i.id) from order_items i where i.store_id = f.store_id and i.fulfilment_id = f.id) as items
    from fulfilments f join orders o on o.store_id = f.store_id and o.id = f.order_id left join riders r on r.store_id = f.store_id and r.id = f.rider_id where f.store_id = ${id} and f.outlet_id = ${me.id} and f.status in ('new', 'accepted', 'packed', 'failed') order by case f.status when 'new' then 0 when 'accepted' then 1 else 2 end, f.id limit 80`])
  const fresh = jobs.filter((j) => j.status === 'new'), act = shopStep.bind(null, slug), group = (title: string, list: Job[], hot = false) => list.length > 0 && <><h2>{title}</h2>{list.map((j) => <Card key={j.id} j={j} hot={hot} />)}</>
  const Card = ({ j, hot }: { j: Job; hot: boolean }) => { const late = j.promise_at && j.promise_at.getTime() - Date.now() < 45 * 60_000; return <article className={`job ${hot ? 'hot' : ''}`}><div className="rowx apart"><h2>#{j.number}</h2><span className="mute">{ago(j.created_at)}</span></div>
    <ul>{j.items.map((i, n) => <li key={n} className="line" style={{ gridTemplateColumns: 'auto 1fr auto' }}><Thumb src={i.image} /><span style={{ gridRow: 'span 2', alignSelf: 'center' }}><b className="strong">{i.title}</b><br />{i.variant && <span>{i.variant}</span>} <span className="mute small">{i.sku}</span></span><span className="q" style={{ gridRow: 'span 2' }}>×{i.qty}</span></li>)}</ul>
    {j.note && <p className="note">“{j.note}”</p>}<p className="mute">{first(j.name)}, {j.mode === 'local' ? <>{j.promise_at && <span className={late ? 'warn strong' : ''}>by {time(j.promise_at)}, </span>}{j.rider ? `${j.rider} is coming` : 'waiting for a rider'}</> : j.mode === 'pickup' ? 'will collect it here' : 'goes by courier'}</p>
    <div className="rowx">{j.status === 'new' && <Do action={act} fields={{ parcel: j.id, to: 'accepted' }} className="b pri big">Accept</Do>}{j.status === 'accepted' && <Do action={act} fields={{ parcel: j.id, to: 'packed' }} className="b pri big">Packed</Do>}{j.status === 'packed' && (j.mode === 'pickup' ? <FormDialog label="Hand over" className="b pri big" title={`Hand over #${j.number}`} action={act} hidden={{ parcel: j.id, to: 'delivered' }} submit="Handed over" specs={[{ k: 'otp', label: 'Their 4-digit code', type: 'number', max: 4, req: true, full: true, hint: `Collect ${money(j.total)} if it is not paid yet` }]} /> : <Badge tone="good">Ready to go</Badge>)}{j.status === 'failed' && <><Badge tone="bad">Could not be delivered</Badge><Do action={act} fields={{ parcel: j.id, to: 'returned' }} className="b" confirm="Is it back in your shop? The items go back in stock.">It is back here</Do></>}{['new', 'accepted'].includes(j.status) && <Problem slug={slug} parcel={j.id} />}</div></article> }
  return <Crew title={me.name} sub={s.store.name} action={<Toggle slug={slug} kind="open" on={me.is_open} />} tabs={sellerTabs(base, me, fresh.length)} at={`${base}/seller`}><Bell count={fresh.length} label="New order" />
    {!me.is_open && <p className="note warn">You are closed, so shoppers are told you will pack later.</p>}
    {jobs.length ? <>{group(`${plural(fresh.length, 'new order')}`, fresh, true)}{group('Pack these', jobs.filter((j) => j.status === 'accepted'))}{group('Packed', jobs.filter((j) => ['packed', 'failed'].includes(j.status)))}</> : <section className="job"><None icon="check" title="All packed">New orders ring here while this page is open. Switch on notifications to hear them always.</None></section>}
    <CrewBell slug={slug} kind="seller" vapid={pushKey()} /><form action={crewOut.bind(null, slug, 'seller')} style={{ textAlign: 'center' }}><button className="link">Sign out</button></form></Crew>
}
