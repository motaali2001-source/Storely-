import 'server-only'
import { cacheLife, cacheTag } from 'next/cache'
import { loyalty } from '#core/analytics.ts'
import { tag } from './cache.ts'
/** This one walks through a whole year of orders, so each store works it out at most once an hour. */
export async function loyaltyOf(storeId: number, tz: string) { 'use cache'; cacheTag(`${tag.store(storeId)}:loyalty`); cacheLife('hours'); return loyalty(storeId, tz) }
