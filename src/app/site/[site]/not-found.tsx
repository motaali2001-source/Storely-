import { ctx } from '#store/server.tsx'
import { A } from '#store/link.tsx'
import { Icon } from '#ui/icon.tsx'
export default async function NotFound() {
  const { base } = await ctx()
  return <div className="empty"><Icon n="search" size={40} /><h1>We could not find that page</h1><p>It may have moved or sold out for good. Search for it, or start from the full collection.</p><div className="rowx"><A className="btn" href={`${base}/c/all`}>See everything</A><A className="btn quiet" href={`${base}/search`}>Search</A></div></div>
}
