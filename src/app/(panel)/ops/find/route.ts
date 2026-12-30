import { db } from '#core/db.ts'
import { ops } from '#web/session.ts'
export async function GET(req: Request) {
  await ops()
  const t = (new URL(req.url).searchParams.get('q') ?? '').trim().slice(0, 60), like = `%${t.replace(/[%_\\]/g, '\\$&')}%`
  if (t.length < 2) return Response.json([])
  const rows = await db`select s.id, s.name, s.slug, u.email from stores s left join lateral (select u.email from members m join users u on u.id = m.user_id where m.store_id = s.id and m.role = 'owner' order by m.created_at limit 1) u on true where s.name ilike ${like} or s.slug ilike ${like} or s.phone like ${like} or s.id in (select store_id from domains where hostname ilike ${like}) or s.id in (select m.store_id from members m join users u on u.id = m.user_id where lower(u.email) like ${like.toLowerCase()}) limit 10`
  return Response.json(rows.map((r) => ({ label: r.name, note: r.email ?? r.slug, href: `/ops/stores/${r.id}` })))
}
