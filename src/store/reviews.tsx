'use client'
import { useRouter } from 'next/navigation'
import { useRef, useState } from 'react'
import { date } from '#core/format.ts'
import type { Img } from '#core/types.ts'
import { Icon } from '#ui/icon.tsx'
import { shrink } from '#ui/shrink.ts'
import { post, shopSlug } from './bag.tsx'
import { Stars } from './tile.tsx'

export type ReviewView = { id: number; name: string; stars: number; body: string; images: Img[]; reply: string | null; created_at: Date | string; bought: boolean }
export const ReviewItem = ({ r, shop }: { r: ReviewView; shop: string }) => <li className="review"><div className="rowx apart"><b>{r.name}</b><Stars avg={r.stars} /></div><p className="mute small">{date(r.created_at)}{r.bought && ', bought here'}</p>{r.body && <p>{r.body}</p>}
  {r.images.length > 0 && <div className="snaps">{r.images.map((i) => <a key={i.src} href={`${i.src}/1280.webp`} target="_blank" rel="noopener"><img src={`${i.src}/240.webp`} alt={`Photo from ${r.name}`} width={88} height={88} loading="lazy" /></a>)}</div>}
  {r.reply && <blockquote><b>{shop}</b><p>{r.reply}</p></blockquote>}</li>
