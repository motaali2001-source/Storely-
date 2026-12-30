// The platform's own Terms, Privacy, Refunds and Contact pages.
// They go live when COMPANY_NAME and COMPANY_ADDRESS are set, so nobody ever sees them half filled in.
// This is starter text that matches how the software works. Read it, change what is different for you, and have a lawyer check it.
import { notFound } from 'next/navigation'
import type { ReactNode } from 'react'
import { env } from '#core/env.ts'
import { phoneShow } from '#core/format.ts'
import { Prose } from '#store/prose.tsx'
import { Sign } from './www.tsx'

const c = env.company, N = env.platformName, MAIL = env.supportEmail
/** Change this date whenever you change the text. */
const CHANGED = '29 December 2026'
export const legalOn = !!(c.name && c.address)
export type LegalKey = 'terms' | 'privacy' | 'refunds' | 'contact'

const promise = 'We confirm every complaint within 48 hours and settle it within a month.'
const PAGES: Record<LegalKey, { title: string; about: string; body: string }> = {
  terms: { title: 'Terms of service', about: `The agreement between ${N} and the people who open a store on it.`, body: `These terms are between you, the person or business that opens a store, and ${c.name} (“we”), who runs ${N}. By opening a store you agree to them.

## Your store
- You are at least 18 years old and allowed to act for the business.
- You give correct details, and keep passwords and your team’s access safe. What happens under your account is your responsibility.
- Your products, prices, photos and text stay yours. You let us store and show them so that your store works.

## What you may not sell or do
- Anything Indian law does not allow, or that needs a licence you do not have.
- Fake goods, or names and photos that belong to others.
- Fraud, spam, or anything that harms other stores or this service.

## You and your customers
- You are the seller. An order is an agreement between you and your customer, and we are not part of it.
- You are responsible for your products, prices, taxes, invoices, deliveries and returns, and for what the law asks of online sellers.
- Your customers pay you directly, through your own payment account. We never hold that money and take no share of it.

## Plans and payments
- You can try everything for free, for the number of days shown when you sign up. After that you need a plan to keep making changes to your store.
- You pay for a month or a year in advance. Plans do not renew by themselves: we never charge you unless you press pay.
- If a price changes, the new price counts from your next payment.
- When we give money back is explained under [Refunds and cancellation](/refunds).

## If something goes wrong
- We work hard to keep the service running, but no service is free of faults. Export your products, orders and customers from time to time, so that you have a copy of your own.
- As far as the law allows, the most we can owe you for a fault is what you paid us in the three months before it.
- We may suspend a store that breaks these terms or the law. When we can, we tell you first and give you time to put it right.

## Leaving
You can stop at any time. Export what you need, write to us, and we close the store.

## Changes and law
If we change these terms in a way that matters to you, we email you before the change counts. Indian law applies, and disputes go to the courts ${c.state ? `in ${c.state}` : 'of India'}.` },

  privacy: { title: 'Privacy policy', about: `What ${N} knows about you, why, and what you can ask for.`, body: `${c.name} runs ${N}. This page says what we know about you, why we need it, and what you can ask of us.

## If you open a store
- Your name, email address and mobile number, and your password in a form nobody can read back.
- Your business details, such as its name, address and GSTIN.
- When, and from which internet address and browser, you signed in. This keeps your account safe.
- What you write to our support, with any photos you add.

We use these to run your store, to write to you about it, and to make invoices.

## If you shop at a store on ${N}
The store you buy from decides what it asks for and why, and its own privacy page explains that. For that store we keep your name, mobile number, address, email if you gave it, and your orders, with your reviews, returns and store credit. If a rider takes a photo of your parcel at the door, it stays with the order. We use them for nothing else, and we never sell them.

## Cookies and counting visits
- One cookie keeps you signed in.
- Your bag, your PIN code and the address you typed last stay on your own phone or computer.
- If somebody’s link brought you to us, their code stays in your browser, so that they get the credit when you open a store.
- We count visits without cookies and without recording who you are.
- A store can add Google Analytics or the Meta pixel. If it does, its privacy page should say so.

## Who else sees it
- Payment companies, when you pay.
- Couriers and riders, when something is delivered to you.
- WhatsApp and our email service, when a message is sent to you.
- The maker of your browser, when you switch on notifications. It carries them, but cannot read them.
- The company behind the assistant (Anthropic), when a store’s team uses it. It gets the question and what is needed to answer it, which can include orders and names of customers.
- The companies whose servers we rent.

Each gets only what it needs for its part. We also hand over data when the law or a court orders it.

## How long we keep it
We keep your data while your store is open. When you leave and ask us to, we delete it, except invoices and other records the law makes us keep.

## What you can ask for
Ask us to show, correct or delete what we hold about you. Write to ${MAIL}.${c.officer ? ` Complaints go to ${c.officer}.` : ''} ${promise}` },

  refunds: { title: 'Refunds and cancellation', about: `When ${N} gives money back for a plan, and how long it takes.`, body: `## The free trial
The free trial costs nothing and needs no card. If you do not pick a plan, there is nothing to cancel and nothing to pay.

## Paid plans
- If you change your mind, write to ${MAIL} within 7 days of paying and we give back the full amount.
- After 7 days the plan runs until its end date, and we do not give back part of it.
- Plans do not renew by themselves, so there is no later payment to cancel.

## How you get it back
We send the money the way it came. It usually arrives within 5 to 7 working days.

## Delivery of the service
Nothing is posted to you. Your store opens as soon as you sign up, and a paid plan starts the moment your payment arrives.

## Orders from a store
Did you buy something from a store on ${N}? That store handles its own returns and refunds. You will find its phone number and address on its contact page.` },

  contact: { title: 'About and contact', about: `Who runs ${N}, and how to reach us.`, body: `${N} gives brands and shops in India their own online store, with products, orders, payments and delivery in one place. It is run by ${c.name}.

Did you buy something from a store on ${N}? Write to that store first. Its phone number and address are on its contact page.` },
}
export const LEGAL_LINKS: [href: string, label: string][] = legalOn ? [['/contact', 'About and contact'], ['/terms', 'Terms'], ['/privacy', 'Privacy'], ['/refunds', 'Refunds']] : []
export const legalMeta = (k: LegalKey) => (legalOn ? { title: PAGES[k].title, description: PAGES[k].about, alternates: { canonical: `/${k}` } } : { title: 'Not found', robots: { index: false } })

