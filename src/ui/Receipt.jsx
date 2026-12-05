import { useMemo } from 'react'
import { motion as m } from 'framer-motion'
import gsap from 'gsap'
import { STEPS, BASE_PRICE, SIZES, MILKS, SWEETNESS, EXTRA_SHOT, ORDER_NO, STEP_COUNT } from '../data/steps'
import { useStore, priceFor } from '../store/useStore'
import { motion, goToStop, setScrollLocked, prefersReducedMotion } from '../lib/scroll'
import { Price, Chip, RevealText, Icon, EASE } from './kit'

const timeNow = () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const panelAnim = {
  initial: { opacity: 0, y: 40, rotate: 1.2, clipPath: 'inset(0% 0% 100% 0%)' },
  animate: { opacity: 1, y: 0, rotate: 0, clipPath: 'inset(0% 0% 0% 0%)' },
  exit: { opacity: 0, y: -30, clipPath: 'inset(0% 0% 100% 0%)' },
  transition: { duration: 1.0, ease: EASE },
}

export const drinkName = (s) => `Matcha Tiramisu${s.crumble ? ' Crunch' : ''} Iced ${s.milk === 'whole' ? 'Latte' : s.milk === 'oat' ? 'Oat Latte' : 'Almond Latte'}`

// "Your pour, composed." — the itemised receipt with live options.
export function Receipt({ sheet = false }) {
  const s = useStore()
  const total = priceFor(s, STEP_COUNT)
  const time = useMemo(timeNow, [])
  const milkDelta = MILKS.find((x) => x.key === s.milk)?.delta || 0
  const lines = [
    ['Glass & ritual', BASE_PRICE, false],
    ...STEPS.filter((st) => st.key !== 'crumble' || s.crumble).map((st) => [
      st.key === 'milk' && s.milk !== 'whole' ? `${MILKS.find((x) => x.key === s.milk).label} milk` : st.label,
      st.price + (st.key === 'milk' ? milkDelta : 0),
      true,
    ]),
  ]
  if (s.extraShot) lines.push(['Extra shot', EXTRA_SHOT, true])

  const order = () => {
    useStore.setState({ ordered: true, activeCallout: null })
    setScrollLocked(true)
    gsap.to(motion, { serve: 1, duration: prefersReducedMotion() ? 0.01 : 2.8, ease: 'power3.inOut' })
  }

  return (
    <m.aside
      {...panelAnim}
      className={`glass-card pointer-events-auto relative text-ink ${
        sheet ? 'w-full rounded-t-[22px] px-5 pb-6 pt-5' : 'w-[300px] rounded-[3px] px-6 pb-6 pt-5 xl:w-[318px]'
      }`}
      aria-label="Your order"
    >
      {!sheet && <div className="receipt-edge absolute -top-[4px] left-0 right-0 h-2 bg-[rgba(250,247,242,0.92)]" />}
      <div className="mono-label flex justify-between text-[8px] text-mute">
        <span>Order N° {ORDER_NO}</span>
        <span>{time}</span>
      </div>
      <h2 className="mt-3 font-serif text-[30px] leading-[0.95] tracking-[-0.015em]">
        <RevealText text="Your pour, composed." stagger={0.015} delay={0.3} />
      </h2>
      <p className="mt-1.5 text-[11px] text-ink-soft">{drinkName(s)}</p>

      <ul className="mt-4 space-y-[5px] border-t border-dashed border-ink/20 pt-3">
        {lines.map(([label, price, dot], i) => (
          <m.li
            key={label}
            initial={{ opacity: 0, x: -6 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: 0.45 + i * 0.05, duration: 0.5, ease: EASE }}
            className="flex items-baseline gap-2 font-mono text-[10px] text-ink-soft"
          >
            {dot ? <span className="h-[5px] w-[5px] shrink-0 translate-y-[-1px] rounded-full bg-ink/70" /> : <span className="w-[5px]" />}
            <span className="whitespace-nowrap">{label}</span>
            <span className="flex-1 translate-y-[-3px] border-b border-dotted border-ink/25" />
            <span className="tabular-nums">${price.toFixed(2)}</span>
          </m.li>
        ))}
      </ul>

      <div className="mt-4 space-y-3 border-t border-dashed border-ink/20 pt-3.5">
        <Row label="Size">
          {SIZES.map((x) => (
            <Chip key={x.key} active={s.size === x.key} onClick={() => useStore.setState({ size: x.key })} sub={x.delta ? `+$${x.delta.toFixed(2)}` : null}>
              {x.label}
            </Chip>
          ))}
        </Row>
        <Row label="Milk">
          {MILKS.map((x) => (
            <Chip key={x.key} active={s.milk === x.key} onClick={() => useStore.setState({ milk: x.key })} sub={x.delta ? `+$${x.delta.toFixed(2)}` : null}>
              {x.label}
            </Chip>
          ))}
        </Row>
        <div className="flex items-center justify-between gap-3">
          <button
            onClick={() => useStore.setState({ extraShot: !s.extraShot })}
            className="pointer-events-auto flex items-center gap-2 text-[11px]"
            aria-pressed={s.extraShot}
          >
            <span className={`relative h-[16px] w-[28px] rounded-full transition-colors duration-500 ${s.extraShot ? 'bg-ink' : 'bg-ink/15'}`}>
              <span className={`absolute top-[2px] h-3 w-3 rounded-full bg-paper shadow transition-all duration-500 ${s.extraShot ? 'left-[14px]' : 'left-[2px]'}`} />
            </span>
            Extra shot <span className="font-mono text-[9px] text-mute">+${EXTRA_SHOT.toFixed(2)}</span>
          </button>
          <div className="flex items-center gap-1.5">
            <span className="mono-label text-[7.5px] text-mute">Sweet</span>
            <button
              className="pointer-events-auto grid h-6 w-6 place-items-center rounded-full bg-ink/[0.06] text-[13px] hover:bg-ink/10"
              onClick={() => useStore.setState({ sweetness: SWEETNESS[Math.max(0, SWEETNESS.indexOf(s.sweetness) - 1)] })}
              aria-label="Less sweet"
            >
              −
            </button>
            <span className="w-[46px] text-center text-[11px]">{s.sweetness}</span>
            <button
              className="pointer-events-auto grid h-6 w-6 place-items-center rounded-full bg-ink/[0.06] text-[13px] hover:bg-ink/10"
              onClick={() => useStore.setState({ sweetness: SWEETNESS[Math.min(2, SWEETNESS.indexOf(s.sweetness) + 1)] })}
              aria-label="Sweeter"
            >
              +
            </button>
          </div>
        </div>
        <p className="text-[9.5px] leading-[1.45] text-mute">Size, milk, shots and sweetness change the recipe, never the ritual.</p>
      </div>

      <div className="mt-4 flex items-end justify-between border-t border-ink/15 pt-3">
        <span className="mono-label text-[8px] text-mute">Total</span>
        <Price value={total} big="text-[34px]" small="text-[13px]" />
      </div>
      <button
        onClick={order}
        className="pointer-events-auto group mt-3 flex h-11 w-full items-center justify-between rounded-full bg-ink pl-5 pr-2 text-[12.5px] font-medium text-paper shadow-[0_14px_28px_-14px_rgba(31,26,22,0.9)] transition-transform duration-500 hover:-translate-y-0.5"
      >
        Place order
        <span className="grid h-7 w-7 place-items-center rounded-full bg-paper/10 transition-transform duration-500 group-hover:translate-x-0.5">
          <Icon name="arrow" className="h-3.5 w-3.5" />
        </span>
      </button>
    </m.aside>
  )
}

