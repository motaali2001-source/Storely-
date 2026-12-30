import { redirect } from 'next/navigation'
import { read } from '#core/db.ts'
import { ago, money, plural } from '#core/format.ts'
import { returnList, type ReturnRow } from '#core/returns.ts'
import { shopGotBack } from '#crew/actions.ts'
import { TakeBack } from '#crew/forms.tsx'
import { Crew, sellerTabs } from '#crew/frame.tsx'
import { seller } from '#crew/session.ts'
import { Received } from '#admin/return-forms.tsx'
import { Badge, Thumb } from '#ui/kit.tsx'
import { parseSite } from '#web/data.ts'
export const metadata = { title: 'Returns' }
export default async function Returns({ params }: { params: Promise<{ site: string }> }) {
  const { slug, base } = parseSite((await params).site), s = await seller(slug)
  if (!s || !s.me.rights.includes('returns')) redirect(`${base}/seller`)
  const id = s.store.id, [coming] = await read(id, (q) => [returnList(q, id, { status: ['approved', 'picked'], outletId: s.me.id, limit: 60 })])
  const [items] = coming.length ? await read(id, (q) => [q<{ id: number; title: string; variant: string; image: string | null }[]>`select id, title, variant, image from order_items where store_id = ${id} and id = any(${coming.flatMap((r) => r.items.map((i) => i.i))}::bigint[])`]) : [[]]
  const of = (r: ReturnRow) => r.items.map((i) => ({ i, it: items.find((x) => x.id === i.i) })).filter((x) => x.it)
  return <Crew title="Returns" sub={s.me.name} tabs={sellerTabs(base, s.me)} at={`${base}/seller/returns`}><TakeBack slug={slug} sellPage={`${base}/seller/sell`} />
    {coming.length > 0 && <><h2>On the way to you</h2>{coming.map((r) => <article key={r.id} className="job"><div className="rowx apart"><h2>#{r.number}</h2><Badge tone={r.status === 'picked' ? 'warn' : 'info'}>{r.status === 'picked' ? `${r.rider ?? 'The rider'} has it` : r.how === 'shop' ? 'They bring it' : r.how === 'post' ? 'Comes by post' : 'To be collected'}</Badge></div><ul>{of(r).map(({ i, it }) => <li key={i.i} className="line" style={{ gridTemplateColumns: 'auto 1fr auto' }}><Thumb src={it!.image} /><span>{it!.title}<br /><span className="mute">{it!.variant}</span></span><b className="strong">×{i.q}</b></li>)}</ul><p className="mute">{r.name}, {plural(r.pieces, 'piece')}, {money(r.amount)}. {r.reason}. Agreed {ago(r.decided_at ?? r.created_at)}.</p><Received action={shopGotBack.bind(null, slug, r.id)} outlets={[{ id: s.me.id, name: s.me.name }]} at={s.me.id} items={of(r).map(({ i, it }) => ({ id: it!.id, title: it!.title, variant: it!.variant, image: it!.image, q: i.q, each: 0, to: null }))} /></article>)}</>}</Crew>
}
