// Product tiles, used by pages the server builds and by lists the phone fills in itself (saved, seen lately).
import { count, cx, money } from '#core/format.ts'
import type { Card } from '#core/types.ts'
import { Photo } from '#ui/photo.tsx'
import { A } from './link.tsx'
import { Heart } from './saved.tsx'

export const Stars = ({ avg, n, size }: { avg: number; n?: number; size?: string }) => <span className="rate" role="img" aria-label={`${avg} out of 5${n != null ? `, ${count(n)} ${n === 1 ? 'review' : 'reviews'}` : ''}`} style={size ? { fontSize: size } : undefined}><span className="stars" style={{ '--p': `${avg * 20}%` } as any} aria-hidden>★★★★★</span>{n != null && <span aria-hidden className="mute">{count(n)}</span>}</span>
export function Tile({ p, base, eager, sizes = '(min-width: 64rem) 19rem, (min-width: 40rem) 32vw, 48vw' }: { p: Card; base: string; eager?: boolean; sizes?: string }) {
  return <div className={cx('tile', !p.in_stock && 'gone')}><A href={`${base}/p/${p.handle}`}>
    <figure>{p.image && <Photo img={p.image} sizes={sizes} eager={eager} alt={p.image.alt || p.title} />}{p.image2 && p.in_stock && <Photo img={p.image2} sizes={sizes} alt="" />}{!p.in_stock && <span className="flag">Sold out</span>}</figure>
    <h3 className="t" style={{ fontFamily: 'var(--body)' }}>{p.title}</h3>
    {p.rating_n > 0 && <Stars avg={Math.round((p.rating_sum / p.rating_n) * 10) / 10} n={p.rating_n} />}
    <span className="price"><b>{p.price_max > p.price ? `From ${money(p.price)}` : money(p.price)}</b>{p.mrp && p.mrp > p.price && <s>{money(p.mrp)}</s>}{p.off_pct > 4 && <i>{p.off_pct}% off</i>}</span>
  </A><Heart id={p.id} title={p.title} /></div>
}
export const Grid = ({ cards, base, className, eager = 4 }: { cards: Card[]; base: string; className?: string; eager?: number }) => <div className={cx('grid', className)}>{cards.map((p, i) => <Tile key={p.id} p={p} base={base} eager={i < eager} />)}</div>
