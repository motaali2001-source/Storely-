'use client'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { ago } from '#core/format.ts'
import type { Notice } from '#core/notices.ts'
import { Icon, type IconName } from '#ui/icon.tsx'
import { PushSwitch } from '#ui/push.tsx'
import { bellList, bellOff, bellOn } from './actions/bell.ts'

const ICON: Record<Notice['kind'], IconName> = { order: 'bag', attention: 'alert', return: 'return', review: 'star', stock: 'box', campaign: 'megaphone', webhook: 'code', day: 'chart', news: 'megaphone', support: 'help' }
export function BellButton({ n, className }: { n: number; className?: string }) { return <button type="button" className={className} aria-label={n ? `${n} new notices` : 'Notices'} onClick={() => dispatchEvent(new Event('bell'))}><Icon n="bell" />{n > 0 && <span className="n">{n > 9 ? '9+' : n}</span>}</button> }
export function Bell({ slug, vapid }: { slug: string; vapid: string }) {
  const ref = useRef<HTMLDialogElement>(null), [list, set] = useState<Notice[] | null>(null), r = useRouter()
  useEffect(() => { const open = () => { set(null); ref.current?.showModal(); void bellList(slug).then((x) => { set(x); r.refresh() }) }; addEventListener('bell', open); return () => removeEventListener('bell', open) }, [slug, r])
  return <dialog ref={ref} className="dlg bell" aria-label="Notices" onClick={(e) => { if (e.target === ref.current) ref.current.close() }}><header><h2>Notices</h2><button type="button" className="b bare sq" aria-label="Close" onClick={() => ref.current?.close()}><Icon n="x" /></button></header>
    <div className="list">{!list ? <p className="doing" style={{ padding: '1.5rem 1.1rem' }}><span className="spin" />One moment</p> : list.length ? <ul>{list.map((n) => <li key={n.id}><a href={`/admin/${slug}${n.href === '/' ? '' : n.href}`} data-fresh={n.fresh || undefined} onClick={(e) => { e.preventDefault(); ref.current?.close(); r.push(`/admin/${slug}${n.href === '/' ? '' : n.href}`) }}><Icon n={ICON[n.kind] ?? 'bell'} size={20} /><span><b>{n.title}</b>{n.body && <span>{n.body}</span>}<small>{ago(n.created_at)}</small></span></a></li>)}</ul> : <p className="mute" style={{ padding: '1.5rem 1.1rem' }}>Nothing yet. New orders, returns, reviews and problems show up here.</p>}</div>
    <footer><PushSwitch vapid={vapid} on={(sub) => bellOn(slug, sub)} off={(e) => bellOff(slug, e)} /></footer></dialog>
}
