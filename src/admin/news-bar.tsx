'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useState, startTransition } from 'react'
import { cx } from '#core/format.ts'
import { Icon } from '#ui/icon.tsx'
import { newsRead } from './actions/help.ts'
/** News waits on the first page; a warning is on every page. Closing one closes it for this person, on every device. */
export function NewsBar({ slug, id, title, body, href, warn }: { slug: string; id: number; title: string; body: string; href: string | null; warn: boolean }) {
  const [gone, set] = useState(false), home = usePathname() === `/admin/${slug}`, to = href && (href.startsWith('/') ? `/admin/${slug}${href === '/' ? '' : href}` : href)
  return gone || (!warn && !home) ? null : <aside className={cx('newsbar', warn && 'warn')}><Icon n={warn ? 'alert' : 'megaphone'} size={21} /><div><b className="strong">{title}</b>{body && <p>{body}</p>}{to && (to.startsWith('/') ? <Link className="link" href={to}>Open it</Link> : <a className="link" href={to} target="_blank" rel="noopener">Read more</a>)}</div><button type="button" className="b bare sq" aria-label="Close this message" onClick={() => { set(true); startTransition(() => newsRead(slug, id)) }}><Icon n="x" size={18} /></button></aside>
}
