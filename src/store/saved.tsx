'use client'
// Saved and recently seen products. They live on the phone, and follow a signed-in person to their other phone.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { Card } from '#core/types.ts'
import { Icon } from '#ui/icon.tsx'
import { post } from './bag.tsx'
import { A } from './link.tsx'
import { Grid } from './tile.tsx'

const NONE: number[] = [], subs = new Set<() => void>()
let slug = '', ids: number[] = NONE, wait: ReturnType<typeof setTimeout> | undefined
const nums = (key: string): number[] => { try { const x = JSON.parse(localStorage.getItem(key) ?? '[]'); return Array.isArray(x) ? x.filter(Number.isSafeInteger) : [] } catch { return [] } }
const keep = (key: string, v: number[]) => { try { localStorage.setItem(key, JSON.stringify(v)) } catch { /* private mode */ } }
const set = (v: number[]) => { ids = v; keep(`saved:${slug}`, v); subs.forEach((f) => f()) }
export function bootSaved(s: string) { if (slug !== s) { slug = s; ids = nums(`saved:${s}`); subs.forEach((f) => f()) } }
export const useSaved = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f) }, () => ids, () => NONE)
export async function mergeSaved() { const r = await post<{ saved: number[] }>('save', { ids, merge: true }); if (r.saved) set(r.saved.map(Number)) }
function toggle(id: number) { set(ids.includes(id) ? ids.filter((x) => x !== id) : [id, ...ids].slice(0, 200)); clearTimeout(wait); wait = setTimeout(() => void post('save', { ids }), 800) }

export function Heart({ id, title, label }: { id: number; title: string; label?: boolean }) {
  const on = useSaved().includes(id)
  return <button type="button" className={label ? 'btn quiet slim' : 'heart'} aria-pressed={on} aria-label={`${on ? 'Saved' : 'Save'}: ${title}`} onClick={() => toggle(id)}><Icon n="heart" size={label ? 19 : 21} fill={on} />{label && (on ? 'Saved' : 'Save')}</button>
}
export function SavedLink({ base }: { base: string }) { const n = useSaved().length; return <A href={`${base}/saved`} className="round" aria-label={`Saved products${n ? `, ${n}` : ''}`}><Icon n="heart" size={23} fill={n > 0} />{n > 0 && <span className="count" aria-hidden>{n}</span>}</A> }

const load = async (list: number[]): Promise<Card[]> => (list.length ? ((await fetch(`/api/store/${slug}/cards?ids=${list.join(',')}`).then((r) => r.json(), () => null))?.cards ?? []) : [])
export function SavedList({ base }: { base: string }) {
  const list = useSaved(), [cards, setCards] = useState<Card[] | null>(null), key = list.slice(0, 60).join()
  useEffect(() => { let on = true; void load(key ? key.split(',').map(Number) : []).then((c) => on && setCards(c)); return () => { on = false } }, [key])
  if (cards && !cards.length) return <div className="empty"><Icon n="heart" size={40} /><h2>Nothing saved yet</h2><p>Tap the heart on anything you like. It waits for you here.</p><A className="btn" href={`${base}/c/all`}>Start shopping</A></div>
  return cards ? <Grid cards={cards.filter((c) => list.includes(c.id))} base={base} /> : <p className="mute" style={{ minHeight: '50vh' }}>Getting your list…</p>
}
/** Remembers this product, and shows the ones before it once the shopper scrolls near. */
export function Seen({ base, id }: { base: string; id: number }) {
  const [cards, setCards] = useState<Card[]>([]), at = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const s = slug || location.pathname, key = `seen:${s}`, old = nums(key).filter((x) => x !== id)
    keep(key, [id, ...old].slice(0, 12))
    if (!old.length || !at.current) return
    const io = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { io.disconnect(); void load(old.slice(0, 8)).then(setCards) } }, { rootMargin: '600px' })
    io.observe(at.current); return () => io.disconnect()
  }, [id])
  return <div ref={at}>{cards.length > 1 && <section className="sec"><div className="wrap"><div className="head"><h2>You looked at these</h2></div><Grid cards={cards.slice(0, 4)} base={base} className="strip" eager={0} /></div></section>}</div>
}
export function Share({ title }: { title: string }) {
  const [done, set] = useState(false)
  return <button type="button" className="btn quiet slim" onClick={async () => { const url = location.origin + location.pathname; try { if (navigator.share) await navigator.share({ title, url }); else { await navigator.clipboard.writeText(url); set(true); setTimeout(() => set(false), 1800) } } catch { /* they closed the share sheet */ } }}><Icon n={done ? 'check' : 'share'} size={19} /><span aria-live="polite">{done ? 'Link copied' : 'Share'}</span></button>
}
