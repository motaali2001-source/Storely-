'use client'
import { useEffect, useRef, useState } from 'react'
import { moneyRound, moneyShort } from '#core/format.ts'
import type { Growth } from '#core/platform.ts'
import { nice } from '#ui/client.tsx'

const PARTS = [['fresh', 'New stores', 1], ['up', 'Moved to a bigger plan', 1], ['lost', 'Stopped paying', -1], ['down', 'Moved to a smaller plan', -1]] as const
const name = (m: string, o: Intl.DateTimeFormatOptions = { month: 'short' }) => new Intl.DateTimeFormat('en-IN', { ...o, timeZone: 'UTC' }).format(new Date(`${m}-01T00:00:00Z`))
/** What came in above the line, what went away below it. */
export function Moves({ rows }: { rows: Growth[] }) {
  const box = useRef<SVGSVGElement>(null), [W, setW] = useState(760), [at, set] = useState<number | null>(null), H = 230, L = 46, T = 10, B = 24, max = nice(Math.max(100, ...rows.map((r) => r.fresh + r.up))), min = Math.max(...rows.map((r) => r.lost + r.down), 0), y0 = T + ((H - T - B) * max) / (max + min), k = (H - T - B) / (max + min), step = (W - L) / rows.length, w = Math.min(46, step * 0.56), every = Math.ceil(rows.length / Math.max(3, Math.floor((W - L) / 58)))
  useEffect(() => { const el = box.current?.parentElement; if (!el) return; const ro = new ResizeObserver(() => { const c = getComputedStyle(el); setW(Math.max(260, el.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight))) }); ro.observe(el); return () => ro.disconnect() }, [])
  const bar = (r: Growth, i: number) => { const x = L + step * i + (step - w) / 2, box = (v: number, y: number, c: number, up: boolean, end: boolean) => { const h = Math.max(0, v * k - (end ? 0 : 1)); return h > 0.4 && <path key={c} fill={`var(--m${c})`} d={up ? `M${x} ${y}v${-h}${end ? `q0 -3 3 -3h${w - 6}q3 0 3 3` : `h${w}`}v${h}z` : `M${x} ${y}v${h}${end ? `q0 3 3 3h${w - 6}q3 0 3 -3` : `h${w}`}v${-h}z`} /> }
    return <g key={r.month}>{box(r.fresh, y0, 1, true, !r.up)}{box(r.up, y0 - r.fresh * k - 1, 2, true, true)}{box(r.lost, y0, 3, false, !r.down)}{box(r.down, y0 + r.lost * k + 1, 4, false, true)}<rect data-hit x={L + step * i} y={0} width={step} height={H} onPointerEnter={() => set(i)} onPointerLeave={() => set(null)} /></g> }
  const r = at == null ? null : rows[at]!
  return <div className="moves"><div className="key">{PARTS.map(([p, l], i) => <span key={p}><i style={{ background: `var(--m${i + 1})` }} />{l}</span>)}</div>
    <div className="chart"><svg ref={box} viewBox={`0 0 ${W} ${H}`} height={H} role="img" aria-label="Monthly income won and lost, by month">{[max, max / 2].map((v) => <g key={v}><line x1={L} x2={W} y1={y0 - v * k} y2={y0 - v * k} stroke="var(--line)" /><text x={L - 8} y={y0 - v * k + 4} textAnchor="end">{moneyShort(v)}</text></g>)}{rows.map(bar)}<line x1={L} x2={W} y1={y0} y2={y0} stroke="var(--edge)" />{rows.map((x, i) => (rows.length - 1 - i) % every === 0 && <text key={x.month} x={L + step * (i + 0.5)} y={H - 5} textAnchor="middle">{name(x.month)}</text>)}</svg>
      {r && <div className="tip" style={{ left: `clamp(.5rem, ${((L + step * (at! + 0.5)) / W) * 100}%, calc(100% - 15rem))` }}><b>{name(r.month, { month: 'long', year: 'numeric' })}</b>{PARTS.filter(([p]) => r[p]).map(([p, l, s]) => <span key={p} style={{ display: 'block' }}>{l}: {s < 0 && '−'}{moneyRound(r[p])}</span>)}{!PARTS.some(([p]) => r[p]) && 'No change'}</div>}</div>
    <details className="tab"><summary>Show as a table</summary><div className="tw"><table className="tbl"><thead><tr><th>Month</th>{PARTS.map(([p, l]) => <th key={p} className="num">{l}</th>)}<th className="num">Income</th><th className="num">Paying stores</th></tr></thead><tbody>{[...rows].reverse().map((x) => <tr key={x.month}><td className="nowrap">{name(x.month, { month: 'long', year: 'numeric' })}</td>{PARTS.map(([p, , s]) => <td key={p} className="num">{x[p] ? `${s < 0 ? '−' : ''}${moneyRound(x[p])}` : ''}</td>)}<td className="num strong">{moneyRound(x.end)}</td><td className="num">{x.paying}</td></tr>)}</tbody></table></div></details></div>
}
