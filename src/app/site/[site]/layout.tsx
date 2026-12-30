import type { Metadata, Viewport } from 'next'
import Script from 'next/script'
import { Suspense } from 'react'
import { preload } from 'react-dom'
import { abs, inSearch } from '#core/seo.ts'
import { themeVars } from '#core/themes.ts'
import { Boot } from '#store/bag.tsx'
import { Beacon } from '#store/bits.tsx'
import { ctx, Footer, Header } from '#store/server.tsx'
import './store.css'

// One store is enough for the build to check this route; real stores are built on their first visit.
export const generateStaticParams = () => [{ site: '__' }]
const FONT = { anek: 'anek-store', rozha: 'rozha', tiro: 'tiro', baloo: 'baloo' } as const

export async function generateMetadata(): Promise<Metadata> {
  const { store, base } = await ctx(), home = store.url, title = store.seo.title || store.name, description = store.seo.description || store.theme.footer.about || `Shop online at ${store.name}.`, hidden = !!base || !inSearch(store)
  return {
    metadataBase: new URL(home), title: { default: title, template: `%s | ${store.name}` }, description, applicationName: store.name, manifest: `${base}/manifest.webmanifest`,
    openGraph: { type: 'website', siteName: store.name, locale: 'en_IN', images: store.seo.image ? [abs(home, `${store.seo.image}/share.jpg`)!] : undefined }, twitter: { card: 'summary_large_image' },
    robots: hidden ? { index: false, follow: false } : { index: true, follow: true, 'max-image-preview': 'large' }, icons: store.logo ? { icon: `${store.logo}/240.webp`, apple: `${store.logo}/240.webp` } : { icon: '/icon.svg' },
    verification: { google: store.seo.google || undefined, other: store.seo.bing ? { 'msvalidate.01': store.seo.bing } : undefined }, formatDetection: { telephone: false },
  }
}
export async function generateViewport(): Promise<Viewport> { const { store } = await ctx(); return { themeColor: store.theme.colors.bg, width: 'device-width', initialScale: 1, viewportFit: 'cover' } }

export default async function StoreLayout({ children }: { children: React.ReactNode }) {
  const { store, base } = await ctx(), t = store.theme, f = t.font in FONT ? (t.font as keyof typeof FONT) : 'anek'
  preload(`/fonts/${FONT[f]}.woff2`, { as: 'font', type: 'font/woff2', crossOrigin: 'anonymous' })
  if (f === 'rozha' || f === 'tiro') preload('/fonts/mukta-400.woff2', { as: 'font', type: 'font/woff2', crossOrigin: 'anonymous' })
  const { ga4, metaPixel } = store.seo
  return <html lang="en-IN" data-font={f} style={themeVars(t) as React.CSSProperties}><body className="has-tabs">
    <a className="sr" href="#main">Skip to content</a>
    {store.status === 'suspended' ? <main id="main" className="empty"><h1>{store.name}</h1><p>This shop is taking a short break. Please come back soon.</p></main> : <><Header store={store} base={base} /><main id="main">{children}</main><Footer store={store} base={base} /></>}
    <Boot slug={store.slug} /><Suspense><Beacon /></Suspense>
    {ga4 && /^G-[A-Z0-9]+$/.test(ga4) && <><Script src={`https://www.googletagmanager.com/gtag/js?id=${ga4}`} strategy="lazyOnload" /><Script id="ga" strategy="lazyOnload">{`window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}gtag('js',new Date());gtag('config','${ga4}')`}</Script></>}
    {metaPixel && /^\d{8,20}$/.test(metaPixel) && <Script id="px" strategy="lazyOnload">{`!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init','${metaPixel}');fbq('track','PageView')`}</Script>}
  </body></html>
}
