// The rider's day: on and off duty, the shortest order of stops, and what was earned.
import { UserError, type Q } from './db.ts'
import { km } from './geo.ts'

/** One place to go. `after` names a stop that has to come first: you cannot deliver what you have not picked up. */
export type Stop = { key: string; lat: number | null; lng: number | null; after?: string | null }
const ROADS = 1.3                                                  // roads are longer than a straight line
type At = { lat: number; lng: number }
/** Up to 9 stops: every possible order is tried. More: the nearest next stop, then swaps while they make it shorter. */
export function bestTrip(from: At | null, all: Stop[]): { order: string[]; km: number | null } {
  const placed = all.filter((s) => s.lat != null && s.lng != null) as (Stop & At)[], lost = all.filter((s) => s.lat == null || s.lng == null), n = placed.length, d = (a: At, b: At) => km(a.lat, a.lng, b.lat, b.lng)
  // Someone without a place on the map still has to come after their shop.
  const end = (o: string[]) => { const out = [...o]; for (const s of lost) { const i = s.after ? out.indexOf(s.after) : -1; if (i >= 0) out.splice(i + 1, 0, s.key); else if (all.some((x) => x.after === s.key)) out.unshift(s.key); else out.push(s.key) } return out }
  if (!n) return { order: end([]), km: null }
  const need = placed.map((s) => (s.after ? placed.findIndex((x) => x.key === s.after) : -1)), D = placed.map((a) => placed.map((b) => d(a, b))), S = placed.map((a) => (from ? d(from, a) : 0))
  const long = (o: number[]) => o.reduce((a, i, k) => a + (k ? D[o[k - 1]!]![i]! : S[i]!), 0), fits = (o: number[]) => o.every((i, k) => need[i]! < 0 || o.indexOf(need[i]!) < k)
  let best: number[] = [], len = Infinity
  if (n <= 9) {
    const used = new Array(n).fill(false), path: number[] = []
    const walk = (sum: number) => { if (sum >= len) return; if (path.length === n) { best = [...path]; len = sum; return } const last = path.at(-1); for (let i = 0; i < n; i++) if (!used[i] && (need[i]! < 0 || used[need[i]!])) { used[i] = true; path.push(i); walk(sum + (last == null ? S[i]! : D[last]![i]!)); path.pop(); used[i] = false } }
    walk(0)
  } else {
    const left = new Set(placed.keys()); while (left.size) { const last = best.at(-1), next = [...left].filter((i) => need[i]! < 0 || !left.has(need[i]!)).sort((a, b) => (last == null ? S[a]! - S[b]! : D[last]![a]! - D[last]![b]!))[0]!; best.push(next); left.delete(next) }
    len = long(best)
    for (let better = true, round = 0; better && round < 40; round++) { better = false; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (i !== j) { const o = [...best], [x] = o.splice(i, 1); o.splice(j, 0, x!); const l = long(o); if (l < len - 1e-9 && fits(o)) { best = o; len = l; better = true } } }
  }
  return { order: end(best.map((i) => placed[i]!.key)), km: Math.round(len * ROADS * 10) / 10 }
}
/** Opens the phone's maps app with the next stops in the right order. It takes at most four. */
export function tripLink(stops: { lat: number | null; lng: number | null }[]) {
  const p = stops.filter((s) => s.lat != null && s.lng != null).slice(0, 4).map((s) => `${s.lat},${s.lng}`)
  return p.length ? `https://www.google.com/maps/dir/?api=1&destination=${p.at(-1)}${p.length > 1 ? `&waypoints=${encodeURIComponent(p.slice(0, -1).join('|'))}` : ''}&dir_action=navigate` : null
}

/** `leaving`: signing out ends the shift in any case. */
export async function duty(q: Q, storeId: number, riderId: number, on: boolean, leaving = false) {
  if (!on && !leaving) { const [b] = await q`select count(*)::int as n from fulfilments where store_id = ${storeId} and rider_id = ${riderId} and status = 'picked'`; if (b!.n) throw new UserError(`You still carry ${b!.n === 1 ? 'an order' : `${b!.n} orders`}. Deliver ${b!.n === 1 ? 'it' : 'them'} first, or take ${b!.n === 1 ? 'it' : 'them'} back to the shop.`) }
  await q`update riders set online = ${on}, seen_at = now() where store_id = ${storeId} and id = ${riderId}`
  if (on) await q`insert into rider_shifts (store_id, rider_id) values (${storeId}, ${riderId}) on conflict (store_id, rider_id) where ended_at is null do nothing`
  else await q`update rider_shifts set ended_at = now() where store_id = ${storeId} and rider_id = ${riderId} and ended_at is null`
}
export type RiderDay = { day: string; trips: number; earned: number; minutes: number }
/** Trips, money and hours for each day. A shift that runs past midnight counts for the day it began. */
export const riderDays = async (q: Q, storeId: number, riderId: number, days: number, tz: string): Promise<RiderDay[]> => (await q`with d as (select generate_series((now() at time zone ${tz})::date - ${days - 1}::int, (now() at time zone ${tz})::date, '1 day')::date as day),
    t as (select (at at time zone ${tz})::date as day, count(*)::int as trips, sum(fee)::int as earned from (select delivered_at as at, rider_fee as fee from fulfilments where store_id = ${storeId} and rider_id = ${riderId} and status in ('delivered', 'returned') and delivered_at > now() - make_interval(days => ${days + 1}) union all select picked_at, rider_fee from returns where store_id = ${storeId} and rider_id = ${riderId} and picked_at > now() - make_interval(days => ${days + 1})) x group by 1),
    h as (select (started_at at time zone ${tz})::date as day, sum(extract(epoch from coalesce(ended_at, now()) - started_at) / 60)::int as minutes from rider_shifts where store_id = ${storeId} and rider_id = ${riderId} and started_at > now() - make_interval(days => ${days + 1}) group by 1)
  select d.day::text, coalesce(t.trips, 0) as trips, coalesce(t.earned, 0) as earned, coalesce(h.minutes, 0) as minutes from d left join t using (day) left join h using (day) order by 1`) as any
