import type { Q } from '#core/db.ts'
/** Where a store stands with us, in one word. */
export const STAGE: Record<string, { label: string; tone: string }> = { paying: { label: 'Paying', tone: 'good' }, trial: { label: 'Trial', tone: 'info' }, ended: { label: 'Ended', tone: 'warn' }, suspended: { label: 'Suspended', tone: 'bad' }, closed: { label: 'Closed', tone: '' } }
export const stage = (q: Q) => q`case when s.status in ('suspended', 'closed') then s.status when s.renews_at > now() then 'paying' when s.trial_ends_at > now() then 'trial' else 'ended' end`
/** Monthly value of a paying store: what it last paid, spread over the months that covers, or its plan's price. */
export const monthly = (q: Q) => q`case when s.renews_at > now() and s.status not in ('suspended', 'closed') then coalesce((select pp.amount / pp.months from plan_payments pp where pp.store_id = s.id and pp.status = 'paid' order by pp.id desc limit 1), p.price) else 0 end`
