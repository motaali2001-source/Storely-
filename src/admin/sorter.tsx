'use client'
import { startTransition, useEffect, useState, type ReactNode } from 'react'
import { toast, type Act } from '#ui/client.tsx'
import { Icon } from '#ui/icon.tsx'

/** A list you reorder by dragging, or with the arrows on a phone and keyboard. Saves by itself. */
export function Sorter({ items, action }: { items: { id: number; node: ReactNode }[]; action: Act }) {
  const [list, set] = useState(items), [drag, setDrag] = useState<number | null>(null)
  useEffect(() => { set(items) }, [items])
  const save = (l: typeof list) => { set(l); const fd = new FormData(); fd.append('ids', l.map((i) => i.id).join(',')); startTransition(async () => { const r = await action({}, fd); if (r.error) toast(r.error, true) }) }
  const move = (a: number, b: number) => { if (b < 0 || b >= list.length || a === b) return; const l = [...list], [x] = l.splice(a, 1); l.splice(b, 0, x!); save(l) }
  return <ul className="sorter">{list.map((i, n) => <li key={i.id} draggable onDragStart={() => setDrag(n)} onDragOver={(e) => e.preventDefault()} onDrop={() => { if (drag != null) move(drag, n); setDrag(null) }} data-drag={drag === n || undefined}><Icon n="drag" size={18} className="grip" />{i.node}<span className="mv"><button type="button" className="b bare sq sm" aria-label="Move up" disabled={!n} onClick={() => move(n, n - 1)}><Icon n="down" size={18} className="flip" /></button><button type="button" className="b bare sq sm" aria-label="Move down" disabled={n === list.length - 1} onClick={() => move(n, n + 1)}><Icon n="down" size={18} /></button></span></li>)}</ul>
}
