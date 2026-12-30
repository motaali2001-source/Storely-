import { db } from '#core/db.ts'
import { ago } from '#core/format.ts'
import { opsTeam } from '#admin/actions/ops.ts'
import { TwoStep } from '#admin/two-step.tsx'
import { Do, FormDialog } from '#ui/client.tsx'
import { Badge, Head, Panel } from '#ui/kit.tsx'
import { ops } from '#web/session.ts'
export const metadata = { title: 'Team' }
export default async function Team() {
  const me = await ops(), rows = await db`select id, name, email, seen_at, totp_secret is not null as two from users where is_ops order by name`
  return <div className="main slim"><Head title="Team" sub="People who can open this control room and every store"><FormDialog label="Add someone" icon="plus" className="b pri" title="Add someone" action={opsTeam} hidden={{ on: '1' }} submit="Add" specs={[{ k: 'email', label: 'Their email', type: 'email', req: true, full: true, hint: 'They need an account first' }]} /></Head><div className="stack">
    <section className="panel"><ul style={{ padding: '.25rem 1.1rem' }}>{rows.map((u) => <li key={u.id} className="line" style={{ gridTemplateColumns: '1fr auto' }}><div><b className="strong">{u.name}</b> {u.two ? <Badge tone="good">Two-step</Badge> : <Badge tone="warn">Password only</Badge>}<p className="mute small">{u.email}. {u.seen_at ? `Signed in ${ago(u.seen_at)}` : 'Has not signed in yet'}</p></div>{u.id !== me.id && <Do action={opsTeam} fields={{ email: u.email }} className="b sm bare" confirm={`Remove ${u.name} from the platform team? They are signed out at once.`}>Remove</Do>}</li>)}</ul></section>
    <Panel title="Your sign-in"><TwoStep on={me.has_totp} email={me.email} /></Panel></div></div>
}
