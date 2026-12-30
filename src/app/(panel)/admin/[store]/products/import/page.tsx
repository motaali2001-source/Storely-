import { importProducts } from '#admin/actions/products.ts'
import { Importer } from '#admin/importer.tsx'
import { Icon } from '#ui/icon.tsx'
import { Head, Panel } from '#ui/kit.tsx'
import { need } from '#web/session.ts'
export const metadata = { title: 'Import and export' }
export default async function Import({ params }: { params: Promise<{ store: string }> }) {
  const s = await need((await params).store, 'products'), slug = s.store.slug, sample = `data:text/csv;charset=utf-8,${encodeURIComponent('\uFEFFHandle,Title,Description,Vendor,Type,Tags,Option1 Name,Option1 Value,Option2 Name,Option2 Value,Variant SKU,Variant Inventory Qty,Variant Price,Variant Compare At Price,Image Src,HSN\ncotton-kurta,Cotton kurta,"Soft handloom cotton.",Your brand,Kurta,"cotton, summer",Size,M,Colour,Blue,KU-M-BL,10,799,1299,,6109\ncotton-kurta,,,,,,,L,,Blue,KU-L-BL,8,799,1299,,\n')}`
  return <div className="main slim"><Head back={['Products', `/admin/${slug}/products`]} title="Import and export" />
    <div className="stack"><Panel title="Import products"><Importer action={importProducts.bind(null, slug) as any} /></Panel>
      <div className="half"><Panel title="Moving from Shopify"><p className="mute">In Shopify, open Products, press Export and pick “CSV for Excel”. Drop that file here as it is. Names, options, prices, stock, tags and photos all come across, and product addresses stay the same.</p></Panel><Panel title="Starting from a list"><p className="mute">Download the sample, fill it in Excel or Google Sheets, then save it as CSV. Use one row for each size or colour, and put https photo links under “Image Src”.</p><p style={{ paddingTop: '.75rem' }}><a className="b sm" href={sample} download="products-sample.csv"><Icon n="download" size={16} />Sample file</a></p></Panel></div>
      <Panel title="Export"><p className="mute">All your products with prices, stock and photo links, in the same format. Your catalogue is yours to take anywhere.</p><p style={{ paddingTop: '.75rem' }}><a className="b" href={`/admin/${slug}/products/export`}><Icon n="download" size={18} />Export products</a></p></Panel></div></div>
}
