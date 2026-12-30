import { profit } from '#core/analytics.ts'
import { csvCell } from '#core/catalog.ts'
import { need } from '#web/session.ts'
export async function GET(req: Request, { params }: { params: Promise<{ store: string }> }) {
  const s = await need((await params).store, 'analytics'), days = Math.min(365, Math.max(1, Number(new URL(req.url).searchParams.get('days')) || 30)), { products } = await profit(s.store.id, days, s.store.timezone, 5000), r = (p: number) => (p / 100).toFixed(2)
  const rows = [['Product', 'Pieces sold', 'Pieces sent back', 'Sales', 'GST inside', 'Sales without GST', 'Discounts', 'Cost', 'Profit', 'Margin %'], ...products.map((p) => { const n = p.sales - p.tax, g = p.cost == null ? null : n - p.cost; return [p.title, p.units, p.back, r(p.sales), r(p.tax), r(n), r(p.discount), p.cost == null ? '' : r(p.cost), g == null ? '' : r(g), g == null || n <= 0 ? '' : ((g / n) * 100).toFixed(1)] })]
  return new Response('\uFEFF' + rows.map((x) => x.map(csvCell).join(',')).join('\r\n'), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${s.store.slug}-profit-${days}-days.csv"` } })
}
