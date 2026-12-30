// The cash drawer: what should be in it, and what was counted.
import { dateTime, money, plural } from '#core/format.ts'
import type { Till, TillNow } from '#core/desk.ts'
import { FormDialog, type Act } from '#ui/client.tsx'
import { Badge } from '#ui/kit.tsx'

export function Drawer({ now, act }: { now: TillNow | null; act: Act }) {
  if (!now) return <div className="stack"><p className="mute">The drawer is closed. Open it with the change you start the day with, and it keeps count of the cash.</p><FormDialog label="Open the drawer" className="b pri" title="Open the drawer" action={act} hidden={{ do: 'open' }} submit="Open" specs={[{ k: 'float', label: 'Change in it now', type: 'money', req: true, full: true }]} /></div>
  const row = (l: string, n: number, minus = false) => n ? <><dt>{l}</dt><dd>{minus && '−'}{money(n)}</dd></> : null
  return <div className="stack"><p className="due cash">Should be in it<b>{money(now.now)}</b></p><dl className="kv">{row('Change at the start', now.float)}{row('Cash bills', now.sales)}{row('Cash from pickups', now.pickups)}{row('Given back', now.back, true)}</dl><p className="mute small">Open since {dateTime(now.opened_at)}, by {now.opened_by}. {plural(now.bills, 'bill')}{now.upi > 0 && `, ${money(now.upi)} by UPI`}{now.card > 0 && `, ${money(now.card)} by card`}.</p>
    <FormDialog label="Count and close" className="b pri" title="Count and close the drawer" action={act} hidden={{ do: 'close' }} submit="Close the drawer" specs={[{ k: 'counted', label: 'Cash you counted', type: 'money', req: true, full: true, hint: `${money(now.now)} should be there` }, { k: 'note', label: 'Note', type: 'textarea', rows: 2, full: true, placeholder: 'Needed when the amount is different' }]} /></div>
}
export const DrawerLog = ({ rows, shop }: { rows: (Till & { shop: string })[]; shop?: boolean }) => <ul>{rows.filter((t) => t.closed_at).map((t) => { const off = (t.counted ?? 0) - (t.expected ?? 0); return <li key={t.id} className="line" style={{ gridTemplateColumns: '1fr auto' }}><span>{dateTime(t.closed_at!)}{shop && `, ${t.shop}`}<br /><span className="mute small">{t.closed_by}{t.note && `: ${t.note}`}</span></span><span className="right"><b className="strong">{money(t.counted ?? 0)}</b><br />{off ? <Badge tone={off < 0 ? 'bad' : 'warn'}>{money(Math.abs(off))} {off < 0 ? 'short' : 'over'}</Badge> : <Badge tone="good">Right</Badge>}</span></li> })}</ul>
