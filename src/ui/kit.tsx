// Building blocks for admin pages. Rendered on the server; nothing here adds script to the page.
import Link from 'next/link'
import type { ReactNode } from 'react'
import { cx } from '#core/format.ts'
import { PAY_STATUS } from '#core/types.ts'
import { Icon, type IconName } from './icon.tsx'

export const Badge = ({ tone, children }: { tone?: string; children: ReactNode }) => <span className={cx('badge', tone)}>{children}</span>
/** An unpaid order that was cancelled owes nothing, so it gets no payment badge. */
export const Paid = ({ o }: { o: { status: string; payment_status: keyof typeof PAY_STATUS } }) => (o.status === 'cancelled' && o.payment_status === 'unpaid' ? null : <Badge tone={PAY_STATUS[o.payment_status].tone}>{PAY_STATUS[o.payment_status].label}</Badge>)
export const Head = ({ title, sub, back, children }: { title: ReactNode; sub?: ReactNode; back?: [string, string]; children?: ReactNode }) => <header className="ph"><div>{back && <Link href={back[1]} className="back"><Icon n="back" size={17} />{back[0]}</Link>}<h1>{title}</h1>{sub && <p>{sub}</p>}</div>{children}</header>
export const Panel = ({ title, action, children, flush, className }: { title?: ReactNode; action?: ReactNode; children: ReactNode; flush?: boolean; className?: string }) => <section className={cx('panel', className)}>{(title || action) && <header>{title && <h2>{title}</h2>}{action}</header>}{flush ? children : <div className="pad">{children}</div>}</section>
export const None = ({ icon, title, children, action }: { icon: IconName; title: string; children?: ReactNode; action?: ReactNode }) => <div className="none"><Icon n={icon} size={34} /><h2>{title}</h2>{children && <p>{children}</p>}{action}</div>
export const Thumb = ({ src, lg }: { src: string | null | undefined; lg?: boolean }) => (src ? <img className={cx('pic', lg && 'lg')} src={`${src}/240.webp`} alt="" loading="lazy" width={44} height={44} /> : <span className={cx('pic', lg && 'lg')} />)
export const Segs = ({ items, at }: { items: [key: string, label: string, href: string, count?: number][]; at: string }) => <nav className="segs">{items.map(([k, l, h, c]) => <Link key={k} href={h} aria-current={k === at ? 'page' : undefined}>{l}{!!c && <small>{c}</small>}</Link>)}</nav>
export const Bars = ({ rows, format, empty }: { rows: { label: ReactNode; n: number; note?: string }[]; format: (n: number) => string; empty: string }) => { const max = Math.max(1, ...rows.map((r) => r.n)); return rows.length ? <ul className="bars">{rows.map((r, i) => <li key={i}><span>{r.label}</span><span className="right"><b className="strong">{format(r.n)}</b>{r.note && <span className="mute"> {r.note}</span>}</span><span className="bar" aria-hidden><i style={{ width: `${(r.n / max) * 100}%` }} /></span></li>)}</ul> : <p className="mute">{empty}</p> }
export const Skeleton = () => <div className="main" aria-busy="true" aria-label="Loading"><div className="sk" style={{ height: '2rem', width: '12rem', marginBottom: '1.25rem' }} /><div className="sk" style={{ height: '9rem', marginBottom: '1rem' }} /><div className="sk" style={{ height: '22rem' }} /></div>
/** Change against the period before, in words and colour. */
export function Delta({ now, prev, days }: { now: number; prev: number; days: number }) {
  const than = days === 1 ? 'yesterday' : `the ${days} days before`
  if (!prev) return <small>{now ? `Nothing ${days === 1 ? 'yesterday' : 'in ' + than} to compare` : ' '}</small>
  const d = Math.round(((now - prev) / prev) * 100)
  return <small><span className={d > 0 ? 'good strong' : d < 0 ? 'bad strong' : ''}>{d > 0 ? `Up ${d}%` : d < 0 ? `Down ${-d}%` : 'Same'}</span> {d ? 'on' : 'as'} {than}</small>
}
export const Row = ({ children, wrap }: { children: ReactNode; wrap?: boolean }) => <div className={cx('rowx', !wrap && 'nowr')}>{children}</div>
