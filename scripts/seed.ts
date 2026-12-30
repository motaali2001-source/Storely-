// node scripts/seed.ts          plans + super admin (from SUPERADMIN_EMAIL / SUPERADMIN_PASSWORD)
// node scripts/seed.ts --demo   also three demo brands with 90 days of orders
import sharp from 'sharp'
import { createUser } from '../src/core/auth.ts'
import { saveCollection, saveProduct, type ProductInput } from '../src/core/catalog.ts'
import { hashPassword, sign, token } from '../src/core/crypto.ts'
import { db, json, tenant } from '../src/core/db.ts'
import { env } from '../src/core/env.ts'
import { money, slugify } from '../src/core/format.ts'
import { stateFromPin } from '../src/core/geo.ts'
import { refreshSold } from '../src/core/handlers.ts'
import { saveImage } from '../src/core/media.ts'
import { BY_PRICE, rateOf, taxInside } from '../src/core/pricing.ts'
import { createStore } from '../src/core/stores.ts'
import { makeTheme, section } from '../src/core/themes.ts'
import type { Img, Option, Theme } from '../src/core/types.ts'
import { deleteStore } from './delete-store.ts'
import { seedFloor } from './seed-floor.ts'
import { seedMore } from './seed-more.ts'
import { seedPlatform } from './seed-platform.ts'
import { ART, heroClay, heroFestive, heroWatch, type Pattern } from './art.ts'

export async function seedBase() {
  const plans = [
    { id: 'start', name: 'Start', blurb: 'For a first shop going online', price: 49900, yearly: 499000, product_limit: 100, staff_limit: 2, outlet_limit: 1, ai_limit: 30, position: 1, features: ['Free web address', 'UPI, cards and pay on delivery', 'Couriers all over India', 'Counter billing with barcode scan', 'Reviews, returns and store credit', 'WhatsApp and email campaigns', 'Ready for Google from day one'], allows: [] },
    { id: 'grow', name: 'Grow', blurb: 'For busy brands with staff', price: 149900, yearly: 1499000, product_limit: 2000, staff_limit: 8, outlet_limit: 5, ai_limit: 300, position: 2, features: ['Everything in Start', 'Your own domain', 'Same-day delivery with your riders', 'Up to five shops, each with its own app', 'Left-behind bag reminders'], allows: ['domain', 'riders', 'reminders'] },
    { id: 'scale', name: 'Scale', blurb: 'For chains and marketplaces', price: 499900, yearly: 4999000, product_limit: null, staff_limit: null, outlet_limit: null, ai_limit: 2000, position: 3, features: ['Everything in Grow', 'No limit on products, staff or shops', 'Partner shops with commission'], allows: ['domain', 'riders', 'reminders', 'partners'] },
  ]
  for (const p of plans) await db`insert into plans ${db(p as any)} on conflict (id) do nothing`
  const email = process.env.SUPERADMIN_EMAIL, password = process.env.SUPERADMIN_PASSWORD
  if (email && password && !(await db`select 1 from users where lower(email) = ${email.toLowerCase()}`).length) { await createUser({ email, name: 'Platform owner', password, isOps: true }); console.log(`Super admin: ${email}`) }
  // Without them, whoever has this link chooses the email and the password in the browser. It works once.
  else if (!(await db`select 1 from users where is_ops limit 1`).length && !process.argv.includes('--demo')) console.log(`Open the control room for the first time: ${env.appUrl}/start/${sign('first-owner')}`)
}

// A small, repeatable random number generator, so the demo looks the same every time.
let s0 = 721139
const rnd = () => { s0 = (s0 * 1664525 + 1013904223) >>> 0; return s0 / 4294967296 }
const pick = <T>(a: readonly T[]) => a[Math.floor(rnd() * a.length)]!
const between = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1))

type Item = { t: string; type: string; price: number; mrp?: number; tags: string[]; desc: string; art: () => string[]; opt?: Option[]; attrs?: [string, string][]; cols?: string[]; brand?: string; w?: number }
const C = (bg: string, cloth: string, dark: string, trim: string, accent: string) => ({ bg, cloth, dark, trim, accent })
const S = (...v: string[]): Option[] => [{ name: 'Size', values: v }]
const G = '#e9b744'

