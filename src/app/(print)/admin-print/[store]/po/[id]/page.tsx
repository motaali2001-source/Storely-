import { notFound } from 'next/navigation'
import { PrintButton } from '#admin/print.tsx'
import { fullPurchase } from '#core/buying.ts'
import { tenant } from '#core/db.ts'
import { date, money, phonePretty } from '#core/format.ts'
import { need } from '#web/session.ts'
type P = { params: Promise<{ store: string; id: string }> }
export async function generateMetadata({ params }: P) { return { title: `PO-${(await params).id}` } }
export default async function PrintPurchase({ params }: P) {
  const { store: slug, id } = await params, { store } = await need(slug, 'products'), p = await tenant(store.id, (q) => fullPurchase(q, store.id, Number(id) || 0))
  if (!p) notFound()
  const a = p.outlet_address ?? {}
  return <main className="bill"><p className="noprint right"><PrintButton /></p><header><div><h1>{store.legal_name || store.name}</h1><p>{[store.address.line1, store.address.city, store.address.state, store.address.pincode].filter(Boolean).join(', ')}</p>{store.gstin && <p>GSTIN {store.gstin}</p>}{store.phone && <p>{phonePretty(store.phone)}</p>}</div><div className="right"><h2>Purchase order</h2><p>PO-{p.id}</p><p>{date(p.ordered_at ?? p.created_at, store.timezone)}</p></div></header>
    <section><div><b>Supplier</b><p>{p.supplier}</p>{p.supplier_gstin && <p>GSTIN {p.supplier_gstin}</p>}{p.supplier_phone && <p>{phonePretty(p.supplier_phone)}</p>}</div><div><b>Deliver to</b><p>{p.outlet}</p><p>{[a.line1, a.city, a.pincode].filter(Boolean).join(', ')}</p>{p.due && <p>By {date(`${p.due}T12:00:00Z`, store.timezone)}</p>}</div></section>
    <div className="wide"><table><thead><tr><th>Item</th><th>Code</th><th className="amt">Qty</th><th className="amt">Price</th><th className="amt">Amount</th></tr></thead><tbody>{p.items.map((i) => <tr key={i.variant_id}><td>{i.title}{i.variant !== 'Default' && `, ${i.variant}`}</td><td>{i.sku}</td><td className="amt">{i.qty}</td><td className="amt">{money(i.cost)}</td><td className="amt">{money(i.cost * i.qty)}</td></tr>)}</tbody></table></div><dl><dt className="sum">Total</dt><dd className="sum">{money(Number(p.total))}</dd></dl><footer><p>{p.note}</p><p className="sign">For {store.legal_name || store.name}<span>Authorised signatory</span></p></footer></main>
}
