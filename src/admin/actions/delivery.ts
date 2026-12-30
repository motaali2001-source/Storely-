'use server'
import { refresh } from 'next/cache'
import { hashPassword, token } from '#core/crypto.ts'
import { disconnect, getConn, saveConn } from '#core/connect.ts'
import { testShiprocket } from '#core/couriers.ts'
import { isUnique, json, tenant, UserError } from '#core/db.ts'
import { money, paise, phone, slugify } from '#core/format.ts'
import { stateFromPin, validPin } from '#core/geo.ts'
import { settle } from '#core/payouts.ts'
import { assertAllows, assertRoom, audit } from '#core/stores.ts'
import { RIGHTS, type Right } from '#core/types.ts'
import { endAllSessions } from '#core/auth.ts'
import { attempt, flag, int, str, type State } from '#web/action.ts'
import { now, tag } from '#web/cache.ts'
import { edit } from '#web/session.ts'

const PIN = /^\d{6}$/
export async function putZone(slug: string, id: number | null, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'delivery'), sid = s.store.id, kind = str(f, 'kind'), mode = str(f, 'mode'), name = str(f, 'name').slice(0, 60), hours = Number(str(f, 'hours'))
    if (mode === 'local') await assertAllows(s.store, 'riders')
    if (!name) throw new UserError('Give this option a name shoppers will see.', 'name')
    if (!['radius', 'pincodes', 'india'].includes(kind) || !['local', 'courier', 'pickup'].includes(mode)) throw new UserError('Pick an area.', 'kind')
    const pincodes = kind === 'pincodes' ? [...new Set(str(f, 'pincodes').split(/[\s,;]+/).filter(Boolean))] : []
    if (kind === 'pincodes' && (!pincodes.length || pincodes.some((p) => !/^\d{6}$|^\d{2,5}\*$/.test(p)))) throw new UserError('Use 6-digit PIN codes, or a start with a star, such as 7211*.', 'pincodes')
    const radius_km = kind === 'radius' ? Number(str(f, 'radius_km')) : null
    if (kind === 'radius' && !(radius_km! > 0 && radius_km! <= 100)) throw new UserError('Enter a distance between 1 and 100 km.', 'radius_km')
    await tenant(sid, async (q) => {
      const outlet_id = int(f, 'outlet_id') || null
      if (kind === 'radius') { const o = await q`select 1 from outlets where store_id = ${sid} and active and lat is not null ${outlet_id ? q`and id = ${outlet_id}` : q``}`; if (!o.length) throw new UserError('First set the shop’s place on the map, under Shops.', 'outlet_id') }
      const row = { name, kind, mode, outlet_id, radius_km, pincodes, fee: paise(f.get('fee')) ?? 0, free_above: paise(f.get('free_above')), min_order: paise(f.get('min_order')) ?? 0, eta: str(f, 'eta').slice(0, 60), eta_min: mode === 'local' && hours > 0 ? Math.round(hours * 60) : null, cod: flag(f, 'cod'), try_at_door: mode === 'local' && flag(f, 'try_at_door'), active: flag(f, 'active') }
      if (id) await q`update zones set ${q(row as any)} where store_id = ${sid} and id = ${id}`; else await q`insert into zones ${q({ store_id: sid, ...row } as any)}`
      await audit(q, sid, s.actor, id ? 'changed' : 'added', 'delivery', name)
    })
    now(tag.store(sid)); refresh(); return 'Delivery option saved'
  })
}
export async function dropZone(slug: string, _: State, f: FormData): Promise<State> { return attempt(async () => { const s = await edit(slug, 'delivery'), sid = s.store.id; await tenant(sid, async (q) => { if ((await q`select count(*)::int as n from zones where store_id = ${sid} and active`)[0]!.n < 2 && (await q`select active from zones where store_id = ${sid} and id = ${int(f, 'id')}`)[0]?.active) throw new UserError('Keep at least one delivery option, or nobody can order.'); const [z] = await q`delete from zones where store_id = ${sid} and id = ${int(f, 'id')} returning name`; if (z) await audit(q, sid, s.actor, 'deleted', 'delivery', z.name) }); now(tag.store(sid)); refresh(); return 'Deleted' }) }