const ETHNIC: Item[] = [
  { t: 'Banarasi silk saree in rani pink', type: 'Saree', price: 849900, mrp: 999900, tags: ['saree', 'silk', 'wedding', 'festive'], desc: 'A six-yard Banarasi with woven gold buti across the body and a deep plum border. It drapes softly and holds its pleats all evening.\n\nComes with an unstitched blouse piece.', attrs: [['Fabric', 'Pure silk'], ['Work', 'Woven zari'], ['Length', '5.5 m with 0.8 m blouse piece'], ['Care', 'Dry clean only']], art: () => [ART.saree(C('#f3dbe2', '#a80f4b', '#d5487b', G, '#3f1140'), 'buti'), ART.dupatta(C('#f3dbe2', '#a80f4b', '#d5487b', G, '#3f1140'), 'buti')] },
  { t: 'Ivory sherwani with maroon stole', type: 'Sherwani', price: 1549900, mrp: 1799900, tags: ['sherwani', 'wedding', 'groom'], desc: 'Tone-on-tone jaal embroidery on a silk blend, lined in cotton so you can dance in it. The stole is included.\n\nOur tailor alters sleeves and length for free.', opt: S('38', '40', '42', '44'), attrs: [['Fabric', 'Silk blend'], ['Lining', 'Cotton'], ['Includes', 'Sherwani, stole and churidar'], ['Care', 'Dry clean only']], art: () => [ART.sherwani(C('#e6ddcf', '#f4e8d2', '#ddc79b', '#b98a2c', '#8d1238'), 'jaal', true), ART.sherwani(C('#e6ddcf', '#f4e8d2', '#ddc79b', '#b98a2c', '#8d1238'), 'jaal')] },
  { t: 'Indigo block-print kurta', type: 'Kurta', price: 189900, mrp: 229900, tags: ['kurta', 'cotton', 'men', 'block print'], desc: 'Hand-blocked cotton in deep indigo, with a gold-piped placket. Light enough for a June afternoon.', opt: S('S', 'M', 'L', 'XL', 'XXL'), attrs: [['Fabric', 'Cotton'], ['Fit', 'Regular'], ['Care', 'Hand wash cold, first wash separately']], art: () => [ART.kurta(C('#d9e2ee', '#1f3f7a', '#4767a6', '#e7c676', '#ffffff'), 'block')] },
  { t: 'Marigold lehenga set', type: 'Lehenga', price: 1299900, mrp: 1599900, tags: ['lehenga', 'wedding', 'festive', 'women'], desc: 'A twelve-panel lehenga in burnt marigold with a plum choli and a sheer dupatta. Made for haldi and sangeet.', opt: S('XS', 'S', 'M', 'L'), attrs: [['Fabric', 'Art silk'], ['Set', 'Lehenga, choli and dupatta'], ['Flare', '3.2 m'], ['Care', 'Dry clean only']], art: () => [ART.lehenga(C('#f6dfcb', '#d1481f', '#ee8a3a', '#f4cf6b', '#7c1440'), 'jaal')] },
  { t: 'Peacock green anarkali', type: 'Anarkali', price: 349900, mrp: 429900, tags: ['anarkali', 'festive', 'women'], desc: 'A floor-grazing anarkali with a gathered waist and three rows of gold piping at the hem.', opt: S('XS', 'S', 'M', 'L', 'XL'), attrs: [['Fabric', 'Viscose'], ['Length', '132 cm'], ['Care', 'Gentle machine wash']], art: () => [ART.anarkali(C('#dcebe3', '#0f6a55', '#3c9a80', '#efc561', '#0a4438'), 'buti')] },
  { t: 'Bandhani dupatta in jamun', type: 'Dupatta', price: 129900, mrp: 159900, tags: ['dupatta', 'bandhani', 'women'], desc: 'Tied and dyed by hand in Kutch. Each dot is a knot somebody made.', attrs: [['Fabric', 'Georgette'], ['Length', '2.4 m'], ['Care', 'Dry clean only']], art: () => [ART.dupatta(C('#efe3f1', '#6b2a7d', '#a86ab8', '#f0c04f', '#d2336c'), 'dots')] },
  { t: 'Embroidered potli bag', type: 'Bag', price: 89900, mrp: 119900, tags: ['bag', 'wedding', 'gift'], desc: 'Room for a phone, keys and an envelope. Pull the tassels to close.', attrs: [['Fabric', 'Raw silk'], ['Size', '24 × 20 cm']], art: () => [ART.potli(C('#f7e9c9', '#b3154f', '#dd5a86', '#edbd4b', '#5a1038'), 'jaal')] },
  { t: 'Gold tilla jutti', type: 'Footwear', price: 169900, mrp: 199900, tags: ['jutti', 'footwear', 'wedding'], desc: 'Leather juttis with a cushioned insole. They soften after two or three wears.', opt: S('5', '6', '7', '8', '9'), attrs: [['Upper', 'Embroidered silk'], ['Sole', 'Leather']], art: () => [ART.jutti(C('#e2e7ef', '#c4932d', '#8c6413', '#fff0c2', '#7c1440'), 'buti')] },
  { t: 'Kanjivaram saree in temple green', type: 'Saree', price: 1149900, mrp: 1349900, tags: ['saree', 'silk', 'wedding'], desc: 'Heavy mulberry silk with a contrast temple border. An heirloom weight, woven to last.', attrs: [['Fabric', 'Mulberry silk'], ['Work', 'Temple border'], ['Care', 'Dry clean only']], art: () => [ART.saree(C('#dfe9dc', '#17604a', '#3d8f73', G, '#8d1238'), 'jaal')] },
  { t: 'Midnight velvet sherwani', type: 'Sherwani', price: 1899900, mrp: 2199900, tags: ['sherwani', 'wedding', 'groom', 'winter'], desc: 'Cotton velvet in midnight blue with antique gold thread at the placket and cuffs.', opt: S('38', '40', '42', '44'), attrs: [['Fabric', 'Cotton velvet'], ['Care', 'Dry clean only']], art: () => [ART.sherwani(C('#dfe0ea', '#1a2148', '#39427c', '#d9ae4a', '#8d1238'), 'buti')] },
  { t: 'Mustard linen kurta', type: 'Kurta', price: 219900, tags: ['kurta', 'linen', 'men', 'puja'], desc: 'Washed linen in puja-morning mustard. It creases, and it should.', opt: S('S', 'M', 'L', 'XL'), attrs: [['Fabric', 'Linen'], ['Fit', 'Relaxed'], ['Care', 'Machine wash cold']], art: () => [ART.kurta(C('#f4ead2', '#d59a1e', '#b37a0c', '#fff3cf', '#ffffff'), 'plain')] },
  { t: 'Handloom tant saree with red border', type: 'Saree', price: 159900, mrp: 189900, tags: ['saree', 'cotton', 'tant', 'puja'], desc: 'Fine Bengal cotton from Shantipur, starched and folded the traditional way. The red border is for Ashtami morning.', attrs: [['Fabric', 'Cotton'], ['Woven in', 'Shantipur, West Bengal'], ['Care', 'Hand wash, starch lightly']], art: () => [ART.saree(C('#ece7df', '#f6efe2', '#e2d2b4', G, '#b51d24'), 'dots')] },
  { t: 'Rose chikankari anarkali', type: 'Anarkali', price: 299900, mrp: 369900, tags: ['anarkali', 'chikankari', 'women', 'cotton'], desc: 'White-on-rose chikankari from Lucknow on soft mulmul, with a cotton slip.', opt: S('S', 'M', 'L', 'XL'), attrs: [['Fabric', 'Mulmul cotton'], ['Work', 'Hand chikankari'], ['Care', 'Hand wash cold']], art: () => [ART.anarkali(C('#f7e6e6', '#e08f9c', '#f8dadd', '#ffffff', '#c96577'), 'buti')] },
  { t: 'Ikat cotton kurta', type: 'Kurta', price: 169900, mrp: 199900, tags: ['kurta', 'ikat', 'men', 'cotton'], desc: 'Pochampally ikat in brick red. The slightly blurred edge of the pattern is how you know it is real.', opt: S('S', 'M', 'L', 'XL', 'XXL'), attrs: [['Fabric', 'Cotton'], ['Woven in', 'Pochampally, Telangana']], art: () => [ART.kurta(C('#ece1da', '#a23526', '#dc8060', '#f3d9b1', '#ffffff'), 'ikat')] },
  { t: 'Silver jaal potli bag', type: 'Bag', price: 99900, tags: ['bag', 'wedding', 'gift'], desc: 'Slate silk with silver jaal work and a sturdy loop handle.', attrs: [['Fabric', 'Raw silk'], ['Size', '24 × 20 cm']], art: () => [ART.potli(C('#e3e6ea', '#4c5a72', '#8695b0', '#e4e7ee', '#2d3648'), 'jaal')] },
  { t: 'Saffron bandhani dupatta', type: 'Dupatta', price: 119900, mrp: 149900, tags: ['dupatta', 'bandhani', 'women', 'festive'], desc: 'Bright saffron with a pink border. Wear it over plain white and you are done.', attrs: [['Fabric', 'Georgette'], ['Length', '2.4 m']], art: () => [ART.dupatta(C('#f8ecd6', '#e07a12', '#f8b04b', '#fff0c9', '#b0134f'), 'dots')] },
]
const WATCHES: Item[] = [
  ['Prahar chronograph, tan leather', 1299500, 1499500, C('#e3e1ea', '#8a5a34', '#5c3a1e', '#dcae4b', '#173450'), true, false], ['Prahar chronograph, black', 1349500, 1499500, C('#d9d9de', '#26232a', '#0f0e12', '#c9ccd3', '#1b1b22'), true, false], ['Ghadi classic, cream dial', 749500, 899500, C('#e8e2d6', '#5b3a24', '#3d2616', '#caa04a', '#ece0c6'), false, false],
  ['Ghadi classic, emerald dial', 799500, null, C('#dbe6e0', '#2a211b', '#120d0a', '#d9b45a', '#0f5a45'), false, false], ['Sandhya steel, sunset dial', 999500, 1149500, C('#e9ddd8', '#b9bec7', '#8b92a0', '#d7dbe2', '#a8431f'), false, true], ['Sandhya steel, midnight dial', 999500, null, C('#dadfe8', '#aab1bd', '#7f8897', '#dfe3ea', '#16264a'), false, true],
  ['Kshan field watch, olive', 549500, 649500, C('#e2e4d8', '#59613a', '#3a4025', '#c8ccc4', '#2c321e'), false, false], ['Kshan field watch, sand', 549500, 649500, C('#ece5d8', '#c3a878', '#9b8355', '#b9bdc4', '#3b352c'), false, false],
].map(([t, price, mrp, p, ch, mesh]) => ({ t, price, mrp: mrp ?? undefined, type: 'Watch', tags: ['watch', ch ? 'chronograph' : 'classic', mesh ? 'steel' : 'leather'], desc: `${ch ? 'Three working sub-dials and a one-tenth stopwatch' : 'Two hands, a thin red second and nothing you do not need'}, in a 40 mm case with a sapphire crystal.\n\nServiced free for two years at any of our counters.`, attrs: [['Case', '40 mm steel'], ['Glass', 'Sapphire crystal'], ['Strap', mesh ? 'Steel mesh' : 'Italian leather'], ['Water', '5 ATM'], ['Warranty', '2 years']], art: () => [ART.watch(p as any, ch as boolean, mesh as boolean)] }) as Item)
const HOME: Item[] = [
  { t: 'Bishnupur terracotta vase', type: 'Vase', price: 149900, mrp: 179900, tags: ['vase', 'terracotta', 'gift'], desc: 'Thrown in Bishnupur and fired twice, with a comb pattern pressed in by hand.', attrs: [['Height', '28 cm'], ['Material', 'Terracotta']], art: () => [ART.pot(C('#cfe3df', '#b4532f', '#8f3d20', '#e7a33c', '#d24a6a'), 'vase', 'ikat')] },
  { t: 'Checked morning mug', type: 'Mug', price: 44900, mrp: 54900, tags: ['mug', 'kitchen', 'gift'], desc: 'Holds 320 ml, which is one proper cup of chai and a refill.', opt: [{ name: 'Colour', values: ['Oat', 'Indigo'] }], attrs: [['Holds', '320 ml'], ['Safe in', 'Microwave and dishwasher']], art: () => [ART.pot(C('#dfe8e2', '#f1e6d2', '#c9a878', '#d98a2b', '#b4532f'), 'mug', 'check'), ART.pot(C('#dde4ee', '#2b4a86', '#5c7dbb', '#d98a2b', '#b4532f'), 'mug', 'check')] },
  { t: 'Block-print cushion cover', type: 'Cushion', price: 69900, mrp: 84900, tags: ['cushion', 'block print', 'cotton'], desc: 'Hand-blocked in Bagru on heavy cotton. Fits a 45 cm filler.', attrs: [['Size', '45 × 45 cm'], ['Fabric', 'Cotton canvas']], art: () => [ART.cushion(C('#e6ece2', '#f3ead9', '#24487c', '#24487c', '#c7502f'), 'block')] },
  { t: 'Teal glazed planter', type: 'Planter', price: 119900, tags: ['planter', 'garden'], desc: 'A drainage hole and a matching saucer, so your plant and your floor both survive.', attrs: [['Diameter', '20 cm'], ['Material', 'Stoneware']], art: () => [ART.pot(C('#e8efe6', '#0f5f59', '#0a4541', '#f0c36a', '#e06b3c'), 'planter', 'block')] },
  { t: 'Beeswax jar candle, mogra', type: 'Candle', price: 59900, mrp: 74900, tags: ['candle', 'gift'], desc: 'Smells like a gajra on a warm evening. Burns for about 40 hours.', attrs: [['Burns for', '40 hours'], ['Wax', 'Beeswax and coconut']], art: () => [ART.pot(C('#efe4ea', '#f3dfc6', '#d8b98f', '#e9b744', '#8d1238'), 'lamp', 'dots')] },
  { t: 'Fruit bowl in burnt ochre', type: 'Bowl', price: 134900, mrp: 159900, tags: ['bowl', 'kitchen'], desc: 'Wide enough for six mangoes, heavy enough to stay put.', attrs: [['Diameter', '30 cm'], ['Material', 'Stoneware']], art: () => [ART.pot(C('#e3e9ee', '#c0672a', '#8d4417', '#f0b429', '#cf3f35'), 'bowl', 'jaal')] },
  { t: 'Masala storage jar', type: 'Jar', price: 39900, tags: ['jar', 'kitchen'], desc: 'An airtight acacia lid over glazed stoneware. Keeps garam masala garam.', opt: [{ name: 'Size', values: ['500 ml', '1 litre'] }], attrs: [['Lid', 'Acacia wood']], art: () => [ART.pot(C('#eee8dc', '#e7dcc8', '#24487c', '#24487c', '#b4532f'), 'jar', 'ikat')] },
  { t: 'Ikat cushion cover in rust', type: 'Cushion', price: 74900, tags: ['cushion', 'ikat', 'cotton'], desc: 'Handwoven ikat with a hidden zip. Fits a 45 cm filler.', attrs: [['Size', '45 × 45 cm'], ['Fabric', 'Cotton']], art: () => [ART.cushion(C('#ece6e0', '#b14a2a', '#edc9a4', '#f3dfb9', '#14514c'), 'ikat')] },
]

