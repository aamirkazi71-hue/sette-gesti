import { create } from 'zustand'
import { BASE_PRICE, STEPS, SIZES, MILKS, EXTRA_SHOT } from '../data/steps'

export const useStore = create((set, get) => ({
  loaded: false,
  stop: 0, // nearest scroll stop 0..7
  atRest: true, // scroll is parked on a stop
  ordered: false,
  size: '12',
  milk: 'whole',
  sweetness: 'Light',
  extraShot: false,
  crumble: true,
  hoverGlass: false,
  activeCallout: null,

  set: (patch) => set(patch),
  rewinding: false,
  reset: () =>
    set({ ordered: false, rewinding: false, size: '12', milk: 'whole', sweetness: 'Light', extraShot: false, crumble: true, activeCallout: null }),
}))

// Running price: everything poured so far plus options.
export function priceFor(state, pouredCount) {
  let p = BASE_PRICE
  for (let i = 0; i < pouredCount; i++) {
    const s = STEPS[i]
    if (s.key === 'crumble' && !state.crumble) continue
    p += s.price
  }
  if (pouredCount > 1) p += MILKS.find((m) => m.key === state.milk)?.delta || 0
  p += SIZES.find((s) => s.key === state.size)?.delta || 0
  if (state.extraShot) p += EXTRA_SHOT
  return p
}
