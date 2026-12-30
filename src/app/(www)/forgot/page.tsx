import Link from 'next/link'
import { Door } from '#web/www.tsx'
import { ForgotForm } from '#web/www-forms.tsx'
export const metadata = { title: 'New password', robots: { index: false } }
export default function Forgot() { return <Door title="Set a new password" sub="We send a code to your email." foot={<Link className="link" href="/login">Back to sign in</Link>}><ForgotForm /></Door> }
