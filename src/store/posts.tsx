import { date } from '#core/format.ts'
import { plain } from '#core/seo.ts'
import { bare, Photo } from '#ui/photo.tsx'
import type { PostView } from '#web/data.ts'
import { A } from './link.tsx'
export const PostList = ({ posts, base, tz, eager }: { posts: PostView[]; base: string; tz: string; eager?: boolean }) => <div className="posts">{posts.map((p, i) => <A key={p.handle} href={`${base}/blog/${p.handle}`}>{p.image && <figure><Photo img={bare(p.image, 1200, 800)} sizes="(min-width: 48rem) 26rem, 100vw" eager={eager && i < 3} alt="" /></figure>}<h3>{p.title}</h3><p className="mute">{plain(p.excerpt, 140)}</p><p className="mute small">{date(p.published_at, tz)}</p></A>)}</div>