const DAYS = [0, 1, 2, 3, 4, 5, 6], mins = (v: string) => { const m = /^(\d\d):(\d\d)$/.exec(v); return m ? Number(m[1]) * 60 + Number(m[2]) : null }
export async function putShop(slug: string, id: number | null, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'delivery'), sid = s.store.id, name = str(f, 'name').slice(0, 60), pincode = str(f, 'pincode'), ph = str(f, 'phone') ? phone(f.get('phone')) : null, pin = str(f, 'pin')
    if (!name) throw new UserError('Give the shop a name.', 'name')
    if (str(f, 'phone') && !ph) throw new UserError('Enter a 10-digit mobile number.', 'phone')
    if (pincode && !validPin(pincode)) throw new UserError('Enter a 6-digit PIN code.', 'pincode')
    if (pin && !PIN.test(pin)) throw new UserError('The shop PIN needs 6 digits.', 'pin')
    if (pin && !ph) throw new UserError('Add the shop’s phone number too. It is their sign-in name.', 'phone')
    if (!id) await assertRoom(s.store, 'outlets')
    const upi = str(f, 'upi'); if (upi && !/^[\w.-]{2,64}@[a-zA-Z][\w.-]{1,40}$/.test(upi)) throw new UserError('A UPI ID looks like name@bank.', 'upi')
    // Where money goes, and who may give it back, is for people who look after payments.
    const rights = (Object.keys(RIGHTS) as Right[]).filter((k) => flag(f, `r:${k}`)), [was] = id ? await tenant(sid, (q) => q`select rights, upi from outlets where store_id = ${sid} and id = ${id}`) : []
    if (!s.can('payments') && (upi !== (was?.upi ?? '') || (rights.includes('money') && !was?.rights.includes('money')))) throw new UserError('Your role cannot change where money goes. Ask someone who looks after payments.', 'upi')
    const hours: Record<string, [number, number]> = {}
    for (const d of DAYS) if (flag(f, `d${d}`)) { const a = mins(str(f, `o${d}`)), b = mins(str(f, `c${d}`)); if (a == null || b == null || b <= a) throw new UserError('Closing time must be after opening time.', `c${d}`); hours[d] = [a, b] }
    const lat = str(f, 'lat') ? Number(str(f, 'lat')) : null, lng = str(f, 'lng') ? Number(str(f, 'lng')) : null
    if ((lat != null && !(Math.abs(lat) <= 90)) || (lng != null && !(Math.abs(lng) <= 180)) || (lat == null) !== (lng == null)) throw new UserError('The map position is not right.', 'lat')
    const kind = str(f, 'kind') === 'partner' ? 'partner' : 'own'
    if (kind === 'partner') await assertAllows(s.store, 'partners')
    const row = { name, kind, about: str(f, 'about').slice(0, 300), phone: ph, address: json({ line1: str(f, 'line1').slice(0, 200), city: str(f, 'city').slice(0, 60), state: str(f, 'state') || stateFromPin(pincode) || '', pincode }), pincode: pincode || null, lat, lng, hours: json(hours), prep_min: Math.max(0, Math.min(600, int(f, 'prep_min', 15))), commission_bps: kind === 'partner' ? Math.max(0, Math.min(9000, Math.round(Number(str(f, 'commission')) * 100) || 0)) : 0, is_open: flag(f, 'is_open'), upi: upi || null, rights, ...(pin ? { pin_hash: await hashPassword(pin) } : {}) }
    try {
      const saved = await tenant(sid, async (q) => {
        const [o] = id ? await q`update outlets set ${q(row as any)} where store_id = ${sid} and id = ${id} returning id` : await q`insert into outlets ${q({ store_id: sid, handle: `${slugify(name, 40) || 'shop'}-${Date.now().toString(36).slice(-4)}`, position: 100, ...row } as any)} returning id`
        await audit(q, sid, s.actor, id ? 'changed' : 'added', 'shop', name, pin ? { newPin: true } : {}); return o!.id as number
      })
      if (pin) await endAllSessions('seller', saved)
    } catch (e) { if (isUnique(e)) throw new UserError('Another shop already uses this phone number.', 'phone'); throw e }
    now(tag.store(sid), tag.catalog(sid)); refresh(); return 'Shop saved'
  })
}
export async function closeShop(slug: string, id: number, _: State): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'delivery'), sid = s.store.id
    await tenant(sid, async (q) => {
      if ((await q`select count(*)::int as n from outlets where store_id = ${sid} and active`)[0]!.n < 2) throw new UserError('This is your only shop. Add another before removing it.')
      if ((await q`select 1 from fulfilments where store_id = ${sid} and outlet_id = ${id} and status in ('new', 'accepted', 'packed', 'picked') limit 1`).length) throw new UserError('This shop still has orders to finish.')
      const [o] = await q`update outlets set active = false, phone = null, pin_hash = null where store_id = ${sid} and id = ${id} returning name`; await q`delete from zones where store_id = ${sid} and outlet_id = ${id}`; if (o) await audit(q, sid, s.actor, 'removed', 'shop', o.name)
    })
    await endAllSessions('seller', id); now(tag.store(sid), tag.catalog(sid)); refresh(); return 'Shop removed'
  })
}
export async function putRider(slug: string, id: number | null, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'delivery'), sid = s.store.id, name = str(f, 'name').slice(0, 60), ph = phone(f.get('phone')), pin = str(f, 'pin')
    if (!name) throw new UserError('Enter the rider’s name.', 'name'); if (!ph) throw new UserError('Enter a 10-digit mobile number.', 'phone')
    if ((pin || !id) && !PIN.test(pin)) throw new UserError('Choose a 6-digit PIN for them.', 'pin')
    if (!id) await assertAllows(s.store, 'riders')
    const row = { name, phone: ph, vehicle: str(f, 'vehicle') || 'bike', fee: paise(f.get('fee')) ?? 0, status: flag(f, 'active') ? 'active' : 'paused', ...(pin ? { pin_hash: await hashPassword(pin) } : {}), ...(flag(f, 'active') ? {} : { online: false }) }
    try { const saved = await tenant(sid, async (q) => { const [r] = id ? await q`update riders set ${q(row as any)} where store_id = ${sid} and id = ${id} returning id` : await q`insert into riders ${q({ store_id: sid, ...row } as any)} returning id`; await audit(q, sid, s.actor, id ? 'changed' : 'added', 'rider', name); return r!.id as number }); if (pin || !flag(f, 'active')) await endAllSessions('rider', saved) }
    catch (e) { if (isUnique(e)) throw new UserError('Another rider already uses this number.', 'phone'); throw e }
    refresh(); return 'Rider saved'
  })
}
export async function putShiprocket(slug: string, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'delivery'), sid = s.store.id
    if (flag(f, 'off')) { await tenant(sid, async (q) => { await disconnect(q, sid, 'courier', 'shiprocket'); await audit(q, sid, s.actor, 'disconnected', 'courier', 'Shiprocket') }); refresh(); return 'Shiprocket disconnected' }
    await tenant(sid, async (q) => saveConn(q, sid, 'courier', 'shiprocket', { enabled: true, live: true, keys: { email: str(f, 'email'), password: str(f, 'password') }, settings: { hookToken: (await getConn(q, sid, 'courier', 'shiprocket'))?.settings.hookToken ?? token(18), pickup: str(f, 'pickup') || 'Primary', weight: Number(str(f, 'weight')) || 0.5, length: int(f, 'length', 25), breadth: int(f, 'breadth', 20), height: int(f, 'height', 5) } }))
    const c = await tenant(sid, (q) => getConn(q, sid, 'courier', 'shiprocket'))
    try { await testShiprocket(c!) } catch (e: any) { await tenant(sid, (q) => q`update integrations set enabled = false where store_id = ${sid} and kind = 'courier' and provider = 'shiprocket'`); refresh(); throw new UserError(`Saved, but Shiprocket refused the sign-in: ${e.message}`) }
    await tenant(sid, (q) => audit(q, sid, s.actor, 'connected', 'courier', 'Shiprocket')); refresh(); return 'Shiprocket connected'
  })
}
export async function settleUp(slug: string, kind: 'rider' | 'partner', _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'delivery'), sid = s.store.id
    if (!s.can('payments')) throw new UserError('Only managers and owners can settle money.')
    const p = await tenant(sid, async (q) => { const p = await settle(q, sid, kind, int(f, 'id'), str(f, 'note').slice(0, 200), s.actor); await audit(q, sid, s.actor, 'settled', kind, int(f, 'id'), { amount: p.amount }); return p })
    refresh(); return p.amount >= 0 ? `Settled: ${money(p.amount)} paid` : `Settled: ${money(-p.amount)} received`
  })
}