function Row({ label, children }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="mono-label text-[7.5px] text-mute">{label}</span>
      <div className="flex flex-wrap justify-end gap-1">{children}</div>
    </div>
  )
}

// "Serving…" — the order confirmation that replaces the receipt.
export function Serving({ sheet = false }) {
  const s = useStore()
  const time = useMemo(timeNow, [])
  const again = () => {
    // Hide panels, ease out of the close-up, then rewind the scroll so the
    // drink un-pours itself. Options reset only once the glass is empty.
    useStore.setState({ rewinding: true })
    gsap.to(motion, {
      serve: 0,
      duration: prefersReducedMotion() ? 0.01 : 1.6,
      ease: 'power3.inOut',
      onComplete: () => {
        setScrollLocked(false)
        goToStop(0, { onDone: () => useStore.getState().reset() })
      },
    })
  }
  return (
    <m.aside
      {...panelAnim}
      transition={{ ...panelAnim.transition, delay: 0.9 }}
      className={`glass-card pointer-events-auto text-ink ${sheet ? 'w-full rounded-t-[22px] px-5 pb-6 pt-5' : 'w-[290px] rounded-[3px] px-6 pb-5 pt-5'}`}
      aria-live="polite"
    >
      <div className="mono-label flex justify-between text-[8px] text-mute">
        <span>Order N° {ORDER_NO}</span>
        <span>{time}</span>
      </div>
      <h2 className="mt-3 font-serif text-[32px] leading-none tracking-[-0.015em]">
        <RevealText text="Serving…" delay={1.1} />
      </h2>
      <p className="mt-1 text-[11px] text-ink-soft">{drinkName(s)}</p>
      <p className="mt-3 text-[12px] leading-[1.5]">
        Order <span className="font-semibold">N° {ORDER_NO}</span> has left the bar and is heading to your table.
      </p>
      <p className="mt-2.5 flex items-center gap-2 text-[11.5px]">
        <span className="relative grid h-2 w-2 place-items-center">
          <span className="absolute inset-0 animate-ping rounded-full bg-pist" />
          <span className="h-2 w-2 rounded-full bg-pist-deep" />
        </span>
        Arriving in about 6 minutes.
      </p>
      <p className="mt-3 text-[10px] text-mute">This is a demo; no payment was taken.</p>
      <button
        onClick={again}
        className="pointer-events-auto mt-4 h-10 w-full rounded-full bg-ink text-[12px] font-medium text-paper transition-transform duration-500 hover:-translate-y-0.5"
      >
        Build another
      </button>
    </m.aside>
  )
}
