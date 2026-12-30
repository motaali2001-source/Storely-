'use client'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { Icon } from '#ui/icon.tsx'

/** Type a word, press Enter or comma. Paste "S, M, L" and get three. */
export function TagInput({ value, onChange, placeholder, label, suggest }: { value: string[]; onChange: (v: string[]) => void; placeholder?: string; label: string; suggest?: string[] }) {
  const [t, set] = useState(''), id = `s-${label.replace(/\W/g, '')}`
  const add = (s: string) => { const w = s.split(',').map((x) => x.trim()).filter((x) => x && !value.some((v) => v.toLowerCase() === x.toLowerCase())); if (w.length) onChange([...value, ...new Set(w)]); set('') }
  return <div className="tagin">{value.map((v) => <span key={v}>{v}<button type="button" onClick={() => onChange(value.filter((x) => x !== v))} aria-label={`Remove ${v}`}><Icon n="x" size={14} /></button></span>)}
    <input value={t} aria-label={label} placeholder={value.length ? '' : placeholder} list={suggest ? id : undefined} enterKeyHint="enter" onChange={(e) => (e.target.value.includes(',') ? add(e.target.value) : set(e.target.value))} onBlur={() => t.trim() && add(t)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (t.trim()) add(t) } if (e.key === 'Backspace' && !t && value.length) onChange(value.slice(0, -1)) }} />{suggest && <datalist id={id}>{suggest.filter((x) => !value.includes(x)).map((x) => <option key={x} value={x} />)}</datalist>}</div>
}
/** Next keeps recently visited pages alive in the background. After "Add product" this opens the new item and empties the form, so the next one starts clean. */
export function useFresh() {
  const [k, set] = useState(0), r = useRouter()
  return [k, (s: { data?: { to?: string } }) => { if (s.data?.to) { r.push(s.data.to); set((n) => n + 1) } }] as const
}
/** Warns before a page with unsaved changes is closed. */
export function useGuard(dirty: boolean) {
  useEffect(() => { if (!dirty) return; const f = (e: BeforeUnloadEvent) => { e.preventDefault() }; addEventListener('beforeunload', f); return () => removeEventListener('beforeunload', f) }, [dirty])
}
/** How the page looks in Google's results. */
export function Serp({ url, title, text }: { url: string; title: string; text: string }) {
  const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).replace(/\s+\S*$/, '')} …` : s)
  return <div className="serp"><p className="u">{url.replace(/^https?:\/\//, '').split('/').filter(Boolean).join(' › ')}</p><p className="t">{cut(title, 60)}</p><p className="d">{cut(text, 155) || 'Write a description to control what Google shows here.'}</p></div>
}
export const Counter = ({ n, max }: { n: number; max: number }) => <small className={n > max ? 'warn' : ''}>{n} of {max} letters{n > max ? '. Google will cut this short.' : ''}</small>
