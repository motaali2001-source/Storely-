import { WIDTHS } from '#core/sizes.ts'
import type { Img } from '#core/types.ts'

/** A responsive photo: right size for the screen, space reserved, average colour shown until it arrives. */
export function Photo({ img, sizes, eager, alt, className, id }: { img: Img; sizes: string; eager?: boolean; alt?: string; className?: string; id?: string }) {
  return <img id={id} src={`${img.src}/480.webp`} srcSet={WIDTHS.map((w) => `${img.src}/${w}.webp ${Math.min(w, img.w)}w`).filter((x, i, a) => a.findIndex((y) => y.split(' ')[1] === x.split(' ')[1]) === i).join(', ')} sizes={sizes}
    width={img.w} height={img.h} alt={alt ?? img.alt ?? ''} loading={eager ? 'eager' : 'lazy'} fetchPriority={eager ? 'high' : undefined} decoding={eager ? 'sync' : 'async'} className={className} style={img.tone ? { backgroundColor: img.tone } : undefined} />
}
/** When only the address is known (banners, collection covers). */
export const bare = (src: string, w = 1280, h = 1280): Img => ({ src, w, h })