const PEOPLE = 'Ananya Das,Sourav Maity,Priya Sharma,Rahul Jana,Moumita Bera,Arjun Mehta,Sneha Iyer,Debashis Pal,Fatima Khatun,Vikram Singh,Rituparna Ghosh,Imran Sheikh,Kavya Nair,Subhajit Samanta,Neha Gupta,Aritra Sen,Pooja Yadav,Sayantan Roy,Meera Joshi,Tanmoy Bhunia,Nusrat Begum,Karan Malhotra,Shreya Banerjee,Amit Dolai,Lakshmi Rao,Rohit Adhikari,Ishita Mondal,Farhan Ali,Divya Menon,Biswajit Kar,Anjali Verma,Suman Hazra,Payel Manna,Nikhil Kulkarni,Soma Pradhan,Zoya Khan,Abhishek Dey,Tanvi Shah,Gopal Mishra,Riya Chakraborty'.split(',')
/** First names and family names that go together, most of them from around the shop. */
const names = (x: string) => x.split(' '), LOCAL: [string[], string[]] = [names('Riya Anjali Moumita Suman Sourav Rohit Payel Arpita Debjani Subhajit Tanmoy Sohini Ishita Rituparna Soumik Mousumi Kaushik Priyanka Abhijit Madhumita Sayan Koyel Partha Sharmistha Anirban Tapas Rina Biswajit Shampa Dipankar'), names('Sen Das Roy Ghosh Maity Jana Bera Mondal Pal Dutta Chakraborty Mukherjee Banerjee Hazra Adhikari Samanta Kar Bhattacharya Manna Pradhan Bhunia Dolai Ghorai Sahoo')]
const FOLK: [string[], string[]][] = [LOCAL, LOCAL, LOCAL, LOCAL, [names('Farhan Zoya Imran Nusrat Ayesha Salma Rehan Tasnim Arif Shabnam Sabina Asif'), names('Ali Khan Sheikh Mallick Rahman Mirza Laskar Khatun')], [names('Kavya Arjun Meera Rahul Neha Vikram Sneha Karthik Pooja Aditya Divya Nikhil'), names('Nair Sharma Verma Iyer Patel Shah Reddy Kulkarni Gupta Singh Menon Joshi')]]
const TOWNS: [string, string, number][] = [['Panskura', '721139', 7], ['Tamluk', '721636', 4], ['Kharagpur', '721301', 3], ['Haldia', '721602', 2], ['Kolkata', '700029', 6], ['Howrah', '711101', 3], ['Mumbai', '400053', 2], ['Bengaluru', '560034', 2], ['Delhi', '110017', 1], ['Pune', '411038', 1]]
const STREETS = ['Station Road', 'Old Bazar Road', 'College Para', 'Netaji Lane', 'Hospital Road', 'Lake View Road', 'Rabindra Sarani', 'Ghatal Road']

