'use client'
import { createContext, startTransition, useActionState, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { count, cx, dateShort, moneyRound, moneyShort } from '#core/format.ts'
import { Icon, type IconName } from './icon.tsx'

export type FormState = { ok?: string; error?: string; field?: string; at?: number; data?: any }
export type Act = (prev: FormState, f: FormData) => Promise<FormState>
const Ctx = createContext<{ state: FormState; busy: boolean }>({ state: {}, busy: false })
export const useForm = () => useContext(Ctx)

// ───── Messages ─────
let say: (m: { text: string; bad?: boolean } | null) => void = () => {}
export const toast = (text: string, bad?: boolean) => say({ text, bad })
export function Toaster() {
  const [m, set] = useState<{ text: string; bad?: boolean; k: number } | null>(null)
  useEffect(() => { let t: ReturnType<typeof setTimeout>; say = (x) => { clearTimeout(t); if (!x) return set(null); set({ ...x, k: Date.now() }); t = setTimeout(() => set(null), x.bad ? 7000 : 3200) }; return () => clearTimeout(t) }, [])
  return <div role="status" aria-live="polite">{m && <div key={m.k} className={cx('toast', m.bad && 'bad')}><Icon n={m.bad ? 'alert' : 'check'} size={19} />{m.text}</div>}</div>
}

/** A form that keeps what you typed when something needs fixing, and points at the field. */
export function ActionForm({ action, children, className, onDone, confirm: ask, quiet }: { action: Act; children: ReactNode; className?: string; onDone?: (s: FormState) => void; confirm?: string; quiet?: boolean }) {
  const ref = useRef<HTMLFormElement>(null), done = useRef(onDone)
  done.current = onDone
  // The message is shown from here, not from an effect: a successful "Accept" often replaces the very button that was pressed.
  const [state, act, busy] = useActionState(async (prev: FormState, f: FormData) => {
    const r = (await action(prev, f)) ?? {}
    // Once it works, a complaint about the last try must not stay on the screen.
    if (r.error) toast(r.error, true); else { if (r.ok && !quiet) toast(r.ok); else say(null); done.current?.(r) }
    return r
  }, {})
  useEffect(() => { if (state.error && state.field) ref.current?.querySelector<HTMLElement>(`[name="${state.field}"]`)?.focus() }, [state])
  return <Ctx value={{ state, busy }}><form ref={ref} className={className} onSubmit={(e) => { e.preventDefault(); if (ask && !confirm(ask)) return; const fd = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter); startTransition(() => act(fd)) }}>{children}</form></Ctx>
}
export function Submit({ children, className = 'b pri', name, value, icon }: { children: ReactNode; className?: string; name?: string; value?: string; icon?: IconName }) {
  const { busy } = useForm()
  return <button className={className} disabled={busy} name={name} value={value}>{busy ? <span className="spin" /> : icon && <Icon n={icon} size={18} />}{children}</button>
}
/** One button, one action: "Accept", "Mark packed", "Remove". */
export function Do({ action, children, className = 'b sm', confirm, fields, icon }: { action: Act; children: ReactNode; className?: string; confirm?: string; fields?: Record<string, string | number>; icon?: IconName }) {
  return <ActionForm action={action} confirm={confirm}>{Object.entries(fields ?? {}).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}<Submit className={className} icon={icon}>{children}</Submit></ActionForm>
}

