import Link from 'next/link'
import { Suspense } from 'react'
import { Door } from '#web/www.tsx'
import { LogInForm } from '#web/www-forms.tsx'
export const metadata = { title: 'Sign in', alternates: { canonical: '/login' } }
export default function LogIn() { return <Door title="Sign in" foot={<>New here? <Link className="link" href="/signup">Open a store</Link></>}><Suspense fallback={<div className="sk" style={{ height: '14rem' }} />}><LogInForm /></Suspense></Door> }
