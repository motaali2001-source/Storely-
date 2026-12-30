import type { Metadata, Viewport } from 'next'
import { Suspense } from 'react'
import { preload } from 'react-dom'
import { env } from '#core/env.ts'
import { modeScript, Toaster } from '#ui/client.tsx'
import { Skeleton } from '#ui/kit.tsx'
import '#ui/ui.css'

export const metadata: Metadata = { title: { default: env.platformName, template: `%s | ${env.platformName}` }, robots: { index: false }, icons: { icon: '/icon.svg' }, manifest: '/api/manifest', appleWebApp: { capable: true, title: env.platformName } }
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#2b0e30' }
export default function AdminRoot({ children }: { children: React.ReactNode }) {
  // No <head> tag in any layout: when a page arrives in pieces, React can lose its place after one and draw the whole page again.
  preload('/fonts/anek.woff2', { as: 'font', type: 'font/woff2', crossOrigin: 'anonymous' })
  return <html lang="en-IN" suppressHydrationWarning><body><script dangerouslySetInnerHTML={{ __html: modeScript }} /><Suspense fallback={<Skeleton />}>{children}</Suspense><Toaster /></body></html>
}
