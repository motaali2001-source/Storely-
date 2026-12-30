import { SORTS, type FacetRow, type Filters } from '#core/catalog.ts'
import { money, plural } from '#core/format.ts'
import type { Card } from '#core/types.ts'
import { Icon } from '#ui/icon.tsx'
import { PAGE } from '#web/data.ts'
import { SortBox } from './bits.tsx'
import { A } from './link.tsx'
import { Grid } from './server.tsx'

export type Params = Record<string, string | string[] | undefined>
const many = (v: string | string[] | undefined) => (v == null ? [] : Array.isArray(v) ? v : [v]).filter(Boolean).slice(0, 20)
export function readFilters(p: Params): Filters & { sort: string; page: number } {
  const num = (k: string) => { const n = Number(many(p[k])[0]); return Number.isFinite(n) && n > 0 ? Math.round(n) : undefined }
  const sort = many(p.sort)[0] ?? 'featured'
  return { facets: Object.fromEntries(Object.entries(p).filter(([k]) => k.startsWith('f.')).slice(0, 6).map(([k, v]) => [k.slice(2, 40), many(v)])), brands: many(p.brand), min: num('min') && num('min')! * 100, max: num('max') && num('max')! * 100, inStock: many(p.stock)[0] === '1', off: num('off'), sort: sort in SORTS ? sort : 'featured', page: Math.min(200, num('page') ?? 1) }
}
/** Filters are a plain form, so they work before any script has loaded and every result has its own link. */
export function Listing({ cards, total, facets, base, path, sort, page = 1, active, linkFor }: { cards: Card[]; total: number; facets: FacetRow[]; base: string; path: string; sort: string; page?: number; active?: Filters; linkFor: (page: number) => string }) {
  const groups = new Map<string, FacetRow[]>()
  for (const f of facets) if (f.kind === 'facet') { const k = f.name.slice(0, f.name.indexOf(':')); groups.set(k, [...(groups.get(k) ?? []), f]) }
  const brands = facets.filter((f) => f.kind === 'brand'), lo = facets.find((f) => f.name === 'min')?.n ?? 0, hi = facets.find((f) => f.name === 'max')?.n ?? 0
  const used = Object.values(active?.facets ?? {}).flat().length + (active?.brands?.length ?? 0) + Number(!!active?.min || !!active?.max) + Number(!!active?.inStock), pages = Math.ceil(total / PAGE)
  const bands = [100000, 200000, 500000, 1000000].filter((b) => b > lo && b < hi)
  const SIZES = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL', '4XL'], rank = (v: string) => (SIZES.indexOf(v) + 1 || Number.parseFloat(v) + 100 || 999)
  return <>
    <div className="tools"><button type="button" className="btn quiet slim" popoverTarget="filters"><Icon n="filter" size={19} />Filter{used > 0 && ` (${used})`}</button><span className="mute small" role="status">{plural(total, 'product')}</span><SortBox value={sort} options={Object.entries(SORTS)} /></div>
    <div id="filters" popover="auto" className="sheet"><div className="sheet-head"><h2>Filter</h2><button type="button" className="round" popoverTarget="filters" popoverTargetAction="hide" aria-label="Close"><Icon n="x" /></button></div>
      <form className="filters" action={base + path}>{sort !== 'featured' && <input type="hidden" name="sort" value={sort} />}
        {[...groups].map(([name, rows]) => <fieldset key={name}><legend>{name}</legend><div className="chips">{rows.map((r) => ({ v: r.name.slice(name.length + 1), n: r.n })).sort((a, b) => rank(a.v) - rank(b.v) || a.v.localeCompare(b.v)).map((r) => <label key={r.v}><input type="checkbox" name={`f.${name}`} value={r.v} defaultChecked={active?.facets?.[name]?.includes(r.v)} />{r.v} <sup>{r.n}</sup></label>)}</div></fieldset>)}
        {bands.length > 0 && <fieldset><legend>Price</legend><div className="chips">{[...bands.map((b) => ['max', b, `Under ${money(b)}`] as const), ['min', bands.at(-1)!, `${money(bands.at(-1)!)} and above`] as const].map(([k, v, l]) => <label key={k + v}><input type="radio" name={k} value={v / 100} defaultChecked={active?.[k] === v} />{l}</label>)}</div></fieldset>}
        {brands.length > 1 && <fieldset><legend>Brand</legend><div className="chips">{brands.map((b) => <label key={b.name}><input type="checkbox" name="brand" value={b.name} defaultChecked={active?.brands?.includes(b.name)} />{b.name} <sup>{b.n}</sup></label>)}</div></fieldset>}
        <fieldset><legend>Availability</legend><div className="chips"><label><input type="checkbox" name="stock" value="1" defaultChecked={active?.inStock} />In stock only</label></div></fieldset>
        <div className="go">{used > 0 && <a className="btn quiet" href={base + path}>Clear</a>}<button className="btn">Show results</button></div>
      </form></div>
    {cards.length ? <Grid cards={cards} base={base} /> : <div className="empty"><h2>Nothing fits those filters</h2><p>Remove one or two and try again.</p><a className="btn quiet" href={base + path}>Clear filters</a></div>}
    {pages > 1 && <nav className="pages" aria-label="Pages">{page > 1 && <A href={linkFor(page - 1)} aria-label="Previous page"><Icon n="back" /></A>}{Array.from({ length: pages }, (_, i) => i + 1).filter((p) => p === 1 || p === pages || Math.abs(p - page) < 2).map((p, i, a) => <span key={p} style={{ display: 'contents' }}>{i > 0 && p - a[i - 1]! > 1 && <span>…</span>}{p === page ? <span aria-current="page">{p}</span> : <A href={linkFor(p)}>{p}</A>}</span>)}{page < pages && <A href={linkFor(page + 1)} aria-label="Next page"><Icon n="chevron" /></A>}</nav>}
  </>
}
