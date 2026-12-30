import { env } from '#core/env.ts'
export const metadata = { title: 'No store here', robots: { index: false } }
export default function NoStore() { return <main className="door"><div className="card"><h1>There is no store at this address</h1><p className="mute">Check the spelling, or the shop may have moved. If this is your domain, finish connecting it under Web address in your admin.</p><a className="b pri" href={env.appUrl}>Go to {env.platformName}</a></div></main> }