export function Legal({ k }: { k: LegalKey }) {
  if (!legalOn) notFound()
  const p = PAGES[k], facts: [string, ReactNode][] = [['Business', c.name], ['Address', c.address], ['Email', <a key="m" href={`mailto:${MAIL}`}>{MAIL}</a>], ['Phone', c.phone && <a key="p" href={`tel:${c.phone.replace(/[^\d+]/g, '')}`}>{phoneShow(c.phone)}</a>], ['GSTIN', c.gstin], ['Complaints', `${c.officer ? `${c.officer}. ` : ''}${promise}`]]
  return <div className="legal"><header className="wtop"><Sign /></header><main><h1>{p.title}</h1><Prose text={p.body} />
    {k === 'contact' ? <dl>{facts.filter(([, v]) => v).map(([l, v]) => <div key={l}><dt>{l}</dt><dd>{v}</dd></div>)}</dl> : <p className="mute">Last changed on {CHANGED}.</p>}</main><Foot /></div>
}
export const Foot = () => <footer className="wfoot"><div><Sign /><p>Made in India, for shops that know their customers by name.</p></div><nav aria-label="Footer"><a href="/signup">Open a store</a><a href="/login">Sign in</a><a href="/docs/api">API guide</a>{LEGAL_LINKS.map(([h, l]) => <a key={h} href={h}>{l}</a>)}<a href={`mailto:${MAIL}`}>{MAIL}</a></nav></footer>
