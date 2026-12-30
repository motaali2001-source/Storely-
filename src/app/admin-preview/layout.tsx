import { Suspense } from 'react'
import '../site/[site]/store.css'
export const metadata = { robots: { index: false }, title: 'Preview' }
export default function PreviewRoot({ children }: { children: React.ReactNode }) { return <html lang="en-IN" suppressHydrationWarning><body className="has-tabs"><Suspense>{children}</Suspense></body></html> }
