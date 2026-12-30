'use client'
import { startTransition, useActionState, useRef, useState } from 'react'
import { money, plural } from '#core/format.ts'
import { Icon } from '#ui/icon.tsx'
import type { Act } from '#ui/client.tsx'

/** Checks the file first and shows what will happen; nothing is saved until the second button. */
export function Importer({ action }: { action: Act }) {
  const [s, act, busy] = useActionState(action, {}), [file, setFile] = useState<File | null>(null), input = useRef<HTMLInputElement>(null), d = s.data, run = (f: File, go: boolean) => { const fd = new FormData(); fd.append('file', f); if (go) fd.append('go', '1'); startTransition(() => act(fd)) }
  const pick = (f?: File | null) => { if (f) { setFile(f); run(f, false) } }
  return <div className="stack"><button type="button" className="b big wide" style={{ minHeight: '7rem', borderStyle: 'dashed', flexDirection: 'column' }} disabled={busy} onClick={() => input.current?.click()} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); pick(e.dataTransfer.files[0]) }}>{busy ? <span className="spin" /> : <Icon n="upload" size={28} />}{busy ? (d ? 'Importing' : 'Reading the file') : file ? file.name : 'Choose a CSV file, or drop it here'}</button><input ref={input} type="file" accept=".csv,text/csv" hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = '' }} />
    {s.error && <p className="note bad" role="alert">{s.error}</p>}
    {d?.ready > 0 && !d.done && <div className="stack"><p className="note">{plural(d.ready, 'product')} with {plural(d.variants, 'option')} and {plural(d.photos, 'photo')} found. Products with the same address are updated, new ones are added.</p><ul>{d.sample.map((x: any) => <li key={x.title} className="line" style={{ gridTemplateColumns: '1fr auto auto' }}><span>{x.title}</span><span className="mute">{plural(x.n, 'option')}</span><span className="strong">{money(x.price)}</span></li>)}</ul><button type="button" className="b pri" disabled={busy} onClick={() => file && run(file, true)}>{busy && <span className="spin" />}Import {plural(d.ready, 'product')}</button></div>}
    {d?.done != null && <p className="note good">{plural(d.done, 'product')} imported. Photos are being fetched now and appear in a minute or two.</p>}
    {d?.ready === 0 && !d.errors.length && <p className="note warn">No products were found in that file.</p>}
    {d?.errors?.length > 0 && <div><h3>{plural(d.errors.length + d.more, 'row')} skipped</h3><ul className="small" style={{ paddingTop: '.4rem' }}>{d.errors.map((e: any, i: number) => <li key={i} className="mute">Row {e.row}: {e.message}</li>)}{d.more > 0 && <li className="mute">and {d.more} more</li>}</ul></div>}</div>
}
