import type { NextConfig } from 'next'

const dev = process.env.NODE_ENV !== 'production'
const site = process.env.NETLIFY ? (process.env.URL ?? '').replace(/^http:/, 'https:') : process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : ''
const app = process.env.APP_URL || site || 'http://localhost:3000'
const csp = [
  "default-src 'self'", "base-uri 'self'", "object-src 'none'",
  `frame-ancestors 'self' ${app}`, // the theme editor shows the store in a frame
  // wasm: the barcode reader for phones whose browser has none
  `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' ${dev ? "'unsafe-eval'" : ''} https://checkout.razorpay.com https://sdk.cashfree.com https://www.googletagmanager.com https://connect.facebook.net`,
  "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob: https:", "font-src 'self' data:", "media-src 'self' https:",
  `connect-src 'self' ${dev ? 'ws:' : ''} https://*.razorpay.com https://*.cashfree.com https://*.google-analytics.com https://*.analytics.google.com https://www.googletagmanager.com https://www.facebook.com`,
  "frame-src 'self' http: https:", 'form-action \'self\' https://secure.payu.in https://test.payu.in https://checkout.stripe.com',
].map((x) => x.replace(/\s+/g, ' ')).join('; ')

export default {
  cacheComponents: true,
  partialPrefetching: false,
  poweredByHeader: false,
  compress: process.env.PROXY_COMPRESSES !== '1', // Caddy or a CDN in front does it faster
  env: { HOSTED_ON: process.env.NETLIFY ? 'netlify' : process.env.VERCEL ? 'vercel' : '', SITE_URL: site, SITE_NAME: site && (process.env.SITE_NAME ?? '') }, // src/core/env.ts reads them
  distDir: process.env.NEXT_DIST_DIR || '.next', // the end-to-end test builds into its own folder
  output: process.env.BUILD_STANDALONE ? 'standalone' : undefined, // set in the Dockerfile
  serverExternalPackages: ['sharp', 'nodemailer', 'postgres'],
  // Photos are already resized at upload, so the built-in optimiser is not needed.
  images: { unoptimized: true },
  experimental: {
    // Off, because it does not count loading.tsx: every tap in the admin shows the next page's outline within about 30 ms, also on slow 4G.
    instantInsights: { validationLevel: 'manual-warning' },
    inlineCss: true, // styles arrive with the HTML: first paint needs one request
    serverActions: { bodySizeLimit: '16mb' },
  },
  headers: async () => [...['/fonts/:path*', '/scan/:path*'].map((source) => ({ source, headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }] })), {
    source: '/:path*',
    headers: [
      { key: 'Content-Security-Policy', value: csp }, { key: 'X-Content-Type-Options', value: 'nosniff' }, { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=(self), browsing-topics=()' }, { key: 'Cross-Origin-Opener-Policy', value: 'same-origin-allow-popups' },
      ...(app.startsWith('https://') ? [{ key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' }] : []),
    ],
  }],
} satisfies NextConfig
