import Link from 'next/link'
import { redirect } from 'next/navigation'
import { read } from '#core/db.ts'
import { productIds } from '#core/find.ts'
import { sellerTabs, Crew } from '#crew/frame.tsx'
import { seller } from '#crew/session.ts'
import { StockRow } from '#crew/ui.tsx'
import { ScanTo } from '#crew/scan-to.tsx'
import { Icon } from '#ui/icon.tsx'
import { None, Thumb } from '#ui/kit.tsx'
import { parseSite } from '#web/data.ts'
export const metadata = { title: 'Stock' }
type Row = { id: number; title: string; image: string | null; variants: { id: number; title: string; qty: number }[] }
export default async function Stock({ params, searchParams }: { params: Promise<{ site: string }>; searchParams: Promise<{ q?: string; low?: string }> }) {
  const { slug, base } = parseSite((await params).site), s = await seller(slug), sp = await searchParams
  if (!s) redirect(`${base}/seller`)
  const id = s.store.id, me = s.me, t = sp.q?.trim(), low = !!sp.low
  const [rows] = await read(id, (q) => [q<Row[]>`with p as materialized (select p.id, p.title, p.images -> 0 ->> 'src' as image, p.published_at from products p where p.store_id = ${id} and p.status = 'active' and ${me.kind === 'partner' ? q`p.outlet_id = ${me.id}` : q`(p.outlet_id is null or p.outlet_id = ${me.id})`}
        ${t ? q`and p.id in ${productIds(q, id, t)}` : q``} ${low ? q`and exists (select 1 from variants v left join inventory i on i.store_id = v.store_id and i.variant_id = v.id and i.outlet_id = ${me.id} where v.store_id = ${id} and v.product_id = p.id and v.track and coalesce(i.qty, 0) <= ${s.store.settings.lowStock})` : q``} order by p.published_at desc, p.id desc limit 40)
      select p.id, p.title, p.image, (select jsonb_agg(jsonb_build_object('id', v.id, 'title', v.title, 'qty', coalesce(i.qty, 0)) order by v.position) from variants v left join inventory i on i.store_id = v.store_id and i.variant_id = v.id and i.outlet_id = ${me.id} where v.store_id = ${id} and v.product_id = p.id and v.track) as variants from p order by p.published_at desc, p.id desc`])
  return <Crew title="Stock" sub={`At ${me.name}`} tabs={sellerTabs(base, me)} at={`${base}/seller/stock`} action={me.rights.includes('add') && <Link className="b sm mari" href={`${base}/seller/add`}><Icon n="plus" size={17} />Add product</Link>}><form action={`${base}/seller/stock`} className="finder" style={{ padding: 0, border: 0 }}><label className="q"><Icon n="search" size={18} /><input className="in" name="q" defaultValue={t} placeholder="Name or code" aria-label="Find" /></label><label className="ck"><input type="checkbox" name="low" value="1" defaultChecked={low} />Low only</label><button className="b">Find</button><ScanTo base={`${base}/seller/stock?q=`} /></form>
    {rows.length ? rows.map((p) => <section key={p.id} className="job" style={{ gap: '.35rem' }}><div className="rowx nowr"><Thumb src={p.image} /><b className="strong">{p.title}</b></div>{p.variants?.map((v) => (me.rights.includes('stock') ? <StockRow key={`${v.id}-${v.qty}`} slug={slug} id={v.id} title={v.title === 'Default' ? 'In stock' : v.title} qty={v.qty} /> : <p key={v.id} className="rowx apart"><span>{v.title === 'Default' ? 'In stock' : v.title}</span><b className={v.qty > 0 ? 'strong' : 'strong bad'}>{v.qty}</b></p>)) ?? <p className="mute">Stock is not counted.</p>}</section>) : <section className="job">{t ? <None icon="box" title="Nothing found">Try another name.</None> : low ? <None icon="check" title="Nothing is running low">You see it here when {s.store.settings.lowStock} or fewer are left.</None> : <None icon="box" title="No products yet">They show up here as soon as they are on sale.</None>}</section>}</Crew>
}
