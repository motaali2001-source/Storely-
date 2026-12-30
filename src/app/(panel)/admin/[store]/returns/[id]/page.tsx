import Link from 'next/link'
import { notFound } from 'next/navigation'
import { tenant } from '#core/db.ts'
import { dateTime, first, money, phonePretty, plural } from '#core/format.ts'
import { HOW, RETURN_STATUS, returnList } from '#core/returns.ts'
import type { OrderItem } from '#core/types.ts'
import { answerReturn, closeReturn, gotReturn } from '#admin/actions/selling-desk.ts'
import { METHOD } from '#admin/orders.ts'
import { Answer, Received, Settle } from '#admin/return-forms.tsx'
import { Icon } from '#ui/icon.tsx'
import { Badge, Head, Panel, Thumb } from '#ui/kit.tsx'
import { need } from '#web/session.ts'
export const metadata = { title: 'Return' }
export default async function ReturnPage({ params }: { params: Promise<{ store: string; id: string }> }) {
  const { store: slug, id: raw } = await params, s = await need(slug, 'orders'), sid = s.store.id, id = Number(raw) || 0
  const d = await tenant(sid, async (q) => {
    const [r] = await returnList(q, sid, { id }); if (!r) return null
    const [items, swaps, outlets, riders, [o], [h]] = [await q<OrderItem[]>`select * from order_items where store_id = ${sid} and order_id = ${r.order_id}`, await q`select id, title from variants where store_id = ${sid} and id = any(${r.items.map((i) => i.to).filter((x): x is number => !!x)}::bigint[])`, await q<{ id: number; name: string }[]>`select id, name from outlets where store_id = ${sid} and active and kind = 'own' order by position, id`, await q<{ id: number; name: string; online: boolean }[]>`select id, name, online from riders where store_id = ${sid} and status = 'active' order by online desc, name`,
      await q`select payment_method, mode, address, pincode, refunded, total, delivered_at from orders where store_id = ${sid} and id = ${r.order_id}`, r.customer_id ? await q`select orders_n, spent, (select count(*)::int from returns x where x.store_id = c.store_id and x.customer_id = c.id) as n from customers c where store_id = ${sid} and id = ${r.customer_id}` : []]
    return { r, o: o!, h, outlets: [...outlets], riders: [...riders], items: r.items.map((i) => { const it = items.find((x) => x.id === i.i)!; return { id: it.id, title: it.title, variant: it.variant, image: it.image, q: i.q, each: Math.round(it.total / it.qty), to: (swaps.find((v) => v.id === i.to)?.title as string | undefined) ?? null } }) }
  })
  if (!d) notFound()
  const { r, o, h } = d, act = <T extends (slug: string, id: number, ...a: any[]) => any>(f: T) => f.bind(null, slug, r.id) as any, auto = ['cod', 'cash', 'card', 'upi', 'credit'].includes(o.payment_method) ? null : METHOD[o.payment_method] ?? null, swap = d.items.filter((i) => i.to).map((i) => `${i.title}, ${i.to}`).join(' and ') || null, step = [['Asked', r.created_at], [r.status === 'refused' ? 'Refused' : 'Approved', r.decided_at], ['Collected', r.picked_at], ['Received', r.received_at], [r.status === 'withdrawn' ? 'Customer kept it' : 'Settled', r.closed_at && r.status !== 'refused' ? r.closed_at : null]].filter(([, t]) => t) as [string, Date][]
  return <div className="main"><Head back={['Returns', `/admin/${slug}/returns`]} title={<>Order #{r.number} <Badge tone={RETURN_STATUS[r.status].tone}>{RETURN_STATUS[r.status].label}</Badge></>} sub={{ refund: 'The customer wants their money back', credit: 'The customer wants store credit', exchange: 'The customer wants another size or colour' }[r.wants]}>
      {r.status === 'asked' && <Answer action={act(answerReturn)} outlets={d.outlets} riders={d.riders} local={d.riders.length > 0 && o.mode === 'local'} />}
      {['asked', 'approved', 'picked'].includes(r.status) && <Received action={act(gotReturn)} items={d.items} outlets={d.outlets} at={r.outlet_id} />}
      {r.status === 'received' && <Settle action={act(closeReturn)} amount={Math.min(r.amount, o.total - o.refunded)} wants={r.wants} auto={auto} swap={o.mode === 'counter' ? null : swap} credit={!!r.customer_id} />}</Head>
    <div className="two"><div className="stack">
      <section className="slip"><h2>{plural(r.pieces, 'piece')}, worth {money(r.amount)}</h2><ul>{d.items.map((i) => <li key={i.id} className="line" style={{ gridTemplateColumns: 'auto 1fr auto' }}><Thumb src={i.image} /><span className="strong">{i.title}</span><span className="strong">{i.q} × {money(i.each)}</span><span className="mute small" style={{ gridColumn: '2 / -1' }}>{i.variant}{i.to && <> <b className="strong">to {i.to}</b></>}</span></li>)}</ul></section>
      <Panel title="Why"><p className="strong">{r.reason}</p>{r.note && <p style={{ paddingTop: '.4rem' }}>“{r.note}”</p>}{r.images.length > 0 && <div className="rowx" style={{ paddingTop: '.8rem' }}>{r.images.map((i) => <a key={i.src} href={`${i.src}/1280.webp`} target="_blank" rel="noopener"><img src={`${i.src}/480.webp`} alt="Photo from the customer" style={{ width: '8rem', height: '8rem', objectFit: 'cover', borderRadius: '8px' }} /></a>)}</div>}</Panel>
      <Panel title="So far"><ol className="tl">{step.map(([l, t]) => <li key={l}><div>{l}<div className="mute small">{dateTime(t, s.store.timezone)}</div></div></li>)}</ol>{r.answer && <p className="note">You wrote: “{r.answer}”</p>}{r.status === 'closed' && r.settled_as && <p className="note good" style={{ marginTop: '.6rem' }}>{r.settled_as === 'exchange' ? <>Exchanged. The new order is <Link href={`/admin/${slug}/orders/${r.new_number}`}>#{r.new_number}</Link>.</> : `${money(r.settled ?? 0)} given back as ${r.settled_as === 'credit' ? 'store credit' : 'money'}.`}</p>}</Panel>
    </div><div className="stack">
      <Panel title="Customer" action={r.customer_id && <Link className="link" href={`/admin/${slug}/customers/${r.customer_id}`}>Open</Link>}><p className="strong">{r.name}</p>{h && <p className="mute">{plural(h.orders_n, 'order')}, {plural(h.n, 'return')}</p>}{r.phone && <p className="rowx" style={{ paddingTop: '.6rem' }}><a className="b sm" href={`tel:+${r.phone}`}><Icon n="phone" size={16} />{phonePretty(r.phone)}</a><a className="b sm" target="_blank" rel="noopener" href={`https://wa.me/${r.phone}?text=${encodeURIComponent(`Hi ${first(r.name)}, this is ${s.store.name} about your return for order #${r.number}. `)}`}><Icon n="chat" size={16} />WhatsApp</a></p>}</Panel>
      <Panel title="Way back"><p>{r.how ? HOW[r.how] : 'Not decided yet'}{r.rider && `, ${r.rider}`}</p>{r.outlet && <p className="mute">To {r.outlet}</p>}{r.how === 'pickup' && !r.rider && r.status === 'approved' && <p className="note warn" style={{ marginTop: '.6rem' }}>No rider yet. Approve again to choose one.</p>}{r.how === 'pickup' && !r.rider && r.status === 'approved' && <div style={{ paddingTop: '.6rem' }}><Answer action={act(answerReturn)} outlets={d.outlets} riders={d.riders} local /></div>}<p className="mute small" style={{ paddingTop: '.6rem' }}>{[o.address?.line1, o.address?.line2, o.address?.city, o.pincode].filter(Boolean).join(', ')}</p></Panel>
      <Link className="b" href={`/admin/${slug}/orders/${r.number}`}>Open order #{r.number}</Link></div></div></div>
}