type Demo = { slug: string; name: string; business: string; items: Item[]; theme: (img: Img, imgs: Img[]) => Partial<Theme>; hero: string; perDay: number; email: string; phone: string; about: string; line: string; outlets: { name: string; handle: string; line1: string; city: string; pin: string; lat: number; lng: number; phone: string }[]; collections: { title: string; tag: string; description: string }[]; local: boolean; tax: number; partner?: { name: string; handle: string; line1: string; city: string; pin: string; lat: number; lng: number; phone: string; about: string; type: string; commission: number } }
const DEMOS: Demo[] = [
  {
    slug: 'rangmahal', name: 'Rangmahal', business: 'ethnic', items: ETHNIC, hero: heroFestive({ bg: '#f3c9d4', cloth: '#b0134f', dark: '#e0668f', trim: '#f0c04f', accent: '#5a1038' }), perDay: 6, email: 'hello@rangmahal.example', phone: '919800011111', local: true, tax: BY_PRICE,
    line: 'Wedding and festive wear from Panskura', about: 'Wedding and festive wear from three family shops in Purba Medinipur.', collections: [{ title: 'Sarees', tag: 'saree', description: 'Banarasi, Kanjivaram and Bengal handloom, checked by hand before they leave the shop.' }, { title: 'Kurtas', tag: 'kurta', description: 'Cotton and linen kurtas for puja mornings and office Fridays.' }, { title: 'For the wedding', tag: 'wedding', description: 'Lehengas, sherwanis and everything that goes with them.' }, { title: 'Dupattas', tag: 'dupatta', description: 'Bandhani and silk, to finish an outfit or start one.' }, { title: 'Under the mandap', tag: 'groom', description: 'Sherwanis with free alterations.' }, { title: 'Gifts', tag: 'gift', description: 'Small things in good boxes.' }],
    outlets: [{ name: 'Rangmahal Station Road', handle: 'station-road', line1: '14 Station Road', city: 'Panskura', pin: '721139', lat: 22.3927, lng: 87.7427, phone: '919800022221' }, { name: 'Rangmahal Tamluk', handle: 'tamluk', line1: '3 Bargabhima Lane', city: 'Tamluk', pin: '721636', lat: 22.2996, lng: 87.9204, phone: '919800022222' }, { name: 'Rangmahal Kharagpur', handle: 'kharagpur', line1: '88 Gole Bazar', city: 'Kharagpur', pin: '721301', lat: 22.3392, lng: 87.325, phone: '919800022223' }],
    partner: { name: 'Potli Ghar', handle: 'potli-ghar', line1: '9 Ghatal Road', city: 'Panskura', pin: '721139', lat: 22.401, lng: 87.739, phone: '919800022224', about: 'Two sisters who embroider bags to match your outfit.', type: 'Bag', commission: 1500 },
    theme: (hero, im) => ({ announcement: { text: 'Same-day delivery in Panskura, Tamluk and Kharagpur. Try it on at your door.', link: '/pages/shipping' }, menu: [{ label: 'Sarees', href: '/c/sarees' }, { label: 'Wedding', href: '/c/for-the-wedding' }, { label: 'Kurtas', href: '/c/kurtas' }, { label: 'All', href: '/c/all' }],
      sections: [section('hero', { image: hero.src, title: 'Dressed for the baraat by tonight', text: 'Order from our shops in Panskura, Tamluk or Kharagpur. A rider brings it the same day and waits while you try it on.', button: 'Shop the wedding edit', href: '/c/for-the-wedding' }),
        section('promise', { items: [{ icon: 'clock', title: 'Same day', text: 'Within 8 km of our shops' }, { icon: 'hanger', title: 'Try it first', text: 'Hand back what does not fit' }, { icon: 'cash', title: 'Pay at the door', text: 'Cash or UPI' }, { icon: 'shield', title: 'Free alterations', text: 'On every sherwani' }] }),
        section('products', { title: 'New on the rail', source: 'new', limit: 8 }), section('collections', { title: 'Find your occasion', limit: 6 }), section('offer', { title: 'Wedding season: 10% off', text: 'On orders above ₹2,999. One use per customer.', code: 'BARAAT10', ends: new Date(Date.now() + 9 * 864e5).toISOString().slice(0, 16), button: 'Shop now', href: '/c/all' }),
        section('products', { title: 'Loved this month', source: 'best', limit: 4 }), section('banner', { image: im[11]!.src, title: 'Tant, straight from Shantipur', text: 'We buy from eleven weaving families and pay on the day. Every saree carries the weaver’s name on its tag.', button: 'See Bengal cotton', href: '/c/sarees', side: 'left' }), section('reviews', { title: 'After the wedding' }), section('outlets', { title: 'Our three shops' }),
        section('faq', { title: 'Good to know', items: [{ q: 'How does trying at the door work?', a: 'The rider waits up to 10 minutes. Keep what you like, hand back the rest, and pay only for what you keep.' }, { q: 'Do you alter sherwanis?', a: 'Yes, sleeves and length are free. Tell us your height in the order note.' }, { q: 'Do you deliver outside Purba Medinipur?', a: 'Yes, by courier across India in 3 to 6 days.' }] })], footer: { about: 'Wedding and festive wear from three family shops in Purba Medinipur.', links: makeTheme('rani').footer.links, instagram: 'https://instagram.com/' } }),
  },
  {
    slug: 'samay', name: 'Samay Watch Co.', business: 'electronics', items: WATCHES, hero: heroWatch(), perDay: 2, email: 'desk@samay.example', phone: '919800033333', local: false, tax: 1800, line: 'Watches designed in Kolkata', about: 'Watches designed in Kolkata, assembled in Bengaluru.',
    collections: [{ title: 'Chronographs', tag: 'chronograph', description: 'Three sub-dials, one steady hand.' }, { title: 'Leather', tag: 'leather', description: 'Straps that look better in year three.' }, { title: 'Steel', tag: 'steel', description: 'Mesh bracelets you can size at home.' }], outlets: [{ name: 'Samay Studio', handle: 'studio', line1: '21 Park Street', city: 'Kolkata', pin: '700016', lat: 22.5535, lng: 88.3512, phone: '919800033334' }],
    theme: (hero) => ({ menu: [{ label: 'Chronographs', href: '/c/chronographs' }, { label: 'Leather', href: '/c/leather' }, { label: 'Steel', href: '/c/steel' }, { label: 'All watches', href: '/c/all' }], sections: [section('hero', { image: hero.src, title: 'Kept in Kolkata time', text: 'Forty-millimetre steel, sapphire glass and two years of free service.', button: 'See the watches', href: '/c/all', layout: 'cover' }), section('products', { title: 'The collection', source: 'new', limit: 8 }), section('promise', { items: [{ icon: 'shield', title: '2-year warranty', text: 'Serviced at our studio' }, { icon: 'truck', title: 'Insured delivery', text: 'Across India, free' }, { icon: 'return', title: '10-day returns', text: 'If it is not for you' }] }), section('reviews', { title: 'On other wrists' }), section('outlets', { title: 'Try one on' })] }),
  },
  {
    slug: 'mitti', name: 'Mitti Ghar', business: 'home', items: HOME, hero: heroClay(), perDay: 3, email: 'namaste@mittighar.example', phone: '919800044444', local: false, tax: 500, line: 'Pottery and textiles from small workshops', about: 'Pottery and textiles from small workshops across India.',
    collections: [{ title: 'Kitchen', tag: 'kitchen', description: 'Mugs, jars and bowls that survive daily use.' }, { title: 'Cushions', tag: 'cushion', description: 'Hand-blocked and handwoven covers.' }, { title: 'Gifts', tag: 'gift', description: 'Ready to give, wrapped in newspaper print.' }], outlets: [{ name: 'Mitti Ghar Workshop', handle: 'workshop', line1: '7 Sonajhuri Haat', city: 'Bolpur', pin: '731204', lat: 23.6686, lng: 87.6846, phone: '919800044445' }],
    theme: (hero) => ({ announcement: { text: 'Free delivery above ₹999' }, menu: [{ label: 'Kitchen', href: '/c/kitchen' }, { label: 'Cushions', href: '/c/cushions' }, { label: 'Gifts', href: '/c/gifts' }, { label: 'All', href: '/c/all' }], sections: [section('hero', { image: hero.src, title: 'Made of clay and patience', text: 'Pots, mugs and cushions from fourteen small workshops, packed so they arrive in one piece.', button: 'Shop everything', href: '/c/all' }), section('products', { title: 'Just out of the kiln', source: 'new', limit: 8 }), section('collections', { title: 'Around the house', limit: 3 }), section('reviews', { title: 'In other homes' }), section('promise'), section('faq')] }),
  },
]

