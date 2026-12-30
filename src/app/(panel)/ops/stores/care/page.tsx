import Link from 'next/link'
import { needsHand } from '#core/platform.ts'
import { STAGE } from '#admin/ops.ts'
import { Icon } from '#ui/icon.tsx'
import { Badge, Head, None } from '#ui/kit.tsx'
import { ops } from '#web/session.ts'
export const metadata = { title: 'Stores that need a hand' }
export default async function Care() {
  await ops(); const list = await needsHand(60)
  return <div className="main slim"><Head title="Needs a hand" sub="Stores that are stuck, going quiet or about to leave, the most urgent first" back={['Stores', '/ops/stores']} /><section className="panel">{list.length ? <ul style={{ padding: '.25rem 1.1rem' }}>{list.map((s) => <li key={s.id} className="line acts"><div><Link className="link" href={`/ops/stores/${s.id}`}>{s.name}</Link> <Badge tone={STAGE[s.stage]!.tone}>{STAGE[s.stage]!.label}</Badge><ul className="mute">{s.why.map((w) => <li key={w}>{w}</li>)}</ul></div><span className="rowx nowr" style={{ '--gap': '.35rem' } as any}>{s.phone && <a className="b sm" href={`https://wa.me/${s.phone}`} target="_blank" rel="noopener"><Icon n="chat" size={16} />WhatsApp</a>}{s.email && <a className="b sm sq" href={`mailto:${s.email}`} aria-label={`Email ${s.name}`}><Icon n="send" size={16} /></a>}</span></li>)}</ul> : <None icon="check" title="Everyone is doing fine">Stores appear here when orders stop, a trial runs out, or something keeps failing.</None>}</section></div>
}
