import type { Metadata, Viewport } from 'next'
import { Suspense } from 'react'
import { Toaster } from '#ui/client.tsx'
import '#ui/ui.css'
import './crew.css'
export const metadata: Metadata = { robots: { index: false }, icons: { icon: '/icon.svg' }, formatDetection: { telephone: false } }
// Lets the build check these routes without a real store.
export const generateStaticParams = () => [{ site: '__' }]
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#2b0e30' }
export default function CrewRoot({ children }: { children: React.ReactNode }) { return <html lang="en-IN"><body><Suspense fallback={<div className="crew" aria-busy="true" />}>{children}</Suspense><Toaster /></body></html> }