const picture = async (storeId: number, svg: string, alt: string) => saveImage(storeId, await sharp(Buffer.from(svg)).png({ compressionLevel: 1 }).toBuffer(), alt, svg)

export async function seedDemo() {
  const [plan] = await db`select id from plans where id = 'scale'`
  // Everyone with this code knows these passwords. So on the internet the control room gets no demo account: its owner opens it with the link.
  if (!env.host) await createUser({ email: 'admin@storely.test', name: 'Mehebub', password: 'admin-control-2026', isOps: true }).catch(() => {})
  const owner = await createUser({ email: 'demo@storely.test', name: 'Demo Owner', password: 'demo-store-2026' })
  const helper = await createUser({ email: 'packing@storely.test', name: 'Rina Packing', password: 'demo-store-2026' })
  const pin = await hashPassword('112233')
  for (const d of DEMOS) {
    const st = await createStore({ ownerId: owner.id, name: d.name, slug: d.slug, business: d.business, email: d.email, phone: d.phone, planId: plan!.id })
    const img = (svg: string, alt: string) => picture(st.id, svg, alt)
    await tenant(st.id, async (q) => {
      await q`delete from outlets where store_id = ${st.id}`
      const hours = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((x) => [x, [600, 1260]]))
      for (const [i, o] of d.outlets.entries()) await q`insert into outlets ${q({ store_id: st.id, handle: o.handle, name: o.name, phone: o.phone, pin_hash: pin, address: json({ line1: o.line1, city: o.city, state: 'West Bengal', pincode: o.pin }), pincode: o.pin, lat: o.lat, lng: o.lng, hours: json(hours), prep_min: 12, position: i } as any)}`
      if (d.partner) await q`insert into outlets ${q({ store_id: st.id, handle: d.partner.handle, name: d.partner.name, kind: 'partner', about: d.partner.about, phone: d.partner.phone, pin_hash: pin, address: json({ line1: d.partner.line1, city: d.partner.city, state: 'West Bengal', pincode: d.partner.pin }), pincode: d.partner.pin, lat: d.partner.lat, lng: d.partner.lng, hours: json(hours), prep_min: 20, position: 9, commission_bps: d.partner.commission } as any)}`
      if (d.local) {
        await q`insert into zones (store_id, name, kind, mode, radius_km, fee, free_above, eta_min, try_at_door, position) values (${st.id}, 'Same day, try at the door', 'radius', 'local', 8, 4900, 199900, 60, true, 0)`
        for (const [n, ph, v] of [['Raju Maity', '919800055551', 'bike'], ['Sk. Alam', '919800055552', 'bike'], ['Bapi Das', '919800055553', 'cycle']] as const) await q`insert into riders (store_id, name, phone, pin_hash, vehicle, online, seen_at, lat, lng) values (${st.id}, ${n}, ${ph}, ${pin}, ${v}, ${v === 'bike'}, now(), 22.39, 87.74)`
      }
      await q`insert into integrations (store_id, kind, provider, enabled, live, settings) values (${st.id}, 'payment', 'upi', true, true, ${json({ upiId: `${d.slug}@okexample`, payee: d.name })})`
      for (const c of [['BARAAT10', '10% off wedding wear', 'percent', 1000, 299900, 150000, 1, false], ['WELCOME100', '₹100 off your first order', 'fixed', 10000, 99900, null, null, true], ['FREESHIP', 'Free delivery', 'free_shipping', 0, 0, null, null, false]] as const) await q`insert into discounts (store_id, code, title, kind, value, min_subtotal, max_off, per_customer, first_order) values (${st.id}, ${c[0]}, ${c[1]}, ${c[2]}, ${c[3]}, ${c[4]}, ${c[5]}, ${c[6]}, ${c[7]})`
    })
    const outlets = (await db`select id from outlets where store_id = ${st.id} and kind = 'own' order by position`).map((o) => o.id as number), partner = (await db`select id from outlets where store_id = ${st.id} and kind = 'partner'`)[0]?.id as number | undefined
    const heroImg = await img(d.hero, d.name), firsts: Img[] = [], ids: number[] = []
    for (const [i, it] of d.items.entries()) {
      const imgs = await Promise.all(it.art().map((s, n) => img(s, n ? `${it.t}, view ${n + 1}` : it.t)))
      firsts.push(imgs[0]!)
      const values = it.opt?.[0]?.values ?? [null], theirs = partner && it.type === d.partner?.type, homes = theirs ? [partner] : outlets
      const input: ProductInput = {
        title: it.t, description: it.desc, brand: theirs ? d.partner!.name : d.name, type: it.type, status: 'active', tags: it.tags, options: it.opt ?? [], images: imgs, attrs: [...(it.attrs ?? []), ['Country of origin', 'India']], hsn: d.slug === 'samay' ? '9102' : d.slug === 'mitti' ? '6912' : '6204', tax_bps: d.tax, outlet_id: theirs ? partner : null,
        variants: values.map((v, n) => ({ o1: v, price: it.price + (v === '1 litre' ? 15000 : 0), mrp: it.mrp ?? null, cost: Math.round(it.price * .52), sku: `${d.slug.slice(0, 2).toUpperCase()}-${String(i + 1).padStart(3, '0')}${v ? `-${v.replace(/\W/g, '').toUpperCase()}` : ''}`, weight_g: 450, image: it.opt?.[0]?.name === 'Colour' ? n : null, stock: Object.fromEntries(homes.map((o, k) => [o, i === 6 && n === 0 ? 0 : k === 0 ? between(i % 5 === 0 ? 1 : 4, 14) : between(0, 6)])) })),
      }
      const p = await tenant(st.id, (q) => saveProduct(q, st.id, input, null, 'Demo Owner'))
      ids.push(p.id)
      await db`update products set published_at = now() - ${`${(d.items.length - i) * 3} days`}::interval, created_at = now() - ${`${(d.items.length - i) * 3 + 60} days`}::interval where id = ${p.id}`
    }
    await tenant(st.id, async (q) => { for (const [i, c] of d.collections.entries()) { const saved = await saveCollection(q, st.id, { title: c.title, description: c.description, kind: 'smart', sort: 'featured', active: true, image: firsts[d.items.findIndex((x) => x.tags.includes(c.tag))]!.src, rules: { match: 'any', rules: [{ field: 'tag', op: 'is', value: c.tag }] } }, null); await q`update collections set position = ${i + 1} where store_id = ${st.id} and id = ${saved.id}` } })
    const theme = makeTheme({ ethnic: 'rani', electronics: 'kajal', home: 'peacock' }[d.business]!, d.theme(heroImg, firsts))
    await db`update stores set theme = ${json(theme)}, seo = seo || ${json({ title: `${d.name}: ${d.line}`, description: d.about, image: heroImg.src })}, settings = settings || ${json({ taxBps: d.tax, officer: 'Mousumi Jana, customer care' })}, created_at = now() - interval '95 days', address = ${json({ line1: d.outlets[0]!.line1, city: d.outlets[0]!.city, state: 'West Bengal', pincode: d.outlets[0]!.pin })}, legal_name = ${d.name + ' Retail LLP'}, gstin = '19ABCDE1234F1Z5' where id = ${st.id}`
    await db`insert into members (store_id, user_id, role) values (${st.id}, ${helper.id}, 'fulfilment') on conflict do nothing`
    await history(st.id, d, outlets, partner)
    await seedMore(st.id, d.business, d.local, outlets, { rnd, pick, between }); await seedFloor(st.id, d.business, { pick, between })
    console.log(`Demo store: ${d.name} (/${d.slug})`)
  }
  await refreshSold()
}

