import { Suspense } from 'react'
import '#ui/ui.css'
import './print.css'
export const metadata = { robots: { index: false } }
export default function Print({ children }: { children: React.ReactNode }) { return <html lang="en-IN" data-mode="light"><body style={{ background: '#fff' }}><Suspense>{children}</Suspense></body></html> }