/** The first reviews are part of the page. This adds the rest, a few at a time. */
export function MoreReviews({ product, after, total, shop }: { product: number; after: number; total: number; shop: string }) {
  const [list, set] = useState<ReviewView[]>([]), [photos, setPhotos] = useState<ReviewView[] | null>(null), [busy, setBusy] = useState(false), [end, setEnd] = useState(false)
  const get = async (q: string) => { setBusy(true); const d = await fetch(`/api/store/${shopSlug()}/reviews?p=${product}${q}`).then((r) => r.json(), () => null); setBusy(false); return (d?.list ?? []) as ReviewView[] }
  return <>{list.length > 0 && <ul>{list.map((r) => <ReviewItem key={r.id} r={r} shop={shop} />)}</ul>}
    {photos && <div className="box"><p><b>With photos</b></p>{photos.length ? <ul>{photos.map((r) => <ReviewItem key={r.id} r={r} shop={shop} />)}</ul> : <p className="mute">Nobody has added a photo yet.</p>}</div>}
    <p className="rowx" style={{ paddingTop: '1rem' }}>{!end && <button type="button" className="btn quiet slim" disabled={busy} onClick={async () => { const more = await get(`&before=${list.at(-1)?.id ?? after}`); set([...list, ...more]); setEnd(more.length < 10) }}>{busy ? 'Loading…' : `More of the ${total} reviews`}</button>}{!photos && <button type="button" className="link" onClick={async () => setPhotos(await get('&photos=1'))}>Only with photos</button>}</p></>
}
/** Adds photos from the phone, resized before they are sent. Used for reviews and returns. */
export function PhotoPick({ token, value, onChange, label }: { token: string; value: Img[]; onChange: (v: Img[]) => void; label: string }) {
  const [busy, setBusy] = useState(false), [e, set] = useState(''), input = useRef<HTMLInputElement>(null)
  const take = async (files: File[]) => { setBusy(true); set(''); let now = value; for (const f of files.slice(0, 5 - value.length)) { const fd = new FormData(); fd.append('file', await shrink(f, 1600), f.name); fd.append('token', token); const r = await fetch(`/api/store/${shopSlug()}/photo`, { method: 'POST', body: fd }).then((x) => x.json(), () => ({ error: 'The photo did not go through. Check your connection.' })); if (r.error) { set(r.error); break } now = [...now, r]; onChange(now) } setBusy(false) }
  return <div className="snaps">{value.map((i) => <button type="button" key={i.src} aria-label="Remove this photo" onClick={() => onChange(value.filter((x) => x !== i))}><img src={`${i.src}/240.webp`} alt="" width={88} height={88} /><Icon n="x" size={16} /></button>)}
    {value.length < 5 && <button type="button" className="add" disabled={busy} onClick={() => input.current?.click()}>{busy ? <span className="spin" /> : <Icon n="upload" />}{busy ? 'Adding…' : label}</button>}<input ref={input} type="file" accept="image/*" multiple hidden onChange={(x) => { void take([...(x.target.files ?? [])]); x.target.value = '' }} />{e && <p className="bad small" role="alert">{e}</p>}</div>
}
const WORDS = ['', 'Poor', 'Not good', 'All right', 'Good', 'Love it']
export type ToReview = { product_id: number; title: string; variant: string; image: string | null; stars: number | null; body: string | null }
export function WriteReviews({ token, items, thanks }: { token: string; items: ToReview[]; thanks: string | null }) {
  return <section id="review" className="stack"><h2 style={{ fontSize: '1.3rem' }}>How do you like it?</h2>{thanks && <p className="small mute">{thanks}</p>}<ul className="stack">{items.map((i) => <One key={i.product_id} token={token} i={i} />)}</ul></section>
}
function One({ token, i }: { token: string; i: ToReview }) {
  const [stars, setStars] = useState(i.stars ?? 0), [open, setOpen] = useState(false), [body, setBody] = useState(i.body ?? ''), [images, setImages] = useState<Img[]>([]), [m, set] = useState<{ ok?: string; bad?: string }>({}), [busy, setBusy] = useState(false), r = useRouter()
  const save = async (e: React.FormEvent<HTMLFormElement>) => { e.preventDefault(); setBusy(true); const d = await post<{ shown: boolean; earned: number }>('review', { token, product: i.product_id, stars, body, images, name: new FormData(e.currentTarget).get('name') }); setBusy(false); if (d.error) return set({ bad: d.error }); set({ ok: `${d.shown ? 'Thank you. Your review is on the product page.' : 'Thank you. The shop will read it before it shows.'}${d.earned ? ' Your store credit has been added.' : ''}` }); setOpen(false); r.refresh() }
  return <li className="box stack" style={{ '--gap': '.7rem' } as any}>
    <div className="rowx" style={{ flexWrap: 'nowrap' }}>{i.image && <img src={`${i.image}/240.webp`} alt="" width={48} height={60} style={{ width: '3rem', borderRadius: 'calc(var(--r) / 2)' }} />}<div><b style={{ fontWeight: 600 }}>{i.title}</b>
      <div className="starpick" role="radiogroup" aria-label={`Stars for ${i.title}`}>{[1, 2, 3, 4, 5].map((n) => <button type="button" key={n} role="radio" aria-checked={stars === n} aria-label={`${n} ${n === 1 ? 'star' : 'stars'}, ${WORDS[n]}`} data-on={n <= stars || undefined} onClick={() => { setStars(n); setOpen(true); set({}) }}>★</button>)}<span className="small mute">{WORDS[stars]}</span></div></div></div>
    {m.ok && <p className="good small" role="status">{m.ok}</p>}
    {open ? <form className="stack" onSubmit={save} style={{ '--gap': '.8rem' } as any}><label className="f"><span>What should others know? <i>(optional)</i></span><textarea rows={3} maxLength={2000} value={body} onChange={(e) => setBody(e.target.value)} placeholder="How it fits, how it feels, how the colour looks" /></label><PhotoPick token={token} value={images} onChange={setImages} label="Add photos" /><label className="f"><span>Name to show <i>(optional)</i></span><input name="name" maxLength={40} autoComplete="given-name" /></label>{m.bad && <p className="bad small" role="alert">{m.bad}</p>}<div className="rowx"><button className="btn slim" disabled={busy}>{busy ? 'Sending…' : i.stars ? 'Update my review' : 'Post my review'}</button><button type="button" className="link" onClick={() => setOpen(false)}>Not now</button></div></form>
      : i.stars && !m.ok ? <p className="small mute">You reviewed this. <button type="button" className="link" onClick={() => setOpen(true)}>Change it</button></p> : null}
  </li>
}
