import { ctx, gone } from '#store/server.tsx'
export const generateStaticParams = () => [{ rest: ['__'] }]
export const metadata = { robots: { index: false } }
export default async function Unknown({ params }: { params: Promise<{ rest: string[] }> }) { return gone(await ctx(), `/${(await params).rest.join('/')}`) }
