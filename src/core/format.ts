// Formatting shared by server and browser. No imports, so it adds almost nothing to the page.
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })
const inr2 = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2 })
export const money = (paise: number) => (paise % 100 ? inr2 : inr).format(paise / 100)
/** Totals and averages: whole rupees, because nobody reads the paise in ₹7,49,857.63. */
export const moneyRound = (paise: number) => inr.format(Math.round(paise / 100))
const num = new Intl.NumberFormat('en-IN')
export const count = (n: number) => num.format(n)
export const plural = (n: number, one: string, many = `${one}s`) => `${num.format(n)} ${n === 1 ? one : many}`
/** 1,24,500 paise-rupees in the short form shopkeepers use: ₹12.4K, ₹3.2L, ₹1.1Cr */
export function moneyShort(paise: number) {
  const r = paise / 100, a = Math.abs(r)
  const f = (v: number, s: string) => `₹${v >= 100 ? Math.round(v) : Math.round(v * 10 + 1e-6) / 10}${s}`
  return a >= 1e7 ? f(r / 1e7, 'Cr') : a >= 1e5 ? f(r / 1e5, 'L') : a >= 1e4 ? f(r / 1e3, 'K') : `₹${num.format(Math.round(r))}`
}
/** "1,299.50" or "1299" typed by a person → paise. Empty → null. */
export function paise(v: unknown): number | null {
  const s = String(v ?? '').replace(/[₹,\s]/g, '')
  if (!s) return null
  const n = Number(s)
  return Number.isFinite(n) ? Math.round(n * 100) : null
}
export const rupees = (p: number | null | undefined) => (p == null ? '' : p % 100 ? (p / 100).toFixed(2) : String(p / 100))

export const slugify = (s: string, max = 70) =>
  s.normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f]/g, '').replace(/&/g, ' and ').replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, max).replace(/-+$/, '')

/** Indian mobile number → 91XXXXXXXXXX. Other countries keep their code. Invalid → null. */
export function phone(v: unknown): string | null {
  const raw = String(v ?? '').trim()
  let d = raw.replace(/\D/g, '')
  if (d.startsWith('00')) d = d.slice(2)
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1)
  if (d.length === 10) return /^[6-9]/.test(d) ? `91${d}` : null
  if (d.length === 12 && d.startsWith('91')) return /^91[6-9]/.test(d) ? d : null
  return raw.startsWith('+') && d.length >= 8 && d.length <= 15 ? d : null
}
export const phone10 = (p: string | null | undefined) => (p ?? '').replace(/\D/g, '').slice(-10)
/** With spaces that never break, so a number always stays on one line. */
export const phonePretty = (p: string | null | undefined) =>
  !p ? '' : p.length === 12 && p.startsWith('91') ? `+91\u00a0${p.slice(2, 7)}\u00a0${p.slice(7)}` : `+${p}`
/** For numbers people typed themselves: mobiles get their spaces, a landline or toll-free number stays as written. */
export const phoneShow = (v: string) => { const p = phone(v); return p ? phonePretty(p) : v.trim() }

type D = Date | string | number
const fmt = (o: Intl.DateTimeFormatOptions) => {
  const cache = new Map<string, Intl.DateTimeFormat>()
  return (d: D, tz = 'Asia/Kolkata') => {
    let f = cache.get(tz)
    if (!f) cache.set(tz, (f = new Intl.DateTimeFormat('en-IN', { ...o, timeZone: tz })))
    return f.format(new Date(d))
  }
}
export const date = fmt({ day: 'numeric', month: 'short', year: 'numeric' })
export const dateShort = fmt({ day: 'numeric', month: 'short' })
export const dateTime = fmt({ day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
export const time = fmt({ hour: 'numeric', minute: '2-digit' })
export function ago(d: D, now = Date.now()) {
  const s = Math.round((now - new Date(d).getTime()) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  if (s < 7 * 86400) return plural(Math.floor(s / 86400), 'day') + ' ago'
  return dateShort(d)
}
/** Minutes since midnight and weekday (0 = Sunday) in a time zone. */
export function clock(tz = 'Asia/Kolkata', at = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(at).map((x) => [x.type, x.value]))
  return { day: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday!), min: Number(p.hour) * 60 + Number(p.minute) }
}
export const hm = (m: number) => `${((m / 60) | 0) % 12 || 12}${m % 60 ? ':' + String(m % 60).padStart(2, '0') : ''} ${m >= 720 && m < 1440 ? 'PM' : 'AM'}`
export const first = (name: string | null | undefined) => (name || '').trim().split(/\s+/)[0] || ''
export const cx = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(' ')
