'use client'
import { useEffect } from 'react'
import { money } from '#core/format.ts'
import { Coupon, Lines, sync, useBag } from './bag.tsx'
import { A } from './link.tsx'
export function CartPage({ base }: { base: string }) {
  const b = useBag(), s = b.summary
  useEffect(() => { if (b.items.length && !s) void sync() }, [b.items.length, s])
  if (!b.items.length) return <div className="empty"><p>Nothing here yet.</p><A className="btn" href={`${base}/c/all`}>Start shopping</A></div>
  return s ? <div className="stack" style={{ '--gap': '1.5rem' } as any}><Lines base={base} lines={s.lines} /><Coupon /><dl className="sums"><dt>Items</dt><dd>{money(s.subtotal)}</dd>{s.discount > 0 && <><dt>Discount</dt><dd className="good">−{money(s.discount)}</dd></>}<dt className="tot">Total before delivery</dt><dd className="tot">{money(s.subtotal - s.discount)}</dd></dl>{s.problem && <p className="msg">{s.problem}</p>}<A className="btn wide" href={`${base}/checkout`}>Check out</A></div> : <p className="mute">Checking prices…</p>
}
