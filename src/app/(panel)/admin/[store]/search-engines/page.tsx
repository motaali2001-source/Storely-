import Link from 'next/link'
import { read, tenant } from '#core/db.ts'
import { count, plural } from '#core/format.ts'
import { inSearch, seoAudit, TITLE_MAX } from '#core/seo.ts'
import { primaryDomain, storeUrl } from '#core/stores.ts'
import { pingAll, putSeo } from '#admin/actions/settings.ts'
import { SeoForm } from '#admin/seo-form.tsx'
import { CopyBox, Do } from '#ui/client.tsx'
import { Icon } from '#ui/icon.tsx'
import { Bars, Head, Panel } from '#ui/kit.tsx'
import { need } from '#web/session.ts'
export const metadata = { title: 'Google and search' }
export default async function Search({ params }: { params: Promise<{ store: string }> }) {
  const s = await need((await params).store, 'storefront'), id = s.store.id, slug = s.store.slug, seo = s.store.seo, base = `/admin/${slug}`
  const [n, [bots, [ping], [r]], domain] = await Promise.all([tenant(id, (q) => seoAudit(q, id)), read(id, (q) => [q<{ key: string; n: number }[]>`select key, sum(n)::int as n from stats where store_id = ${id} and kind = 'bot' and day > current_date - 30 group by key order by n desc limit 8`, q<{ n: number }[]>`select coalesce(sum(n), 0)::int as n from stats where store_id = ${id} and kind = 'ping' and day > current_date - 30`,
    q<{ collections: number; pages: number; moves: number }[]>`select (select count(*)::int from collections where store_id = ${id} and active) as collections, (select count(*)::int from pages where store_id = ${id} and published) as pages, (select count(*)::int from redirects where store_id = ${id}) as moves`] as const), primaryDomain(id)])
  const url = storeUrl(s.store, domain), live = inSearch(s.store), home = (seo.title || s.store.name).length, total = n.live + r!.collections + r!.pages + 1
  // A tick means there is nothing left to do. Anything else says how many, and leads to exactly those products.
  const checks: [boolean, string, string, string?][] = [[live, live ? 'Search engines may show your store' : 'Your store is hidden from search engines', live ? `${count(total)} pages are listed in your sitemap` : 'Turn it on below when you are ready'], [!!domain, 'Your own domain', domain ? url.replace('https://', '') : 'Google trusts a shop more on its own address', domain ? undefined : '/domains'], [!!seo.google, 'Google Search Console', seo.google ? 'Verification code added' : 'Prove the store is yours to see how Google shows it'],
    [home <= TITLE_MAX, home > TITLE_MAX ? 'Your home page title is longer than Google shows' : 'Your home page title fits in Google', home > TITLE_MAX ? `It has ${home} letters. Shorten it below to ${TITLE_MAX}` : `${home} of ${TITLE_MAX} letters`],
    ...([['photo', 'without a photo', 'Every product has a photo', 'Products without one rarely show in Google Shopping'], ['words', 'with almost no description', 'Every product is described', 'Two or three honest sentences are enough'], ['alt', 'with photos nobody has described', 'Every photo is described', 'Helps Google Images and people who cannot see them'], ['title', 'with a title longer than Google shows', 'Product titles fit in Google', `Keep them to ${TITLE_MAX} letters, or write a shorter one under “On Google”`]] as const).map(([k, bad, good, why]): [boolean, string, string, string?] => [!n[k], n[k] ? `${plural(n[k], 'product')} ${bad}` : good, why, n[k] ? `/products?tab=${k}` : undefined])]
  const score = checks.filter(([ok]) => ok).length
  return <div className="main"><Head title="Google and search" sub={`${score} of ${checks.length} in good shape`}><Do action={pingAll.bind(null, slug)} className="b" icon="globe">Tell search engines now</Do></Head><div className="two"><div className="stack">
    <Panel flush><ul style={{ padding: '.25rem 1.1rem' }}>{checks.map(([ok, t, h, p]) => <li key={t} className="line" style={{ gridTemplateColumns: 'auto 1fr auto' }}><Icon n={ok ? 'check' : 'alert'} size={22} className={ok ? 'good' : 'warn'} /><span><b className="strong">{t}</b><br /><span className="mute small">{h}</span></span>{p && <Link className="b sm" href={base + p}>Fix</Link>}</li>)}</ul></Panel>
    <Panel title="How your home page shows up"><SeoForm action={putSeo.bind(null, slug)} url={url} name={s.store.name} seo={seo} about={s.store.theme.footer.about ?? ''} /></Panel></div>
    <div className="stack"><Panel title="Who has been reading your store"><Bars empty="Visits by Google, Bing, ChatGPT and others will be counted here." format={count} rows={bots.map((b) => ({ label: b.key, n: b.n }))} /><p className="mute small" style={{ paddingTop: '.75rem' }}>Pages opened by crawlers in the last 30 days.</p></Panel>
      <Panel title="Runs by itself"><ul className="stack" style={{ '--gap': '.55rem' } as any}>{[`Sitemap with every product, collection and photo`, 'Prices and stock in the format Google reads', `Bing and others are told within seconds of a change${ping!.n ? ` (${count(ping!.n)} pages in 30 days)` : ''}`, `Old links keep working when you rename something${r!.moves ? ` (${count(r!.moves)} so far)` : ''}`, 'Filtered pages stay out of Google, so your main pages rank'].map((t) => <li key={t} className="rowx nowr" style={{ alignItems: 'start' }}><Icon n="check" size={18} className="good" /><span>{t}</span></li>)}</ul></Panel>
      <Panel title="Links to paste elsewhere"><div className="stack"><CopyBox label="Sitemap, for Search Console" text={`${url}/sitemap.xml`} /><CopyBox label="Product feed, for Google Merchant Center" text={`${url}/feeds/google.xml`} /><CopyBox label="Product feed, for Instagram and Facebook Shopping" text={`${url}/feeds/meta.xml`} /></div></Panel></div></div></div>
}
