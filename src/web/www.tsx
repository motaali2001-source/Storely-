import Link from 'next/link'
import { env } from '#core/env.ts'
/** The platform's name as a shop sign. */
export const Sign = ({ href = '/' }: { href?: string }) => <Link href={href} className="sign">{env.platformName}</Link>
export const Door = ({ title, sub, children, foot }: { title: string; sub?: React.ReactNode; children: React.ReactNode; foot?: React.ReactNode }) => <main className="door"><Sign /><div className="card"><h1>{title}</h1>{sub && <p className="mute">{sub}</p>}{children}</div>{foot && <p className="foot">{foot}</p>}</main>
