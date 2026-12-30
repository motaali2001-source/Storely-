import { clock, hm } from './format.ts'
import { km, openState, pinMatches } from './geo.ts'
import type { Line } from './pricing.ts'
import type { Outlet, Zone } from './types.ts'

export type Place = { pincode: string; lat?: number | null; lng?: number | null }
export type Quote = {
  zoneId: number; name: string; mode: Zone['mode']; fee: number; freeAbove: number | null; minOrder: number; eta: string
  promiseAt: Date | null; cod: boolean; tryAtDoor: boolean; outletId: number | null
  /** The only shops allowed to pack this option; null means any. */
  shops: number[] | null; km: number | null
}

/** When a local order can arrive: now if the shop is open, otherwise from its next opening time. */
function promise(o: Outlet, minutes: number, tz: string, now: Date): { at: Date; label: string } {
  const st = openState(o, tz, now)
  if (st.open) return { at: new Date(now.getTime() + minutes * 60000), label: minutes < 100 ? `In about ${minutes} min` : `Today, within ${Math.round(minutes / 60)} hours` }
  const { day, min } = clock(tz, now)
  for (let i = 0; i <= 7; i++) {
    const h = o.hours[String((day + i) % 7)]
    if (!h || (i === 0 && min >= h[0])) continue
    const wait = i * 1440 + h[0] - min
    return { at: new Date(now.getTime() + (wait + minutes) * 60000), label: `${i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : 'Next opening day'}, from ${hm(h[0])}` }
  }
  return { at: new Date(now.getTime() + 1440 * 60000), label: 'When the shop reopens' }
}

/**
 * Every way this store can deliver to an address, cheapest and fastest first. Given the bag, a same-day or
 * collect option only shows when shops within reach hold every item, so the time we promise is one they can keep.
 */
export function quotes(zones: Zone[], outlets: Outlet[], place: Place, tz: string, now = new Date(), bag?: { lines: Line[]; stock: StockRow[] }): Quote[] {
  const live = outlets.filter((o) => o.active), out: Quote[] = [], full = bag?.lines.length ? bag : null
  const away = (o: Outlet) => (o.lat == null || o.lng == null ? Infinity : place.lat != null && place.lng != null ? km(o.lat, o.lng, place.lat, place.lng) : o.pincode === place.pincode ? 0 : Infinity)
  for (const z of zones) {
    if (!z.active || (z.kind === 'pincodes' && !pinMatches(z.pincodes, place.pincode))) continue
    const own = z.outlet_id ? live.filter((o) => o.id === z.outlet_id) : live
    if (!own.length && z.mode !== 'courier') continue
    let reach = own, dist: number | null = null
    if (z.kind === 'radius') {
      const near = own.map((o) => ({ o, d: away(o) })).filter((x) => x.d <= (z.radius_km ?? 0)).sort((a, b) => a.d - b.d)
      if (!near.length) continue
      reach = near.map((x) => x.o); dist = near[0]!.d
    } else reach = [...own].sort((a, b) => Number(b.pincode === place.pincode) - Number(a.pincode === place.pincode))
    // Collecting means one trip to one shop, so that shop must have everything.
    if (z.mode === 'pickup') { const one = full ? reach.find((o) => !('short' in route(full.lines, [o], full.stock, place))) : reach[0]; if (!one) continue; reach = [one] }
    let packers = reach.slice(0, 1)
    if (full && z.mode === 'local') {
      const r = route(full.lines, reach, full.stock, place, reach[0]!.id)
      if ('short' in r) continue
      packers = r.map((x) => reach.find((o) => o.id === x.outletId)!)
    }
    const p = z.mode === 'local' ? packers.map((o) => promise(o, z.eta_min ?? 60, tz, now)).sort((a, b) => b.at.getTime() - a.at.getTime())[0] : null
    out.push({
      zoneId: z.id, name: z.name, mode: z.mode, fee: z.fee, freeAbove: z.free_above, minOrder: z.min_order, eta: p?.label ?? (z.mode === 'pickup' ? `${z.eta || 'Ready'} at ${packers[0]!.name}` : z.eta), promiseAt: p?.at ?? null,
      cod: z.cod, tryAtDoor: z.try_at_door && z.mode === 'local', outletId: packers[0]?.id ?? null, shops: z.mode === 'courier' ? null : reach.map((o) => o.id), km: dist == null ? null : Math.round(dist * 10) / 10,
    })
  }
  const rank = { local: 0, pickup: 2, courier: 1 }
  return out.sort((a, b) => rank[a.mode] - rank[b.mode] || a.fee - b.fee)
}

export type StockRow = { variant_id: number; outlet_id: number; qty: number }
export type Parcel = { outletId: number; lines: { line: Line; qty: number }[] }

/**
 * Decides which shop packs what. One parcel from one shop whenever possible; otherwise the fewest parcels,
 * preferring the chosen shop, then the nearest. Partner products always go to the partner who owns them.
 */
export function route(lines: Line[], outlets: Outlet[], stock: StockRow[], place: Place, preferred?: number | null): Parcel[] | { short: Line } {
  const live = outlets.filter((o) => o.active)
  const have = new Map(stock.map((s) => [`${s.variant_id}:${s.outlet_id}`, s.qty]))
  const dist = (o: Outlet) => (o.id === preferred ? -1 : o.lat != null && o.lng != null && place.lat != null && place.lng != null ? km(o.lat, o.lng, place.lat, place.lng) : o.pincode === place.pincode ? 0 : 1000 + o.position)
  const left = lines.map((line) => ({ line, need: line.qty }))
  const parcels = new Map<number, Parcel>()
  const can = (o: Outlet, l: { line: Line; need: number }) => {
    if (l.line.outletId ? l.line.outletId !== o.id : o.kind === 'partner') return 0
    return l.line.max === Infinity ? l.need : Math.min(l.need, Math.max(0, have.get(`${l.line.variantId}:${o.id}`) ?? 0))
  }
  while (left.some((l) => l.need > 0)) {
    const best = live.map((o) => {
      const open = left.filter((l) => l.need > 0)
      return { o, full: open.filter((l) => can(o, l) >= l.need).length, units: open.reduce((a, l) => a + can(o, l), 0) }
    }).filter((x) => x.units > 0).sort((a, b) => b.full - a.full || b.units - a.units || dist(a.o) - dist(b.o))[0]
    if (!best) return { short: left.find((l) => l.need > 0)!.line }
    const parcel = parcels.get(best.o.id) ?? { outletId: best.o.id, lines: [] }
    for (const l of left) {
      const n = can(best.o, l)
      if (!n) continue
      parcel.lines.push({ line: l.line, qty: n }); l.need -= n
      have.set(`${l.line.variantId}:${best.o.id}`, (have.get(`${l.line.variantId}:${best.o.id}`) ?? 0) - n)
    }
    parcels.set(best.o.id, parcel)
  }
  return [...parcels.values()]
}
