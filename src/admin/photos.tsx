'use client'
import { useRef, useState } from 'react'
import type { Img } from '#core/types.ts'
import { toast } from '#ui/client.tsx'
import { Icon } from '#ui/icon.tsx'
import { shrink } from '#ui/shrink.ts'

export async function upload(slug: string, f: File, why = ''): Promise<Img | null> {
  const fd = new FormData(); fd.append('file', await shrink(f), f.name)
  const r = await fetch(`/admin/${slug}/upload${why && `?for=${why}`}`, { method: 'POST', body: fd }).then((x) => x.json(), () => ({ error: 'Upload failed. Check your connection.' }))
  if (r.error) { toast(r.error, true); return null }
  return r
}
export function Photos({ slug, value, onChange }: { slug: string; value: Img[]; onChange: (v: Img[]) => void }) {
  const [busy, setBusy] = useState(0), [drag, setDrag] = useState<number | null>(null), input = useRef<HTMLInputElement>(null), now = useRef(value); now.current = value
  const take = async (files: File[]) => { for (const f of files.filter((x) => x.type.startsWith('image/')).slice(0, 20)) { setBusy((n) => n + 1); const i = await upload(slug, f); if (i) onChange((now.current = [...now.current, i])); setBusy((n) => n - 1) } }
  const move = (a: number, b: number) => { const v = [...value], [x] = v.splice(a, 1); v.splice(b, 0, x!); onChange(v) }
  return <div onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (e.dataTransfer.files.length) void take([...e.dataTransfer.files]) }}>
    <ul className="shots">{value.map((i, n) => <li key={i.src} draggable onDragStart={() => setDrag(n)} onDragOver={(e) => e.preventDefault()} onDrop={() => { if (drag != null && drag !== n) move(drag, n); setDrag(null) }}><img src={`${i.src}/240.webp`} alt="" width={i.w} height={i.h} />{n === 0 && <span className="badge">Main</span>}<span className="acts">{n > 0 && <button type="button" onClick={() => move(n, n - 1)} aria-label="Move earlier"><Icon n="back" size={16} /></button>}<button type="button" onClick={() => onChange(value.filter((x) => x !== i))} aria-label="Remove photo"><Icon n="trash" size={16} /></button></span><input className="in" aria-label="Describe this photo" placeholder="Describe it" value={i.alt ?? ''} onChange={(e) => onChange(value.map((x) => (x === i ? { ...x, alt: e.target.value } : x)))} /></li>)}
      <li><button type="button" className="add" onClick={() => input.current?.click()} disabled={busy > 0}>{busy ? <span className="spin" /> : <Icon n="upload" />}{busy ? `Uploading ${busy}` : 'Add photos'}</button></li></ul>
    <input ref={input} type="file" accept="image/*" multiple hidden onChange={(e) => { void take([...(e.target.files ?? [])]); e.target.value = '' }} /><p className="mute small">Drag to reorder. A few words about each photo help Google and people who cannot see it.</p></div>
}
/** One photo, for banners, logos and covers. */
export function OnePhoto({ slug, value, onChange, label }: { slug: string; value: string | null | undefined; onChange: (v: string) => void; label: string }) {
  const [busy, set] = useState(false), input = useRef<HTMLInputElement>(null)
  return <div className="fld"><span>{label}</span><span className="rowx nowr">{value && <img src={`${value}/240.webp`} alt="" className="pic" style={{ width: '4.5rem', height: '3.2rem' }} />}<button type="button" className="b sm" disabled={busy} onClick={() => input.current?.click()}>{busy ? <span className="spin" /> : <Icon n="upload" size={17} />}{value ? 'Change' : 'Add photo'}</button>{value && <button type="button" className="b sm bare" onClick={() => onChange('')}>Remove</button>}</span><input ref={input} type="file" accept="image/*" hidden onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) { set(true); const i = await upload(slug, f); set(false); if (i) onChange(i.src) } }} /></div>
}