// ───── Fields ─────
export type Spec = { k: string; label: string; type?: 'text' | 'money' | 'number' | 'percent' | 'textarea' | 'select' | 'switch' | 'password' | 'tel' | 'email' | 'url' | 'datetime-local' | 'date' | 'color'; hint?: string; options?: readonly (readonly [string, string])[]; placeholder?: string; req?: boolean; full?: boolean; pre?: string; post?: string; rows?: number; max?: number; auto?: string }
export function Field({ s, value }: { s: Spec; value?: unknown }) {
  const { state } = useForm(), bad = state.field === s.k && !!state.error, id = useId(), v = value == null ? '' : String(value)
  const common = { name: s.k, id, defaultValue: v, placeholder: s.placeholder, required: s.req, 'aria-invalid': bad || undefined, maxLength: s.max, autoComplete: s.auto ?? 'off' }
  if (s.type === 'switch') return <label className={cx('sw', s.full && 'full')}><input type="checkbox" name={s.k} role="switch" defaultChecked={!!value} /><span className="strong">{s.label}</span>{s.hint && <small>{s.hint}</small>}</label>
  const pre = s.type === 'money' ? '₹' : s.pre, post = s.type === 'percent' ? '%' : s.post
  const input = s.type === 'textarea' ? <textarea {...common} rows={s.rows ?? 3} /> : s.type === 'select' ? <select {...common}>{s.options?.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
    : <input {...common} type={s.type === 'money' || s.type === 'percent' || s.type === 'number' ? 'text' : (s.type ?? 'text')} inputMode={s.type === 'money' || s.type === 'percent' ? 'decimal' : s.type === 'number' ? 'numeric' : undefined} />
  return <div className={cx('fld', s.full && 'full')}><label className="lab" htmlFor={id}>{s.label}{!s.req && s.hint === undefined && s.type !== 'select' && s.type !== 'color' ? '' : ''}</label>{pre || post ? <span className="pre">{pre && <i>{pre}</i>}{input}{post && <i>{post}</i>}</span> : input}{bad ? <em role="alert">{state.error}</em> : s.hint && <small>{s.hint}</small>}</div>
}
export const Fields = ({ specs, values = {} }: { specs: Spec[]; values?: Record<string, unknown> }) => <div className="cols">{specs.map((s) => <Field key={s.k} s={s} value={values[s.k]} />)}</div>

// ───── Dialogs ─────
export function Dialog({ label, title, children, className = 'b', icon, open: start }: { label: ReactNode; title: string; children: ReactNode | ((close: () => void) => ReactNode); className?: string; icon?: IconName; open?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null), [on, set] = useState(false), close = () => ref.current?.close()
  useEffect(() => { if (start) { set(true); ref.current?.showModal() } }, [start])
  return <><button type="button" className={className} onClick={() => { set(true); ref.current?.showModal() }}>{icon && <Icon n={icon} size={18} />}{label}</button>
    <dialog ref={ref} className="dlg" onClose={() => set(false)} onClick={(e) => { if (e.target === ref.current) close() }}><header><h2>{title}</h2><button type="button" className="b bare sq" onClick={close} aria-label="Close"><Icon n="x" /></button></header>{on && <div className="pad">{typeof children === 'function' ? children(close) : children}</div>}</dialog></>
}
/** A dialog with a form in it, which closes itself when the save works. */
export function FormDialog({ label, title, action, specs, values, submit = 'Save', className, icon, children, hidden, open }: { label: ReactNode; title: string; action: Act; specs?: Spec[]; values?: Record<string, unknown>; submit?: string; className?: string; icon?: IconName; children?: ReactNode; hidden?: Record<string, string | number>; open?: boolean }) {
  return <Dialog label={label} title={title} className={className} icon={icon} open={open}>{(close) => <ActionForm action={action} onDone={close} className="stack">{Object.entries(hidden ?? {}).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}{specs && <Fields specs={specs} values={values} />}{children}<div className="rowx" style={{ justifyContent: 'flex-end' }}><button type="button" className="b" onClick={close}>Close</button><Submit>{submit}</Submit></div></ActionForm>}</Dialog>
}
export function CopyBox({ text, label }: { text: string; label?: string }) {
  const [ok, set] = useState(false)
  return <div className="fld">{label && <span>{label}</span>}<span className="pre"><input readOnly value={text} onFocus={(e) => e.target.select()} aria-label={label ?? 'Copy'} /><button type="button" className="b bare sm" onClick={() => { void navigator.clipboard.writeText(text); set(true); setTimeout(() => set(false), 1500) }}><Icon n={ok ? 'check' : 'copy'} size={17} />{ok ? 'Copied' : 'Copy'}</button></span></div>
}
export function AutoSubmit({ children }: { children: ReactNode }) { return <span style={{ display: 'contents' }} onChange={(e) => (e.target as HTMLElement).closest('form')?.requestSubmit()}>{children}</span> }
export function Refresh({ every }: { every: number }) { const r = useRouter(); useEffect(() => { const t = setInterval(() => document.visibilityState === 'visible' && r.refresh(), every); return () => clearInterval(t) }, [r, every]); return null }
export function ModeSwitch({ className }: { className?: string }) {
  return <button type="button" className={className} onClick={() => { const r = document.documentElement, dark = r.dataset.mode ? r.dataset.mode === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches; r.dataset.mode = dark ? 'light' : 'dark'; try { localStorage.setItem('mode', r.dataset.mode) } catch { /* fine */ } }}><Icon n="moon" size={19} />Light or dark</button>
}
/** Runs before first paint, so a saved dark mode never flashes white. */
export const modeScript = `try{var m=localStorage.getItem('mode');if(m)document.documentElement.dataset.mode=m}catch(e){}`

// ───── Charts ─────
export const nice = (max: number) => { if (max <= 0) return 1; const p = 10 ** Math.floor(Math.log10(max)); return [1, 2, 2.5, 5, 10].map((m) => m * p).find((v) => v >= max)! }
export type Series = { key: string; label: string; money?: boolean; total: ReactNode; delta: ReactNode; values: number[] }
/** Headline numbers that double as the chart's switch: tap "Orders" and the line shows orders. */
export function Trend({ days, series }: { days: string[]; series: Series[] }) {
  const [at, setAt] = useState(0), [hover, setHover] = useState<number | null>(null), s = series[at]!, [W, setW] = useState(760), H = 210, L = 46, B = 24, T = 8, n = days.length, box = useRef<SVGSVGElement>(null)
  useEffect(() => { const el = box.current?.parentElement; if (!el) return; const ro = new ResizeObserver(() => { const c = getComputedStyle(el); setW(Math.max(260, el.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight))) }); ro.observe(el); return () => ro.disconnect() }, [])
  const f = (v: number) => (s.money ? moneyRound(v) : count(v)), axis = (v: number) => (s.money ? moneyShort(v) : count(v)), peak = Math.max(0, ...s.values), top = nice(s.money ? peak || 100000 : Math.max(peak, 4)), x = (i: number) => L + (n < 2 ? (W - L) / 2 : (i * (W - L - 6)) / (n - 1)), y = (v: number) => T + (H - T - B) * (1 - v / top)
  const path = useMemo(() => s.values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(''), [s, n, top, W]) // eslint-disable-line react-hooks/exhaustive-deps
  const move = (e: React.PointerEvent) => { const r = box.current!.getBoundingClientRect(); setHover(Math.max(0, Math.min(n - 1, Math.round((((e.clientX - r.left) / r.width) * W - L) / ((W - L - 6) / Math.max(1, n - 1)))))) }
  const i = hover ?? n - 1, step = Math.max(1, Math.ceil(n / Math.max(3, Math.floor(W / 115))))
  return <><div className="tiles">{series.map((t, k) => <button type="button" key={t.key} aria-pressed={k === at} onClick={() => setAt(k)} className="fig-b"><span className="fig"><span>{t.label}</span><b>{t.total}</b>{t.delta}</span></button>)}</div>
    {n > 1 && <><div className="chart"><svg ref={box} viewBox={`0 0 ${W} ${H}`} height={H} role="img" aria-label={`${s.label} by day`} tabIndex={0} onPointerMove={move} onPointerLeave={() => setHover(null)} onKeyDown={(e) => { if (e.key === 'ArrowLeft') setHover(Math.max(0, i - 1)); if (e.key === 'ArrowRight') setHover(Math.min(n - 1, i + 1)) }}>
      {[0, 0.5, 1].map((t) => <g key={t}><line x1={L} x2={W} y1={y(top * t)} y2={y(top * t)} stroke="var(--line)" /><text x={L - 8} y={y(top * t) + 4} textAnchor="end">{axis(top * t)}</text></g>)}
      {days.map((d, k) => (n - 1 - k) % step === 0 && <text key={d} x={x(k)} y={H - 5} textAnchor={k === n - 1 ? 'end' : 'middle'}>{dateShort(d + 'T12:00:00+05:30')}</text>)}
      <path d={`${path}L${x(n - 1)} ${y(0)}L${x(0)} ${y(0)}Z`} fill="var(--jamun)" opacity=".1" /><path d={path} fill="none" stroke="var(--jamun)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      {hover != null && <line x1={x(i)} x2={x(i)} y1={T} y2={y(0)} stroke="var(--edge)" />}<circle cx={x(i)} cy={y(s.values[i]!)} r="4.5" fill="var(--jamun)" stroke="var(--panel)" strokeWidth="2" />
    </svg>{hover != null && <div className="tip" style={{ left: `clamp(.5rem, ${(x(i) / W) * 100}%, calc(100% - 9rem))` }}><b>{f(s.values[i]!)}</b>{dateShort(days[i]! + 'T12:00:00+05:30')}</div>}</div>
      <details className="tab"><summary>Show as a table</summary><div className="tw"><table className="tbl"><thead><tr><th>Day</th>{series.map((t) => <th className="num" key={t.key}>{t.label}</th>)}</tr></thead><tbody>{[...days].reverse().map((d, k) => <tr key={d}><td>{dateShort(d + 'T12:00:00+05:30')}</td>{series.map((t) => <td className="num" key={t.key}>{t.money ? moneyRound(t.values[n - 1 - k]!) : count(t.values[n - 1 - k]!)}</td>)}</tr>)}</tbody></table></div></details></>}
  </>
}
