// Reading host names. No database here, so both the request proxy and the admin can use it.
const SECOND = ['co', 'org', 'net', 'gen', 'firm', 'ind', 'ac', 'edu', 'gov', 'com']
export const normalHost = (s: string) => s.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/:?#].*$/, '').replace(/\.$/, '')
const rootParts = (h: string) => { const p = h.split('.'); return p.length >= 3 && SECOND.includes(p.at(-2)!) && p.at(-1)!.length === 2 ? 3 : 2 }
export const isRoot = (h: string) => h.split('.').length === rootParts(h)
/** What to type in the DNS "Name" box. */
export const label = (h: string) => (isRoot(h) ? '@' : h.split('.').slice(0, -rootParts(h)).join('.'))
/** brand.in ↔ www.brand.in. Whoever connects one also gets the other, because people type both. */
export const twin = (h: string) => (isRoot(h) ? `www.${h}` : h.startsWith('www.') && isRoot(h.slice(4)) ? h.slice(4) : null)
