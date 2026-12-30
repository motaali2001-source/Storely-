import type { Metadata, Viewport } from 'next'
import { Suspense } from 'react'
import { preload } from 'react-dom'
import { env } from '#core/env.ts'
import { Toaster } from '#ui/client.tsx'
import { KeepRef } from '#web/www-forms.tsx'
import '#ui/ui.css'
import './www.css'

export const metadata: Metadata = {
  metadataBase: new URL(env.appUrl), title: { default: `${env.platformName}: open an online store for your brand`, template: `%s | ${env.platformName}` },
  description: 'Open a fast online store for your brand. Take UPI, cards and pay on delivery, deliver the same day with your own riders, ready for Google from day one.',
  icons: { icon: '/icon.svg' }, openGraph: { type: 'website', siteName: env.platformName, locale: 'en_IN' }, twitter: { card: 'summary_large_image' },
}
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#2b0e30' }
export default function WwwLayout({ children }: { children: React.ReactNode }) {
  preload('/fonts/anek.woff2', { as: 'font', type: 'font/woff2', crossOrigin: 'anonymous' })
  return <html lang="en-IN"><body className="www">{children}<Suspense><KeepRef /></Suspense><Toaster /></body></html>
}
