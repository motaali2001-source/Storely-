import Link from 'next/link'
import { tenant } from '#core/db.ts'
import { count } from '#core/format.ts'
import { cleanRules, FIELDS, READY, sizesOf, type Group } from '#core/marketing.ts'
import { countGroup, dropGroup, putGroup } from '#admin/actions/marketing.ts'
import { GroupForm } from '#admin/marketing-forms.tsx'
import { Do } from '#ui/client.tsx'
import { Head } from '#ui/kit.tsx'
import { need } from '#web/session.ts'
export const metadata = { title: 'Customer groups' }
export default async function Groups({ params }: { params: Promise<{ store: string }> }) {
  const s = await need((await params).store, 'customers'), id = s.store.id, slug = s.store.slug, base = `/admin/${slug}/customers`
  const d = await tenant(id, async (q) => {
    const own = (await q<Group[]>`select * from customer_groups where store_id = ${id} order by id desc limit 100`).map((g) => ({ key: `g:${g.id}`, name: g.name, hint: 'Your own group', g: { ...g, rules: cleanRules(g.rules) } as Group | null, rules: cleanRules(g.rules) })), all = [...own, ...Object.entries(READY).map(([k, r]) => ({ key: k, name: r.label, hint: r.hint, g: null as Group | null, rules: r.rules }))], sizes = await sizesOf(q, id, all.map((x) => x.rules)), rows = all.map((x, i) => ({ ...x, n: sizes[i]! }))
    return { rows, collections: [...(await q<{ id: number; title: string }[]>`select id, title from collections where store_id = ${id} and handle <> 'all' order by position limit 200`)] }
  })
  const form = { fields: FIELDS, collections: d.collections, size: countGroup.bind(null, slug) }
  return <div className="main"><Head back={['Customers', base]} title="Groups" sub="People move in and out by themselves as they shop"><GroupForm {...form} value={null} action={putGroup.bind(null, slug, null)} /></Head>
    <section className="panel"><div className="tw"><table className="tbl flow"><thead><tr><th>Group</th><th className="num">People</th><th className="num xs">Can get email</th><th className="num xs">Can get WhatsApp</th><th><span className="sr">Actions</span></th></tr></thead><tbody>{d.rows.map((r) => <tr key={r.key}><td><Link className="strong" href={`${base}?group=${r.key}`}>{r.name}</Link><div className="mute small">{r.hint}</div></td><td className="num strong tag">{count(r.n.all)}</td><td className="num xs">{count(r.n.email)}</td><td className="num xs">{count(r.n.whatsapp)}</td><td><span className="rowx nowr" style={{ justifyContent: 'flex-end', '--gap': '.35rem' } as any}>{s.can('discounts') && r.n.email + r.n.whatsapp > 0 && <Link className="b sm" href={`/admin/${slug}/campaigns/new?to=${r.key}`}>Write to them</Link>}{r.g && <><GroupForm {...form} value={r.g} action={putGroup.bind(null, slug, r.g.id)} /><Do action={dropGroup.bind(null, slug)} fields={{ id: r.g.id }} className="b sm bare" confirm={`Delete the group “${r.name}”? The people stay.`}>Delete</Do></>}</span></td></tr>)}</tbody></table></div></section>
    <p className="mute small" style={{ paddingTop: '.8rem' }}>Only people who said yes to news can be written to. They do that at the checkout, on their account page or at the bottom of your store.</p></div>
}
