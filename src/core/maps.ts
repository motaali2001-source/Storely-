import type { Address } from './types.ts'
/** Opens the phone's own maps app with the route. */
export const directions = (o: { lat?: number | null; lng?: number | null; address?: Address; name?: string }) =>
  o.lat != null && o.lng != null ? `https://www.google.com/maps/dir/?api=1&destination=${o.lat},${o.lng}` : o.address?.line1 ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent([o.name, o.address.line1, o.address.city, o.address.pincode].filter(Boolean).join(', '))}` : null
