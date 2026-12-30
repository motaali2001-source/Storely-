// One bill, printed by the shop and opened by the customer: the same numbers in both places.
import { date, money, phonePretty } from '#core/format.ts'
import { bill, sellerCode } from '#core/gst.ts'
import type { FullOrder } from '#core/orders.ts'
import type { Store } from '#core/types.ts'

export const PAID_WITH: Record<string, string> = { cod: 'Pay on delivery', upi: 'UPI', cash: 'Cash', card: 'Card', credit: 'Store credit' }
export function Bill({ store, o }: { store: Pick<Store, 'name' | 'legal_name' | 'gstin' | 'address' | 'phone' | 'timezone' | 'settings'>; o: FullOrder }) {
  const b = bill(store, o, o.items), tax = b.tax > 0 && !!store.gstin, name = store.legal_name || store.name, from = [store.address.line1, store.address.city, store.address.state, store.address.pincode].filter(Boolean).join(', '), counter = o.mode === 'counter', gift = o.mode === 'digital'
  const Rate = ({ bps }: { bps: number }) => <>{bps / 100}%</>
  return <>
    <header><div><h1>{name}</h1><p>{from}</p>{store.gstin && <p>GSTIN {store.gstin}, state code {sellerCode(store)}</p>}{store.phone && <p>{phonePretty(store.phone)}</p>}</div>
      <div className="right"><h2>{gift ? 'Receipt' : tax ? 'Tax invoice' : store.gstin ? 'Bill of supply' : 'Invoice'}</h2><p>{store.settings.invoicePrefix}{o.number}</p><p>{date(o.created_at, store.timezone)}</p></div></header>
    <section><div><b>{counter ? 'Sold to' : gift ? 'Bought by' : 'Billed and delivered to'}</b><p>{[o.name, phonePretty(o.phone)].filter(Boolean).join(', ')}</p>{counter ? <p>{o.zone_name}</p> : !gift && <><p>{[o.address.line1, o.address.line2, o.address.landmark].filter(Boolean).join(', ')}</p><p>{[o.address.city, b.state, o.pincode].filter(Boolean).join(', ')}</p></>}</div>
      {tax && <div><b>Place of supply</b><p>{b.state}{b.code && ` (${b.code})`}</p><p>Tax payable on reverse charge: No</p></div>}</section>
    <div className="wide"><table><thead><tr><th>Item</th>{tax && <th>HSN</th>}<th className="amt">Qty</th><th className="amt">Price</th><th className="amt">Discount</th>{tax && <><th className="amt">Taxable value</th><th className="amt">GST</th></>}<th className="amt">Amount</th></tr></thead>
      <tbody>{b.lines.map((i) => <tr key={i.id}><td>{i.title}{i.variant && `, ${i.variant}`}{i.sku && <small>{i.sku}</small>}</td>{tax && <td>{i.hsn}</td>}<td className="amt">{i.qty}</td><td className="amt">{money(i.price)}</td><td className="amt">{i.discount > 0 && money(i.discount)}</td>{tax && <><td className="amt">{money(i.taxable)}</td><td className="amt">{money(i.tax)}<small><Rate bps={i.bps} /></small></td></>}<td className="amt">{money(i.total)}</td></tr>)}
        {b.fees > 0 && <tr><td>{o.cod_fee > 0 && o.shipping > 0 ? 'Delivery and pay-on-delivery charge' : o.cod_fee > 0 ? 'Pay-on-delivery charge' : 'Delivery'}</td>{tax && <td />}<td /><td /><td />{tax && <><td className="amt">{money(b.fees - b.feeTax)}</td><td className="amt">{money(b.feeTax)}<small><Rate bps={o.fee_bps} /></small></td></>}<td className="amt">{money(b.fees)}</td></tr>}</tbody></table></div>
    <dl>{tax && <><dt>Taxable value</dt><dd>{money(b.taxable)}</dd>{b.taxes.map((t) => <div key={t.name}><dt>{t.name}</dt><dd>{money(t.amount)}</dd></div>)}</>}{b.adjust !== 0 && <><dt>{b.adjust < 0 ? 'Refund' : 'Other charges'}</dt><dd>{b.adjust < 0 && '−'}{money(Math.abs(b.adjust))}</dd></>}<dt className="sum">Total</dt><dd className="sum">{money(b.due)}</dd>
      {o.credit > 0 && b.due > o.credit && <><dt>Paid with store credit</dt><dd>{money(o.credit)}</dd></>}<dt>{o.payment_status === 'unpaid' ? 'To collect' : 'Paid by'}</dt><dd>{o.payment_status === 'unpaid' && o.credit > 0 ? money(Math.max(0, b.due - o.credit)) : (PAID_WITH[o.payment_method] ?? 'Online')}</dd></dl>
    <footer><p>{gift ? 'GST is charged when the gift card is spent.' : store.settings.invoiceNote || `Thank you for shopping with ${store.name}.`}</p>{tax && <p className="sign">For {name}<span>Authorised signatory</span></p>}</footer></>
}
