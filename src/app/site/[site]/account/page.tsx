import type { Metadata } from 'next'
import { Suspense } from 'react'
import { date, money, plural } from '#core/format.ts'
import { ORDER_STATUS, type OrderStatus } from '#core/types.ts'
import { MOVE, type MoveKind } from '#core/wallet.ts'
import { Copy, FindOrder } from '#store/bits.tsx'
import { SignIn, SignOut } from '#store/checkout.tsx'
import { Redeem } from '#store/gift.tsx'
import { A } from '#store/link.tsx'
import { Profile } from '#store/news.tsx'
import { ctx } from '#store/server.tsx'
import { account } from '#web/shop.ts'

export const metadata: Metadata = { title: 'Your orders', robots: { index: false } }
export default async function Account() { return <div className="wrap" style={{ paddingBlock: '1.75rem 4rem', maxWidth: '62rem' }}><Suspense fallback={<div style={{ minHeight: '60vh' }}><h1 style={{ fontSize: '2.2rem' }}>Your orders</h1></div>}><Mine /></Suspense></div> }
async function Mine() {
  const { store, base } = await ctx(), me = await account(store), r = store.settings.rewards
  if (!me) return <><h1 style={{ fontSize: '2.2rem', marginBottom: '1.5rem' }}>Your orders</h1><div className="two" style={{ gap: '2.5rem' }}><div className="stack"><h2 style={{ fontSize: '1.4rem' }}>Find one order</h2><FindOrder base={base} /></div><div className="stack"><h2 style={{ fontSize: '1.4rem' }}>Sign in</h2><p className="mute">See every order, your store credit and what you saved.</p><SignIn whatsapp={store.whatsapp} /></div></div></>
  const invite = me.code && `${me.name ? `${me.name.split(' ')[0]} thinks you will like ${store.name}` : `Have a look at ${store.name}`}. Use the code ${me.code} for ${money(r.give)} off your first order: ${store.url}/?utm_source=friend`
  return <><div className="rowx apart" style={{ marginBottom: '1.5rem' }}><h1 style={{ fontSize: '2.2rem' }}>{me.name ? `Hello, ${me.name.split(' ')[0]}` : 'Your account'}</h1><p className="mute small rowx">{me.email ?? (me.phone && `+${me.phone}`)}<SignOut /></p></div>
    <div className="co" style={{ padding: 0 }}><section><h2>Orders</h2>{me.orders.length ? <Orders>{me.orders.map((o) => <li key={o.token}><A href={`${base}/o/${o.token}`} className="line" style={{ gridTemplateColumns: '4rem 1fr auto' }}>{o.image ? <img src={`${o.image}/240.webp`} alt="" width={64} height={80} style={{ width: '4rem', gridRow: 'span 2' }} /> : <span style={{ gridRow: 'span 2' }} />}<span>{o.mode === 'digital' ? 'Gift card' : `Order #${o.number}`}</span><span className="p">{money(o.total)}</span><span className="mute small">{ORDER_STATUS[o.status as OrderStatus].label}, {date(o.created_at, store.timezone)}{o.mode !== 'digital' && `, ${plural(o.n, 'item')}`}</span></A></li>)}</Orders> : <p className="mute">No orders yet. The ones you place while signed in show up here.</p>}</section>
      <aside className="stack" style={{ '--gap': '1.6rem' } as any}>
        <div className="stack" style={{ '--gap': '.5rem' } as any}><h2 style={{ margin: 0 }}>Store credit</h2><p style={{ font: '700 2rem/1.1 var(--body)' }} className="nums">{money(me.credit)}</p><p className="small mute">{me.credit ? 'Use it at the checkout while you are signed in.' : r.on && r.back ? `You get ${r.back / 100}% back on every order, once the ${store.settings.returnDays ? 'return days are over' : 'order is delivered'}.` : 'Refunds and gift cards can go here.'}</p>
          {me.moves.length > 0 && <details><summary className="link small" style={{ cursor: 'pointer' }}>See where it came from</summary><ul className="small" style={{ paddingTop: '.5rem' }}>{me.moves.map((m) => <li key={m.id} className="rowx apart" style={{ padding: '.35rem 0', borderBottom: '1px solid var(--line)', flexWrap: 'nowrap' }}><span>{MOVE[m.kind as MoveKind]}<br /><span className="mute">{date(m.created_at, store.timezone)}</span></span><b className={`nums ${m.amount > 0 ? 'good' : ''}`}>{m.amount > 0 ? '+' : '−'}{money(Math.abs(m.amount))}</b></li>)}</ul></details>}</div>
        <Redeem />
        {invite && <div className="stack" style={{ '--gap': '.6rem' } as any}><h2 style={{ margin: 0 }}>Bring a friend</h2><p className="small">They get {money(r.give)} off their first order{r.get ? `, and you get ${money(r.get)} of store credit once it is delivered` : ''}.</p><Copy text={me.code!} /><a className="btn quiet" rel="noopener" href={`https://wa.me/?text=${encodeURIComponent(invite)}`}>Send it on WhatsApp</a></div>}
        <details><summary className="link" style={{ cursor: 'pointer' }}>Your details and messages</summary><div style={{ paddingTop: '1rem' }}><Profile name={me.name ?? ''} born={me.born ?? ''} news={me.news_ok} /></div></details>
        <A className="link" href={`${base}/saved`}>Your saved products</A>
      </aside></div></>
}
/** The newest five, so store credit is never buried under a long list on a phone. */
function Orders({ children }: { children: React.ReactNode[] }) { return <><ul>{children.slice(0, 5)}</ul>{children.length > 5 && <details><summary className="link" style={{ cursor: 'pointer', paddingTop: '1rem' }}>Show {children.length - 5} older orders</summary><ul>{children.slice(5)}</ul></details>}</> }
