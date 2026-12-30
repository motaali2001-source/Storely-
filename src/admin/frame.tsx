'use client'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { Fragment, useEffect, useRef, useState } from 'react'
import { Icon, type IconName } from '#ui/icon.tsx'
import { ModeSwitch } from '#ui/client.tsx'
import { Bell, BellButton } from './bell.tsx'
import { logOut } from '#web/auth-actions.ts'

export type NavItem = { p: string; label: string; icon: IconName; n?: number; kids?: [string, string, number?][]; gap?: boolean }
export type FrameProps = { base: string; name: string; link?: { href: string; label: string }; find?: string; bell?: { slug: string; n: number; vapid: string }; ai?: boolean; dock: [p: string, icon: IconName, label: string][]; items: NavItem[]; children: React.ReactNode }
export function Frame({ base, name, link, find, bell, ai, dock, items, children }: FrameProps) {
  const path = usePathname(), at = path.slice(base.length) || '/', sheet = useRef<HTMLDivElement>(null)
  const on = (p: string) => (p === '/' ? at === '/' : at === p || at.startsWith(p + '/')), cur = (p: string) => (on(p) ? 'page' : undefined)
  useEffect(() => { try { sheet.current?.hidePopover() } catch { /* already closed */ } }, [path])
  const list = <nav className="nav" aria-label="Admin"><div className="who"><b>{name}</b>{link && <a href={link.href} target="_blank" rel="noopener">{link.label}</a>}<span className="quick"><button type="button" className="seek" onClick={() => dispatchEvent(new Event('find'))}><Icon n="search" size={17} />Find<kbd>Ctrl K</kbd></button>{bell && <BellButton n={bell.n} className="ring" />}</span></div>
    <ul>{items.map((i) => { const open = on(i.p) || i.kids?.some(([p]) => on(p)); return <Fragment key={i.p}>{i.gap && <hr />}<li><Link href={base + (i.p === '/' ? '' : i.p)} aria-current={cur(i.p)}><Icon n={i.icon} size={20} />{i.label}{!!i.n && <span className="n">{i.n}</span>}</Link>{open && i.kids && <ul>{i.kids.map(([p, l, n]) => <li key={p}><Link href={base + p} aria-current={at === p || at.startsWith(`${p}/`) ? 'page' : undefined}>{l}{!!n && <span className="n">{n}</span>}</Link></li>)}</ul>}</li></Fragment> })}</ul>
    <ul className="foot"><li><ModeSwitch className="modeb" /></li><li><Link href="/admin?all=1"><Icon n="store" size={20} />{base === '/ops' ? 'My stores' : 'Switch store'}</Link></li><li><form action={logOut}><button className="modeb"><Icon n="out" size={20} />Sign out</button></form></li></ul></nav>
  const tab = (p: string, icon: IconName, label: string) => { const i = items.find((x) => x.p === p); return i && <Link href={base + (p === '/' ? '' : p)} aria-current={cur(p)}><Icon n={icon} size={23} />{label}{!!i.n && <span className="n">{i.n}</span>}</Link> }
  return <div className="app"><Command base={base} find={find} items={items} ai={ai} />{bell && <Bell slug={bell.slug} vapid={bell.vapid} />}{list}<div>
    <header className="topbar"><b>{name}</b><button type="button" className="b bare sq" aria-label="Search" onClick={() => dispatchEvent(new Event('find'))}><Icon n="search" /></button>{bell && <BellButton n={bell.n} className="b bare sq ring" />}{link && <a className="b bare sq" href={link.href} target="_blank" rel="noopener" aria-label={link.label}><Icon n="eye" /></a>}</header>
    {children}
    <nav className="dock" aria-label="Main">{dock.map(([p, i, l]) => <Fragment key={p}>{tab(p, i, l)}</Fragment>)}<button type="button" popoverTarget="more"><Icon n="menu" size={23} />More</button></nav>
    <div id="more" popover="auto" className="sheet" ref={sheet}>{list}</div>
  </div></div>
}
type Hit = { label: string; note?: string; href: string }
/** Ctrl+K from anywhere: orders by number, name or phone; products; customers; pages. */
function Command({ base, find, items, ai }: { base: string; find?: string; items: NavItem[]; ai?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null), [q, setQ] = useState(''), [hits, setHits] = useState<Hit[]>([]), [at, setAt] = useState(0), r = useRouter(), seq = useRef(0)
  useEffect(() => { const open = () => { setQ(''); setHits([]); ref.current?.showModal() }, key = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); open() } }; addEventListener('find', open); addEventListener('keydown', key); return () => { removeEventListener('find', open); removeEventListener('keydown', key) } }, [])
  useEffect(() => { setAt(0); const s = q.trim(), mine = ++seq.current; if (s.length < 2 || !find) return setHits([]); const t = setTimeout(async () => { const d = await fetch(`${find}?q=${encodeURIComponent(s)}`).then((x) => x.json(), () => []); if (mine === seq.current) setHits(d) }, 130); return () => clearTimeout(t) }, [q, find])
  const pages: Hit[] = items.flatMap((i) => [{ label: i.label, href: base + (i.p === '/' ? '' : i.p) }, ...(i.kids ?? []).map(([p, l]) => ({ label: l, note: i.label, href: base + p }))]).filter((p) => !q || p.label.toLowerCase().includes(q.toLowerCase())).slice(0, q ? 4 : 8)
  const all = [...hits, ...pages, ...(ai && q.trim().length > 3 ? [{ label: `Ask the assistant: ${q.trim()}`, href: `${base}/assistant?q=${encodeURIComponent(q.trim())}` }] : [])], go = (h?: Hit) => { if (h) { ref.current?.close(); r.push(h.href) } }
  return <dialog ref={ref} className="dlg cmd" aria-label="Find" style={{ marginTop: '12vh' }} onClick={(e) => { if (e.target === ref.current) ref.current.close() }}><input autoFocus placeholder={base === '/ops' ? 'Store, owner or domain' : 'Order number, name, phone, product'} aria-label="Find" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setAt((i) => Math.min(all.length - 1, i + 1)) } if (e.key === 'ArrowUp') { e.preventDefault(); setAt((i) => Math.max(0, i - 1)) } if (e.key === 'Enter') go(all[at]) }} /><ul>{all.map((h, i) => <li key={h.href + i}><a href={h.href} data-on={i === at || undefined} onClick={(e) => { e.preventDefault(); go(h) }}>{h.label}{h.note && <small>{h.note}</small>}</a></li>)}{!all.length && <li className="mute" style={{ padding: '1rem' }}>Nothing found.</li>}</ul></dialog>
}