/** Draws every demo picture again, for hosts that build the site from scratch each time. The names come from the drawing, so they stay the same. */
export async function drawDemo() {
  for (const d of DEMOS) { const [st] = await db`select id from stores where slug = ${d.slug}`; if (st) for (const svg of [d.hero, ...d.items.flatMap((i) => i.art())]) await picture(st.id, svg, '') }
}

/** 90 days of orders, visits and messages. Written in bulk, straight into the tables. */
async function history(storeId: number, d: Demo, outlets: number[], partner?: number) {
  const vs = await db`select v.id, v.product_id, v.title as vt, v.sku, v.price, v.mrp, v.cost, p.title, p.hsn, p.tax_bps, p.outlet_id, p.images -> 0 ->> 'src' as image from variants v join products p on p.id = v.product_id where v.store_id = ${storeId}`
  const riders = (await db`select id from riders where store_id = ${storeId}`).map((r) => r.id as number)
  // Customers turn up one by one. About half of the orders come from somebody new; the rest from people who came before, and those who came often come again.
  const towns = TOWNS.flatMap((t) => Array(t[2]).fill(t)) as [string, string, number][], cust: { key: number; name: string; phone: string; email: string | null; addresses: any[]; since: Date }[] = [], known = new Set<string>(), again: number[] = []
  const nameFor = () => { for (let k = 0; k < 50; k++) { const p = pick(FOLK), n = `${pick(p[0])} ${pick(p[1])}`; if (!known.has(n)) { known.add(n); return n } } return pick(PEOPLE) }
  const someone = (at: Date) => {
    if (cust.length > 5 && rnd() < .5) { let c = cust[pick(again)]!; for (let k = 0; k < 6 && again.filter((x) => x === c.key).length > 7; k++) c = cust[pick(again)]!; again.push(c.key); return c }
    const [city, pin] = pick(towns), i = cust.length, name = PEOPLE[i] ?? nameFor(), c = { key: i, name, phone: `91${98300 + i}${String(10000 + i * 137).slice(0, 5)}`, email: rnd() < .5 ? `${slugify(name, 20).replace('-', '.')}${i > 80 ? i : ''}@example.com` : null, addresses: [{ line1: `${between(1, 140)} ${pick(STREETS)}`, city, state: stateFromPin(pin), pincode: pin }], since: at }
    known.add(name); cust.push(c); again.push(i); return c
  }
  const orders: any[] = [], items: any[] = [], ffs: any[] = [], evs: any[] = [], pays: any[] = []
  let number = 1001
  for (let day = 90; day >= 0; day--) {
    const date = new Date(Date.now() - day * 864e5), weekend = [0, 6].includes(date.getUTCDay()), n = Math.max(day === 0 ? 3 : 0, Math.round(d.perDay * (1.5 - day / 120) * (weekend ? 1.45 : 1) * (.55 + rnd() * .9)))
    // Shoppers are awake from about 9 in the morning to 11 at night, and busiest after dinner.
    const midnight = Math.floor((date.getTime() + 198e5) / 864e5) * 864e5 - 198e5, until = day === 0 ? Math.max(1, (Date.now() - midnight) / 36e5 - .1) : 23.2, from = Math.min(9, until * .4), times = Array.from({ length: n }, () => midnight + (from + (until - from) * Math.sqrt(rnd())) * 36e5).sort((a, b) => a - b)
    for (let k = 0; k < n; k++) {
      const at = new Date(times[k]!), c = someone(at), theirs = !!partner && rnd() < .1, shelf = vs.filter((v) => (theirs ? v.outlet_id === partner : v.outlet_id == null)), a = (c.addresses as any[])[0], local = d.local && ['721139', '721636', '721301'].includes(a.pincode)
      const lines = Array.from({ length: rnd() < .72 ? 1 : rnd() < .8 ? 2 : 3 }, () => pick(shelf)).filter((v, i, all) => all.findIndex((x) => x.id === v.id) === i).map((v) => ({ v, q: v.price < 200000 && rnd() < .2 ? 2 : 1 }))
      const subtotal = lines.reduce((x, l) => x + l.v.price * l.q, 0), discount = subtotal > 299900 && rnd() < .22 ? Math.min(150000, Math.floor(subtotal * .1)) : 0, shipping = local ? (subtotal >= 199900 ? 0 : 4900) : subtotal >= 99900 ? 0 : 6000
      const method = rnd() < .5 ? 'cod' : rnd() < .82 ? 'razorpay' : 'upi', r = rnd(), status = day > 3 ? (r < .885 ? 'delivered' : r < .95 ? 'cancelled' : 'returned') : day > 1 ? (r < .6 ? 'delivered' : 'shipped') : day === 1 ? pick(['shipped', 'packed', 'delivered']) : ((k + .5) / n < .3 ? 'shipped' : (k + .5) / n < .48 ? 'packed' : (k + .5) / n < .62 ? 'confirmed' : 'new')
      const total = subtotal - discount + shipping, paid = status !== 'cancelled' && (method !== 'cod' || status === 'delivered'), outlet = theirs ? partner! : local ? outlets[['721139', '721636', '721301'].indexOf(a.pincode)]! : outlets[0]!, source = pick(['Direct', 'Direct', 'Google', 'Google', 'Google', 'Instagram', 'Instagram', 'WhatsApp', 'Facebook'])
      const done = status === 'delivered' ? new Date(Math.min(at.getTime() + (local ? 72 : 4200) * 6e4, Date.now() - 9e5)) : null
      orders.push({ store_id: storeId, number, token: token(18), customer_id: c.key, name: c.name, phone: c.phone, email: c.email, address: json(a), pincode: a.pincode, lat: local ? 22.39 + rnd() * .04 : null, lng: local ? 87.73 + rnd() * .04 : null, status, payment_method: method, payment_status: status === 'returned' ? 'refunded' : paid ? 'paid' : 'unpaid', mode: local ? 'local' : 'courier', zone_name: local ? 'Same day, try at the door' : 'Standard delivery', eta: local ? 'In about 60 min' : '3 to 6 days', try_at_door: local && method === 'cod', subtotal, discount, shipping, tax: 0, fee_bps: 0, total, refunded: status === 'returned' ? total : 0, coupon: discount ? 'BARAAT10' : null, source, created_at: at, updated_at: at, paid_at: paid ? at : null, delivered_at: done, cancelled_at: status === 'cancelled' ? at : null })
      const f = { new: 'new', confirmed: 'accepted', packed: 'packed', shipped: 'picked', delivered: 'delivered', cancelled: 'cancelled', returned: 'returned' }[status as string]!, rider = local && ['picked', 'delivered'].includes(f) ? pick(riders) : null
      ffs.push({ n: number, store_id: storeId, outlet_id: outlet, status: f, rider_id: rider, rider_fee: rider ? 4000 : 0, cash: rider && done && method === 'cod' ? total : null, partner: theirs, commission_bps: theirs ? d.partner!.commission : 0, otp: local ? String(between(1000, 9999)) : null, courier: !local && ['picked', 'delivered', 'returned'].includes(f) ? pick(['Delhivery', 'Blue Dart', 'DTDC']) : null, awb: !local && ['picked', 'delivered', 'returned'].includes(f) ? String(between(1e9, 9e9)) : null, accepted_at: f !== 'new' ? new Date(at.getTime() + 4e5) : null, packed_at: ['packed', 'picked', 'delivered'].includes(f) ? new Date(at.getTime() + 11e5) : null, picked_at: ['picked', 'delivered'].includes(f) ? new Date(at.getTime() + 18e5) : null, delivered_at: done, created_at: at })
      let left = discount
      lines.forEach((l, i) => { const g = l.v.price * l.q, off = i === lines.length - 1 ? left : Math.floor((discount * g) / subtotal); left -= off; items.push({ n: number, store_id: storeId, outlet_id: outlet, product_id: l.v.product_id, variant_id: l.v.id, title: l.v.title, variant: l.v.vt === 'Default' ? '' : l.v.vt, sku: l.v.sku, image: l.v.image, hsn: l.v.hsn, price: l.v.price, mrp: l.v.mrp, cost: l.v.cost, qty: l.q, discount: off, tax_bps: rateOf(l.v.tax_bps ?? d.tax, (g - off) / l.q, true), tax: taxInside(g - off, rateOf(l.v.tax_bps ?? d.tax, (g - off) / l.q, true)), total: g - off, returned: status === 'returned' ? l.q : 0 }); const o = orders.at(-1), x = items.at(-1); o.tax += x.tax; o.fee_bps = Math.max(o.fee_bps, x.tax_bps) })
      evs.push({ n: number, store_id: storeId, kind: 'placed', message: `Order placed. ${method === 'cod' ? 'Pay on delivery' : method === 'upi' ? 'UPI to our shop' : 'UPI, cards, netbanking'}, ${money(total)}.`, actor: c.name, created_at: at })
      if (f !== 'new' && f !== 'cancelled') evs.push({ n: number, store_id: storeId, kind: 'parcel', message: 'Accepted and being packed.', actor: 'Demo Owner', created_at: new Date(at.getTime() + 4e5) })
      if (done) evs.push({ n: number, store_id: storeId, kind: 'parcel', message: 'Delivered.', actor: 'system', created_at: done })
      if (paid) pays.push({ n: number, store_id: storeId, gateway: method, amount: total, status: 'paid', gateway_payment_id: method === 'razorpay' ? `pay_${token(9)}` : null, created_at: at })
      number++
    }
  }
  const at0 = new Map<number, number>()
  for (let i = 0; i < cust.length; i += 300) { const part = cust.slice(i, i + 300), rows = await db`insert into customers ${db(part.map((c) => ({ store_id: storeId, name: c.name, phone: c.phone, email: c.email, addresses: json(c.addresses), created_at: c.since })) as any)} returning id, phone`, by = new Map(rows.map((r) => [r.phone as string, r.id as number])); for (const c of part) at0.set(c.key, by.get(c.phone)!) }
  for (const o of orders) o.customer_id = at0.get(o.customer_id)
  const ids = new Map<number, number>()
  for (let i = 0; i < orders.length; i += 400) for (const r of await db`insert into orders ${db(orders.slice(i, i + 400))} returning id, number`) ids.set(r.number, r.id)
  const link = (rows: any[]) => rows.map(({ n, ...r }) => ({ ...r, order_id: ids.get(n) })), chunk = async (t: string, rows: any[]) => { for (let i = 0; i < rows.length; i += 400) await db`insert into ${db(t)} ${db(rows.slice(i, i + 400))}` }
  await chunk('fulfilments', link(ffs)); await chunk('order_items', link(items)); await chunk('order_events', link(evs)); await chunk('payments', link(pays))
  await db`update order_items i set fulfilment_id = f.id from fulfilments f where i.store_id = ${storeId} and f.store_id = i.store_id and f.order_id = i.order_id`
  await db`update stores set next_order_no = ${number} where id = ${storeId}`
  await db`update discounts d set used = (select count(*) from orders o where o.store_id = d.store_id and o.coupon = d.code and o.status <> 'cancelled')::int where store_id = ${storeId}`
  // Riders settle up every Sunday, partners every fortnight, so only the last days are still open.
  for (const [kind, who, step] of [['rider', riders, 7], ['partner', partner ? [partner] : [], 14]] as const) for (const id of who) for (let ago = 91; ago > 3; ago -= step) {
    const col = db(kind === 'rider' ? 'rider_payout_id' : 'partner_payout_id'), by = db(kind === 'rider' ? 'rider_id' : 'outlet_id'), upto = new Date(Date.now() - Math.max(3, ago - step) * 864e5)
    const [x] = await db`select count(distinct f.id)::int as n, coalesce(sum(f.cash), 0)::int as cash, count(distinct f.id)::int * 4000 as fees, coalesce(sum((select sum(round(i.total * .85)) from order_items i where i.store_id = f.store_id and i.fulfilment_id = f.id)), 0)::int as share from fulfilments f where f.store_id = ${storeId} and f.${by} = ${id} and f.status = 'delivered' and f.${col} is null and f.delivered_at < ${upto}`
    if (!x!.n) continue
    const earned = kind === 'rider' ? x!.fees : x!.share, cash = kind === 'rider' ? x!.cash : 0, [p] = await db`insert into payouts (store_id, kind, subject_id, parcels, earned, cash, amount, note, actor, created_at) values (${storeId}, ${kind}, ${id}, ${x!.n}, ${earned}, ${cash}, ${earned - cash}, ${kind === 'rider' ? 'Weekly settlement' : 'UPI'}, 'Demo Owner', ${upto}) returning id`
    await db`update fulfilments set ${col} = ${p!.id} where store_id = ${storeId} and ${by} = ${id} and status = 'delivered' and ${col} is null and delivered_at < ${upto}`
  }
  await db`update customers c set orders_n = x.n, spent = x.t, last_order_at = x.l from (select customer_id, count(*)::int n, sum(total - refunded)::bigint t, max(created_at) l from orders where store_id = ${storeId} and status not in ('cancelled', 'pending') group by 1) x where c.store_id = ${storeId} and c.id = x.customer_id`
  const stats = new Map<string, any>(), add = (day: number, kind: string, key: string, n: number, value = 0) => {
    const d0 = new Date(Date.now() + 198e5 - day * 864e5).toISOString().slice(0, 10), k = `${d0}|${kind}|${key}`, old = stats.get(k)
    if (old) { old.n += n; old.value += value } else if (n > 0) stats.set(k, { store_id: storeId, day: d0, kind, key, shard: 0, n, value })
  }
  const pids = [...new Set(vs.map((v) => v.product_id as number))], handles = (await db`select handle from products where store_id = ${storeId} and status = 'active' order by id`).map((r) => r.handle as string)
  for (let day = 90; day >= 0; day--) {
    const sold = orders.filter((o) => Math.floor((Date.now() - o.created_at.getTime()) / 864e5) === day).length, v = Math.round((d.perDay * 34 + sold * 9) * (.8 + rnd() * .45) * (day === 0 ? .5 : 1))
    add(day, 'visitor', '', v); add(day, 'view', '', Math.round(v * 3.4)); add(day, 'product', String(pick(pids)), Math.round(v * .35)); add(day, 'product', String(pids[0]), Math.round(v * .28)); add(day, 'cart', '', Math.round(v * .13 + sold)); add(day, 'checkout', '', Math.round(v * .05 + sold)); add(day, 'order', 'Direct', sold)
    for (const [k, p] of [['Google', .36], ['Instagram', .24], ['Direct', .19], ['WhatsApp', .11], ['Facebook', .07], ['AI assistants', .03]] as const) add(day, 'source', k, Math.round(v * p))
    for (const [k, p] of [['/', .62], ['/c/all', .3], [`/p/${handles[0]}`, .28], [`/p/${handles[3] ?? handles[0]}`, .17], ['/cart', .11], ['/search', .08]] as const) add(day, 'path', k, Math.round(v * p))
    add(day, 'device', 'phone', Math.round(v * .86)); add(day, 'device', 'computer', Math.round(v * .14))
    for (const [k, n] of [['Google', 22], ['Bing', 6], ['ChatGPT', 4], ['Meta', 5], ['Claude', 2]] as const) add(day, 'bot', k, Math.round(n * (.5 + rnd())))
    if (d.local) for (const [k, f] of [['saree', 5], ['sherwani', 3], ['red lehenga', 0], ['kurta set', 4], ['palazzo', 0]] as const) if (rnd() < .5) { const n = between(1, 5); add(day, 'search', k, n, n * f) }
  }
  await chunk('stats', [...stats.values()])
  await db`insert into carts ${db(Array.from({ length: 7 }, (_, i) => { const v = pick(vs), c = pick(PEOPLE); return { store_id: storeId, token: token(18), lines: json([{ v: v.id, q: 1 }]), value: v.price, name: c, phone: `9198765${String(43210 + i * 7)}`, whatsapp_ok: true, stage: 'checkout', updated_at: new Date(Date.now() - (i + 1) * 5 * 36e5) } }) as any)}`
}

