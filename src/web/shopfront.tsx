'use client'
import { useState, type CSSProperties } from 'react'
import { Icon } from '#ui/icon.tsx'

type Look = { label: string; name: string; font: string; vars: CSSProperties; radius: number; menu: string[]; line: string; items: [img: string, title: string, price: string, was?: string][] }
const v = (bg: string, ink: string, accent: string, on: string) => ({ '--bg': bg, '--ink2': ink, '--ac': accent, '--on': on }) as CSSProperties
const LOOKS: Record<string, Look> = {
  clothes: { label: 'Clothes', name: 'Rangmahal', font: 'Rozha', vars: v('#ffffff', '#2d0f20', '#b0134f', '#fff'), radius: 2, menu: ['Sarees', 'Wedding', 'Kurtas'], line: 'Dressed for the baraat by tonight', items: [['lehenga', 'Rani lehenga set', '₹12,999', '₹15,999'], ['sherwani', 'Ivory sherwani', '₹15,499'], ['saree', 'Temple green saree', '₹8,499', '₹9,999'], ['kurta', 'Block-print kurta', '₹1,899']] },
  watches: { label: 'Watches', name: 'Samay', font: 'Anek', vars: v('#19141c', '#f5f0f7', '#ecbd55', '#1c1420'), radius: 6, menu: ['Chronographs', 'Steel', 'Leather'], line: 'Time, kept simply', items: [['watch-1', 'Prahar chronograph', '₹12,995', '₹14,995'], ['watch-2', 'Sandhya steel', '₹9,995'], ['watch-4', 'Prahar, emerald', '₹13,495'], ['watch-3', 'Kshan field watch', '₹5,495', '₹6,495']] },
  home: { label: 'Home', name: 'Mitti Ghar', font: 'Tiro', vars: v('#ffffff', '#0d2c30', '#00655f', '#fff'), radius: 14, menu: ['Pottery', 'Cushions', 'Gifts'], line: 'Made of river clay and patience', items: [['vase', 'Terracotta vase', '₹1,499', '₹1,799'], ['mug', 'Checked morning mug', '₹449'], ['cushion', 'Ikat cushion cover', '₹749'], ['planter', 'Glazed planter', '₹1,199']] },
}
/** A shop you can name. Type on the signboard and the shop behind the shutter is already yours. */
export function Shopfront() {
  const [name, setName] = useState(''), [kind, setKind] = useState('clothes'), l = LOOKS[kind]!, shown = name.trim() || l.name, n = Math.max(9, (name || 'Your shop name').length)
  return <form action="/signup" className="front"><div className="street">
    <div className="board" style={{ '--n': n } as CSSProperties}><label className="sr" htmlFor="shop-name">Your shop’s name</label><input id="shop-name" name="store" maxLength={26} autoComplete="organization" spellCheck={false} placeholder="Your shop name" value={name} onChange={(e) => setName(e.target.value)} /></div>
    <div className="bay"><div className="inside" style={{ ...l.vars, '--face': l.font, '--rad': `${l.radius}px` } as CSSProperties} aria-hidden key={kind}><div className="mini-top"><span>{l.menu.map((m) => <i key={m}>{m}</i>)}</span><b>{shown}</b><span><Icon n="search" size={19} /><Icon n="bag" size={19} /></span></div><p className="mini-line">{l.line}</p><ul>{l.items.map(([img, t, p, was]) => <li key={img}><img src={`/landing/${img}.webp`} alt="" width={440} height={550} /><span>{t}</span><b>{p}{was && <s>{was}</s>}</b></li>)}</ul></div><div className="shutter" aria-hidden /></div>
    <div className="kerb"><fieldset><legend>I sell</legend>{Object.entries(LOOKS).map(([k, x]) => <label key={k}><input type="radio" name="_kind" checked={kind === k} onChange={() => setKind(k)} /><span>{x.label}</span></label>)}</fieldset><button className="b mari big">Open {name.trim() ? 'it' : 'my store'}</button></div>
  </div></form>
}
