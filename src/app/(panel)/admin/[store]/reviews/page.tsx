import Link from 'next/link'
import { read } from '#core/db.ts'
import { ago, dateTime, plural } from '#core/format.ts'
import { reviewList } from '#core/reviews.ts'
import { aiReady } from '#core/claude.ts'
import { judgeReview } from '#admin/actions/selling-desk.ts'
import { ReplyForm } from '#admin/write-help.tsx'
import { Do, FormDialog } from '#ui/client.tsx'
import { Bars, Head, None, Panel, Segs, Thumb } from '#ui/kit.tsx'
import { need } from '#web/session.ts'
export const metadata = { title: 'Reviews' }
const WHY = ['Rude or abusive words', 'Advertising or spam', 'Private details', 'About something else', 'Not a real order'] as const
const Stars = ({ n }: { n: number }) => <span role="img" aria-label={`${n} out of 5`} style={{ letterSpacing: '.08em', color: 'var(--star)' }}><span aria-hidden>{'★'.repeat(n)}<span style={{ color: 'var(--line)' }}>{'★'.repeat(5 - n)}</span></span></span>
export default async function Reviews({ params, searchParams }: { params: Promise<{ store: string }>; searchParams: Promise<{ tab?: string; stars?: string; before?: string }> }) {
  const s = await need((await params).store, 'products'), sp = await searchParams, id = s.store.id, slug = s.store.slug, base = `/admin/${slug}/reviews`, tab = ['waiting', 'shown', 'hidden'].includes(sp.tab ?? '') ? sp.tab! : 'all', stars = Number(sp.stars) || undefined
  const [rows, [n], dist] = await read(id, (q) => [reviewList(q, id, { status: tab === 'all' ? undefined : tab, stars, before: Number(sp.before) || undefined, limit: 31 }), q<{ waiting: number }[]>`select count(*)::int as waiting from reviews where store_id = ${id} and status = 'waiting'`, q<{ stars: number; n: number }[]>`select stars, count(*)::int as n from (select stars from reviews where store_id = ${id} and status = 'shown' order by id desc limit 2000) x group by stars order by stars desc`] as const)
  const list = rows.slice(0, 30), all = dist.reduce((a, d) => a + d.n, 0), avg = all ? (dist.reduce((a, d) => a + d.n * d.stars, 0) / all).toFixed(1) : null
  return <div className="main"><Head title="Reviews" sub={avg ? `${avg} on average. Only people who received the product can write one.` : 'Only people who received the product can write one'}><Link className="b" href={`/admin/${slug}/settings#reviews`}>Review settings</Link></Head>
    {!s.store.settings.reviews.on && <p className="note warn" style={{ marginBottom: '1rem' }}>Reviews are off, so shoppers do not see them. <Link href={`/admin/${slug}/settings#reviews`}>Turn them on</Link></p>}
    <div className="two"><section className="panel"><Segs at={tab} items={[['all', 'All', base], ['waiting', 'To check', `${base}?tab=waiting`, n!.waiting], ['shown', 'Shown', `${base}?tab=shown`], ['hidden', 'Hidden', `${base}?tab=hidden`]]} />
      {list.length ? <ul>{list.map((r) => <li key={r.id} style={{ padding: '1rem 1.1rem', borderBottom: '1px solid var(--line)', display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '.2rem .9rem' }}><span style={{ gridRow: 'span 3' }}><Thumb src={r.image} /></span>
        <div className="rowx apart"><span><Stars n={r.stars} /> <b className="strong">{r.name}</b></span><span className="mute small" title={dateTime(r.created_at)}>{ago(r.created_at)}</span></div>
        <p className="small"><Link className="link" href={`/admin/${slug}/products/${r.product_id}`}>{r.title}</Link>{r.number && <span className="mute">, <Link href={`/admin/${slug}/orders/${r.number}`}>order #{r.number}</Link></span>}</p>
        <div>{r.body && <p>{r.body}</p>}{r.images.length > 0 && <p className="rowx" style={{ paddingTop: '.4rem' }}>{r.images.map((i) => <a key={i.src} href={`${i.src}/1280.webp`} target="_blank" rel="noopener"><img src={`${i.src}/240.webp`} alt="Photo from the customer" className="pic lg" /></a>)}</p>}
          {r.status === 'waiting' && <p className="note warn small" style={{ marginTop: '.5rem' }}>{s.store.settings.reviews.check ? 'Waiting for you to read it.' : 'Held back: it has a link, a phone number or an email address in it.'}</p>}{r.status === 'hidden' && <p className="note bad small" style={{ marginTop: '.5rem' }}>Hidden: {r.why}</p>}{r.reply && <p className="note small" style={{ marginTop: '.5rem' }}>You replied: “{r.reply}”</p>}
          <div className="rowx" style={{ paddingTop: '.6rem' }}>{r.status !== 'shown' && <Do action={judgeReview.bind(null, slug)} fields={{ id: r.id, to: 'shown' }} className="b sm pri">Show it</Do>}<ReplyForm slug={slug} id={r.id} name={r.name} reply={r.reply ?? ''} ai={aiReady()} />{r.status !== 'hidden' && <FormDialog label="Hide" className="b sm bare" title="Hide this review?" action={judgeReview.bind(null, slug)} submit="Hide it" hidden={{ id: r.id, to: 'hidden' }} specs={[{ k: 'why', label: 'What is wrong with it?', type: 'select', options: WHY.map((w) => [w, w] as const), full: true }]}><p className="mute small">Hide only what breaks the rules. An honest complaint with a good reply earns more trust than five perfect stars.</p></FormDialog>}</div></div></li>)}</ul>
        : <None icon="star" title={tab === 'waiting' ? 'Nothing to check' : 'No reviews here yet'}>A few days after delivery, customers are asked how they like it. Their words appear on the product page and on Google.</None>}
      {rows.length > 30 && <div className="pager"><span /><Link className="b sm" href={`${base}?${new URLSearchParams({ ...(tab !== 'all' ? { tab } : {}), ...(stars ? { stars: String(stars) } : {}), before: String(list.at(-1)!.id) })}`}>Older</Link></div>}</section>
    <div className="stack"><Panel title="Stars"><Bars empty="No reviews yet." format={(x) => String(x)} rows={[5, 4, 3, 2, 1].map((k) => ({ label: <Link href={`${base}?stars=${k}`}>{plural(k, 'star')}</Link>, n: dist.find((d) => d.stars === k)?.n ?? 0 })).filter(() => all > 0)} />{stars && <p style={{ paddingTop: '.8rem' }}><Link className="link" href={base}>Show all stars</Link></p>}</Panel></div></div></div>
}