/** The demo brands, once. Says whether they were there already. */
/** Are the demo stores here, all of them? The announcements are the last thing the demo gets. */
export const demoHere = async () => (await db`select 1 from stores s where slug = ${DEMOS[0]!.slug} and (exists (select 1 from announcements) or exists (select 1 from chores where name = 'demo'))`).length > 0
/** Only the made-up people of the demo, or no one at all. */
export const nobodyReal = async () => !(await db`select 1 from users where email !~* ${'@(.+[.])?(example|example[.](com|net|org)|test)$'} limit 1`).length
/** Makes them. A build that was cut off halfway leaves half a demo. While nobody real is here, everything starts again from nothing; later, only the demo's own stores go. */
export async function makeDemo() {
  if (await nobodyReal()) await db`truncate stores, users, partners, plan_coupons, announcements, platform_days restart identity cascade`
  for (const s of await db`select s.slug, s.name from stores s join members m on m.store_id = s.id and m.role = 'owner' join users u on u.id = m.user_id where u.email = 'demo@storely.test'`) { await db`update stores set status = 'closed' where slug = ${s.slug}`; await deleteStore(s.slug, s.name) }
  await db`delete from users u where email in ('demo@storely.test', 'packing@storely.test') and not exists (select 1 from members m where m.user_id = u.id)`
  await seedDemo(); const [boss] = await db`select id, name from users where is_ops order by id limit 1`; await seedPlatform((boss as any) ?? null)
  await db`insert into chores (name) values ('demo') on conflict do nothing`
}

if (import.meta.main) {
  await seedBase()
  const again = process.argv.includes('--demo') && (await demoHere())
  if (process.argv.includes('--demo') && !again) await makeDemo()
  await db.end(); console.log(again ? 'The demo stores are already here. To start again from scratch: npm run db:reset' : 'Seed complete.')
}
