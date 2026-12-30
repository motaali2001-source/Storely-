import type { Section, Theme } from './types.ts'

export const FONTS = {
  anek: { label: 'Anek', hint: 'Clear and modern. Also in Bangla and Hindi.' },
  rozha: { label: 'Rozha One + Mukta', hint: 'Bold, festive headlines. Weddings, ethnic wear, jewellery.' },
  tiro: { label: 'Tiro + Mukta', hint: 'Bookish and calm. Handloom, home, wellness.' },
  baloo: { label: 'Baloo 2', hint: 'Round and friendly. Kids, food, gifts.' },
} as const

const P = (bg: string, ink: string, accent: string, soft: string) => ({ bg, ink, accent, onAccent: onColor(accent), soft })
/** White or near-black text, whichever reads better on this colour (WCAG contrast). */
export function onColor(hex: string) {
  const l = luminance(hex)
  return 1.05 / (l + 0.05) >= (l + 0.05) / 0.058 ? '#ffffff' : '#1c1420'
}
export function luminance(hex: string) {
  const n = /^#[0-9a-f]{6}$/i.test(hex) ? parseInt(hex.slice(1), 16) : 0
  const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
export const contrast = (a: string, b: string) => { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }

type Preset = { label: string; hint: string } & Pick<Theme, 'colors' | 'font' | 'radius' | 'header' | 'ratio'>
export const PRESETS: Record<string, Preset> = {
  rani: { label: 'Rani', hint: 'Festive and ethnic wear', colors: P('#ffffff', '#2d0f20', '#b0134f', '#fbeef3'), font: 'rozha', radius: 2, header: 'center', ratio: '4/5' },
  peacock: { label: 'Peacock', hint: 'Beauty, wellness, home', colors: P('#ffffff', '#0d2c30', '#00655f', '#e8f3f1'), font: 'tiro', radius: 14, header: 'center', ratio: '4/5' },
  neel: { label: 'Neel', hint: 'Everyday fashion and basics', colors: P('#ffffff', '#141b3a', '#27378c', '#edeffa'), font: 'anek', radius: 0, header: 'left', ratio: '3/4' },
  haldi: { label: 'Haldi', hint: 'Food, kids, gifts', colors: P('#ffffff', '#33240a', '#f3ad0b', '#fff5da'), font: 'baloo', radius: 20, header: 'left', ratio: '1/1' },
  kajal: { label: 'Kajal', hint: 'Watches, gadgets, jewellery', colors: P('#19141c', '#f5f0f7', '#ecbd55', '#27202c'), font: 'anek', radius: 6, header: 'left', ratio: '1/1' },
}

export type Field =
  | { key: string; label: string; type: 'text' | 'textarea' | 'link' | 'image' | 'number' | 'datetime' | 'collection'; hint?: string; min?: number; max?: number }
  | { key: string; label: string; type: 'select'; options: [string, string][]; hint?: string }
  | { key: string; label: string; type: 'list'; item: { key: string; label: string; type: 'text' | 'textarea' | 'select' | 'image'; options?: [string, string][] }[]; max: number; hint?: string }
export const ICONS: [string, string][] = [['truck', 'Delivery'], ['clock', 'Same day'], ['hanger', 'Try first'], ['return', 'Returns'], ['shield', 'Original'], ['cash', 'Pay on delivery'], ['gift', 'Gift'], ['leaf', 'Natural'], ['chat', 'Chat']]

/** Drives both the theme editor's forms and what the storefront accepts. */
export const SECTIONS: Record<string, { label: string; hint: string; fields: Field[]; make: () => Omit<Section, 'id' | 'type'> }> = {
  hero: {
    label: 'Main banner', hint: 'The first thing shoppers see', fields: [
      { key: 'image', label: 'Photo', type: 'image' }, { key: 'title', label: 'Headline', type: 'text' }, { key: 'text', label: 'Text', type: 'textarea' },
      { key: 'button', label: 'Button text', type: 'text' }, { key: 'href', label: 'Button link', type: 'link' },
      { key: 'layout', label: 'Layout', type: 'select', options: [['split', 'Photo beside text'], ['cover', 'Photo behind text']] }],
    make: () => ({ image: '', title: 'New arrivals are here', text: 'Fresh from our shop to your door.', button: 'Shop now', href: '/c/all', layout: 'split' }),
  },
  promise: {
    label: 'Promises', hint: 'Delivery, returns and payment in one row', fields: [
      { key: 'items', label: 'Promises', type: 'list', max: 4, item: [{ key: 'icon', label: 'Icon', type: 'select', options: ICONS }, { key: 'title', label: 'Title', type: 'text' }, { key: 'text', label: 'Text', type: 'text' }] }],
    make: () => ({ items: [{ icon: 'truck', title: 'Fast delivery', text: 'Across India' }, { icon: 'return', title: 'Easy returns', text: 'Within 7 days' }, { icon: 'cash', title: 'Pay on delivery', text: 'Cash or UPI' }] }),
  },
  collections: {
    label: 'Collections', hint: 'Tiles that lead into your catalogue', fields: [
      { key: 'title', label: 'Title', type: 'text' }, { key: 'limit', label: 'How many', type: 'number', min: 2, max: 12 }],
    make: () => ({ title: 'Shop by collection', limit: 6 }),
  },
  products: {
    label: 'Product row', hint: 'New, best sellers, offers or one collection', fields: [
      { key: 'title', label: 'Title', type: 'text' },
      { key: 'source', label: 'Show', type: 'select', options: [['new', 'Newest'], ['best', 'Best sellers'], ['offers', 'Biggest discounts'], ['collection', 'One collection']] },
      { key: 'collection', label: 'Collection', type: 'collection', hint: 'Used when "One collection" is picked' }, { key: 'limit', label: 'How many', type: 'number', min: 2, max: 16 }],
    make: () => ({ title: 'New in', source: 'new', collection: '', limit: 8 }),
  },
  offer: {
    label: 'Offer with countdown', hint: 'A deadline shoppers can see', fields: [
      { key: 'title', label: 'Headline', type: 'text' }, { key: 'text', label: 'Text', type: 'textarea' }, { key: 'code', label: 'Discount code', type: 'text' }, { key: 'ends', label: 'Ends at', type: 'datetime' },
      { key: 'button', label: 'Button text', type: 'text' }, { key: 'href', label: 'Button link', type: 'link' }],
    make: () => ({ title: 'Opening week: 10% off', text: 'On your first order.', code: 'WELCOME10', ends: '', button: 'Shop now', href: '/c/all' }),
  },
  banner: {
    label: 'Photo and text', hint: 'Tell one story', fields: [
      { key: 'image', label: 'Photo', type: 'image' }, { key: 'title', label: 'Title', type: 'text' }, { key: 'text', label: 'Text', type: 'textarea' }, { key: 'button', label: 'Button text', type: 'text' }, { key: 'href', label: 'Button link', type: 'link' },
      { key: 'side', label: 'Photo side', type: 'select', options: [['left', 'Left'], ['right', 'Right']] }],
    make: () => ({ image: '', title: 'Made by hand', text: 'Write about how your products are made.', button: '', href: '', side: 'left' }),
  },
  outlets: { label: 'Our shops', hint: 'Addresses, hours and directions', fields: [{ key: 'title', label: 'Title', type: 'text' }], make: () => ({ title: 'Visit us' }) },
  faq: {
    label: 'Questions', hint: 'Answers shoppers and Google can read', fields: [
      { key: 'title', label: 'Title', type: 'text' },
      { key: 'items', label: 'Questions', type: 'list', max: 10, item: [{ key: 'q', label: 'Question', type: 'text' }, { key: 'a', label: 'Answer', type: 'textarea' }] }],
    make: () => ({ title: 'Questions', items: [{ q: 'How long does delivery take?', a: 'Most orders arrive in 3 to 5 days.' }, { q: 'Can I return something?', a: 'Yes, within 7 days if it is unused and has its tags.' }] }),
  },
  posts: { label: 'From the blog', hint: 'Your newest posts', fields: [{ key: 'title', label: 'Title', type: 'text' }, { key: 'limit', label: 'How many', type: 'number', min: 2, max: 6 }], make: () => ({ title: 'From our blog', limit: 3 }) },
  news: { label: 'News sign-up', hint: 'Collect emails of people who want to hear from you', fields: [{ key: 'title', label: 'Title', type: 'text' }, { key: 'text', label: 'Text', type: 'textarea' }], make: () => ({ title: 'Be the first to know', text: 'New arrivals and offers by email, a few times a month.' }) },
  video: { label: 'Video', hint: 'One YouTube video', fields: [{ key: 'title', label: 'Title', type: 'text' }, { key: 'url', label: 'YouTube link', type: 'text', hint: 'Loads only when someone presses play' }], make: () => ({ title: 'See it in motion', url: '' }) },
  gallery: { label: 'Photo grid', hint: 'Up to 8 photos that can lead somewhere', fields: [{ key: 'title', label: 'Title', type: 'text' }, { key: 'items', label: 'Photos', type: 'list', max: 8, item: [{ key: 'image', label: 'Photo', type: 'image' }, { key: 'text', label: 'What it shows', type: 'text' }, { key: 'href', label: 'Link', type: 'text' }] }], make: () => ({ title: '', items: [] }) },
  reviews: { label: 'Reviews', hint: 'The best recent words from buyers', fields: [{ key: 'title', label: 'Title', type: 'text' }, { key: 'limit', label: 'How many', type: 'number', min: 2, max: 9 }], make: () => ({ title: 'What people say', limit: 6 }) },
  text: { label: 'Text', hint: 'A heading and a paragraph', fields: [{ key: 'title', label: 'Title', type: 'text' }, { key: 'text', label: 'Text', type: 'textarea' }], make: () => ({ title: 'About us', text: 'Tell shoppers who you are.' }) },
}

let n = 0
export const section = (type: string, over: Record<string, unknown> = {}): Section => ({ id: `${type}-${(++n).toString(36)}${Date.now().toString(36).slice(-4)}`, type, ...SECTIONS[type]!.make(), ...over })

export const BUSINESS: Record<string, { label: string; preset: string }> = {
  fashion: { label: 'Clothing and fashion', preset: 'neel' }, ethnic: { label: 'Ethnic and wedding wear', preset: 'rani' },
  beauty: { label: 'Beauty and wellness', preset: 'peacock' }, home: { label: 'Home and handicraft', preset: 'peacock' },
  food: { label: 'Food and grocery', preset: 'haldi' }, electronics: { label: 'Electronics and watches', preset: 'kajal' }, other: { label: 'Something else', preset: 'neel' },
}

export function makeTheme(presetId: string, over: Partial<Theme> = {}): Theme {
  const id = PRESETS[presetId] ? presetId : 'neel'
  const { label: _l, hint: _h, ...p } = PRESETS[id]!
  return {
    preset: id, ...p,
    menu: [{ label: 'Shop all', href: '/c/all' }],
    footer: { about: '', links: [{ label: 'Track your order', href: '/track' }, { label: 'Contact us', href: '/pages/contact' }, { label: 'Shipping', href: '/pages/shipping' }, { label: 'Returns and refunds', href: '/pages/returns' }, { label: 'Privacy', href: '/pages/privacy' }, { label: 'Terms', href: '/pages/terms' }] },
    sections: [section('hero'), section('promise'), section('collections'), section('products'), section('products', { title: 'Best sellers', source: 'best' }), section('faq')],
    ...over,
  }
}
/** Fills gaps so a theme saved by an older version still renders. */
export function cleanTheme(t: Partial<Theme> | null | undefined): Theme {
  const base = makeTheme(t?.preset ?? 'neel', { sections: [] })
  const m = { ...base, ...t, colors: { ...base.colors, ...t?.colors }, footer: { ...base.footer, ...t?.footer } } as Theme
  m.colors.onAccent = onColor(m.colors.accent)
  m.sections = (Array.isArray(m.sections) ? m.sections : []).filter((s) => s && SECTIONS[s.type])
  return m
}
/** Only links a browser can follow safely. "javascript:" and friends come out empty. */
export function safeHref(v: unknown) {
  const s = (typeof v === 'string' ? v : '').trim().slice(0, 300)
  if (/^(\/(?!\/)|https?:\/\/|tel:|mailto:|#)/i.test(s)) return s
  return s && !/^\/\/|[:\s\\]/.test(s) ? `/${s.replace(/^\/+/, '')}` : ''
}
/** Reads a theme sent by the editor: known sections, known fields, sane sizes, nothing else. */
export function readTheme(raw: unknown): Theme {
  const t = cleanTheme(raw && typeof raw === 'object' ? (raw as Partial<Theme>) : {}), str = (v: unknown, n = 300) => (typeof v === 'string' ? v.slice(0, n) : ''), arr = <T,>(v: unknown, n: number) => (Array.isArray(v) ? v.slice(0, n) : []) as T[]
  const preset = PRESETS[t.preset] ? t.preset : 'neel', base = PRESETS[preset]!.colors, hex = (v: unknown, d: string) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : d), img = (v: unknown) => (typeof v === 'string' && /^(\/media\/|https:\/\/)[\w\-./:%]+$/.test(v) ? v.slice(0, 300) : '')
  const accent = hex(t.colors.accent, base.accent), links = (v: unknown, n: number) => arr<{ label?: unknown; href?: unknown }>(v, n).map((l) => ({ label: str(l?.label, 60).trim(), href: safeHref(l?.href) || '/' })).filter((l) => l.label), url = (v: unknown) => { const u = safeHref(v); return /^https?:/.test(u) ? u : undefined }
  const value = (f: Field, v: unknown): unknown => {
    if (f.type === 'number') return Math.min(f.max ?? 99, Math.max(f.min ?? 0, Math.round(Number(v)) || (f.min ?? 0)))
    if (f.type === 'image') return img(v); if (f.type === 'link') return safeHref(v); if (f.type === 'select') return f.options.some(([k]) => k === v) ? v : f.options[0]![0]
    if (f.type === 'list') return arr<Record<string, unknown>>(v, f.max).map((x) => Object.fromEntries(f.item.map((i) => [i.key, i.type === 'select' ? (i.options!.some(([k]) => k === x?.[i.key]) ? x[i.key] : i.options![0]![0]) : i.type === 'image' ? img(x?.[i.key]) : i.key === 'href' ? safeHref(x?.[i.key]) : str(x?.[i.key], i.type === 'textarea' ? 1500 : 160)])))
    return str(v, f.type === 'textarea' ? 4000 : 200)
  }
  return {
    preset, colors: { bg: hex(t.colors.bg, base.bg), ink: hex(t.colors.ink, base.ink), accent, onAccent: onColor(accent), soft: hex(t.colors.soft, base.soft) },
    font: t.font in FONTS ? t.font : 'anek', radius: Math.min(28, Math.max(0, Math.round(Number(t.radius)) || 0)), header: t.header === 'center' ? 'center' : 'left', ratio: (['1/1', '4/5', '3/4'] as const).find((r) => r === t.ratio) ?? '4/5',
    announcement: str(t.announcement?.text).trim() ? { text: str(t.announcement!.text, 160).trim(), link: safeHref(t.announcement!.link) } : undefined, menu: links(t.menu, 12),
    footer: { about: str(t.footer.about, 600), links: links(t.footer.links, 14), instagram: url(t.footer.instagram), facebook: url(t.footer.facebook), youtube: url(t.footer.youtube) },
    sections: arr<Section>(t.sections, 25).map((x, i) => ({ id: str(x.id, 40).replace(/[^\w-]/g, '') || `s${i}`, type: x.type, ...(x.hidden ? { hidden: true } : {}), ...Object.fromEntries(SECTIONS[x.type]!.fields.map((f) => [f.key, value(f, x[f.key])])) })),
  }
}
/** Theme as CSS custom properties, set once on <html>. */
export function themeVars(t: Theme): Record<string, string> {
  return { '--bg': t.colors.bg, '--ink': t.colors.ink, '--accent': t.colors.accent, '--on-accent': t.colors.onAccent, '--soft': t.colors.soft, '--r': `${t.radius}px`, '--ratio': t.ratio.replace('/', ' / '), colorScheme: luminance(t.colors.bg) < 0.2 ? 'dark' : 'light' }
}
