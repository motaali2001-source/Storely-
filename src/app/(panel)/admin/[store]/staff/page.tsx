import { ROLES } from '#core/auth.ts'
import { db } from '#core/db.ts'
import { ago, date } from '#core/format.ts'
import { usage } from '#core/stores.ts'
import { dropInvite, staffRole } from '#admin/actions/settings.ts'
import { InviteForm } from '#admin/invite-form.tsx'
import { ActionForm, AutoSubmit, Do } from '#ui/client.tsx'
import { Badge, Head, Panel } from '#ui/kit.tsx'
import { need } from '#web/session.ts'
export const metadata = { title: 'Staff' }
export default async function Staff({ params }: { params: Promise<{ store: string }> }) {
  const s = await need((await params).store, 'staff'), id = s.store.id, slug = s.store.slug
  const [team, open, u] = await Promise.all([db`select m.user_id, m.role, u.name, u.email, u.seen_at, u.totp_secret is not null as two from members m join users u on u.id = m.user_id where m.store_id = ${id} order by m.role <> 'owner', u.name`, db`select email, role, expires_at from invites where store_id = ${id} and expires_at > now() order by created_at desc`, usage(s.store)])
  const roles = Object.entries(ROLES), max = u.plan.staff_limit
  return <div className="main slim"><Head title="Staff" sub={max ? `${team.length} of ${max} on your plan` : undefined}><InviteForm slug={slug} roles={roles.map(([k, r]) => [k, `${r.label}: ${r.hint.toLowerCase()}`] as const)} /></Head><div className="stack">
    <section className="panel"><ul style={{ padding: '.25rem 1.1rem' }}>{team.map((m) => <li key={m.user_id} className="line" style={{ gridTemplateColumns: '1fr auto' }}><div><b className="strong">{m.name}</b>{m.user_id === s.user.id && <span className="mute"> (you)</span>} {m.two && <Badge tone="good">Two-step</Badge>}<p className="mute small">{m.email}. {m.seen_at ? `Signed in ${ago(m.seen_at)}` : 'Has not signed in yet'}</p></div><span className="rowx nowr"><ActionForm action={staffRole.bind(null, slug)}><input type="hidden" name="user" value={m.user_id} /><AutoSubmit><select className="in" name="role" defaultValue={m.role} key={m.role} aria-label={`Role of ${m.name}`} style={{ width: 'auto' }}>{roles.map(([k, r]) => <option key={k} value={k}>{r.label}</option>)}</select></AutoSubmit></ActionForm>{m.user_id !== s.user.id && <Do action={staffRole.bind(null, slug)} fields={{ user: m.user_id, role: 'remove' }} className="b sm bare" confirm={`Remove ${m.name} from ${s.store.name}?`}>Remove</Do>}</span></li>)}</ul></section>
    {open.length > 0 && <Panel title="Waiting to join"><ul>{open.map((i) => <li key={i.email} className="line" style={{ gridTemplateColumns: '1fr auto' }}><div>{i.email}<p className="mute small">{ROLES[i.role]?.label}. Link works until {date(i.expires_at)}.</p></div><Do action={dropInvite.bind(null, slug)} fields={{ email: i.email }}>Cancel</Do></li>)}</ul></Panel>}
    <Panel title="What each role can open" flush><div className="tw" style={{ paddingTop: '.4rem' }}><table className="tbl"><tbody>{roles.map(([k, r]) => <tr key={k}><td className="strong">{r.label}</td><td className="mute">{r.hint}</td></tr>)}</tbody></table></div></Panel></div></div>
}
