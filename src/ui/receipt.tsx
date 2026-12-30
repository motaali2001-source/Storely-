// The small paper bill, 80 mm wide, for a counter printer. The same numbers as the full invoice.
import { dateTime, money, phonePretty } from '#core/format.ts'
import { bill } from '#core/gst.ts'
import type { FullOrder } from '#core/orders.ts'
import type { Store } from '#core/types.ts'
import { PAID_WITH } from './bill.tsx'
export function Receipt({ store, o, shop, link }: { store: Pick<Store, 'name' | 'legal_name' | 'gstin' | 'address' | 'phone' | 'timezone' | 'settings'>; o: FullOrder; shop?: string; link?: string }) {
  const b = bill(store, o, o.items), tax = b.tax > 0 && !!store.gstin, at = o.parcels[0]?.outlet_address
  return <article className="receipt"><header><h1>{store.name}</h1>{(shop ?? o.zone_name) && <p>{shop ?? o.zone_name}</p>}<p>{[at?.line1 ?? store.address.line1, at?.city ?? store.address.city, at?.pincode ?? store.address.pincode].filter(Boolean).join(', ')}</p>{store.phone && <p>{phonePretty(store.phone)}</p>}{store.gstin && <p>GSTIN {store.gstin}</p>}</header>
    <p className="rcols"><span>{tax ? 'Tax invoice' : 'Bill'} {store.settings.invoicePrefix}{o.number}</span><span>{dateTime(o.created_at, store.timezone)}</span></p>{o.phone && <p>{[o.name !== 'Walk-in customer' && o.name, phonePretty(o.phone)].filter(Boolean).join(', ')}</p>}
    <ul>{b.lines.map((i) => <li key={i.id}><span>{i.title}{i.variant && `, ${i.variant}`}</span><span className="rcols"><span>{i.qty} × {money(i.price)}{i.discount > 0 && ` − ${money(i.discount)}`}</span><span>{money(i.total)}</span></span></li>)}</ul>
    <dl>{tax && b.taxes.map((t) => <div key={t.name}><dt>{t.name} in it</dt><dd>{money(t.amount)}</dd></div>)}{b.adjust !== 0 && <div><dt>{b.adjust < 0 ? 'Refund' : 'Other'}</dt><dd>{b.adjust < 0 && '−'}{money(Math.abs(b.adjust))}</dd></div>}<div className="sum"><dt>Total</dt><dd>{money(b.due)}</dd></div>{o.credit > 0 && b.due > o.credit && <div><dt>Store credit</dt><dd>{money(o.credit)}</dd></div>}<div><dt>Paid by</dt><dd>{PAID_WITH[o.payment_method] ?? 'Online'}</dd></div></dl>
    <footer>{link && <div className="rqr" dangerouslySetInnerHTML={{ __html: link }} />}<p>{store.settings.returnDays > 0 && `Bring it back within ${store.settings.returnDays} days with this bill. `}{store.settings.invoiceNote || 'Thank you, come again.'}</p></footer></article>
}
