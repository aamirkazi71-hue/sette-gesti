import { useRef } from 'react'
import { motion as m } from 'framer-motion'
import { STEPS, STEP_COUNT } from '../data/steps'
import { useStore, priceFor } from '../store/useStore'
import { motion, goToStop, nextStop } from '../lib/scroll'
import { useRaf, Price, Icon, EASE } from './kit'

/*
  Header, as in the reference: brand at left; a seven-segment progress rail
  (it doubles as the scrollbar and as step navigation); step counter, the
  running price and a "next gesture" button at right.
*/
export default function Header() {
  const fills = useRef([])
  const state = useStore()
  const { stop, ordered, loaded } = state
  const price = priceFor(state, Math.min(stop, STEP_COUNT))

  useRaf(() => {
    const P = motion.P
    for (let i = 0; i < STEP_COUNT; i++) {
      const el = fills.current[i]
      if (el) el.style.transform = `scaleX(${Math.max(0, Math.min(1, P - i))})`
    }
  })

  return (
    <m.header
      initial={{ opacity: 0, y: -14 }}
      animate={loaded ? { opacity: 1, y: 0 } : {}}
      transition={{ duration: 1.1, ease: EASE, delay: 0.9 }}
      className="pointer-events-none fixed inset-x-0 top-0 z-30 flex items-center justify-between px-5 pt-4 md:px-9 md:pt-6"
    >
      {/* Brand */}
      <a
        href="#"
        onClick={(e) => {
          e.preventDefault()
          if (!ordered) goToStop(0)
        }}
        className="pointer-events-auto flex items-center gap-2.5"
        aria-label="Sette Gesti, back to start"
      >
        <span className="relative grid h-[18px] w-[18px] place-items-center rounded-full border border-ink/70">
          <span className="h-[7px] w-[7px] rounded-full border border-ink/70" />
        </span>
        <span className="font-serif text-[19px] leading-none tracking-[-0.01em]">Sette Gesti</span>
        <span className="mono-label hidden pl-2 text-mute xl:inline">Caffè atelier · N°07</span>
      </a>

      {/* Seven-gesture rail */}
      <nav className="pointer-events-auto absolute left-1/2 top-4 hidden -translate-x-1/2 md:top-6 md:block" aria-label="Gestures">
        <ol className="flex gap-1.5">
          {STEPS.map((s, i) => (
            <li key={s.key}>
              <button
                onClick={() => !ordered && goToStop(i + 1)}
                className="group flex w-[58px] flex-col items-start gap-1.5 lg:w-[68px]"
                aria-label={`Go to ${s.label}`}
              >
                <span className="relative block h-[2px] w-full overflow-hidden bg-ink/15">
                  <span ref={(el) => (fills.current[i] = el)} className="absolute inset-0 origin-left scale-x-0 bg-ink" />
                </span>
                <span
                  className={`mono-label text-[8px] transition-colors duration-500 ${
                    i < stop ? 'text-ink' : i === stop ? 'text-ink-soft' : 'text-mute/70'
                  } group-hover:text-ink`}
                >
                  {s.key === 'crumble' ? 'Crumble' : s.key === 'tiramisu' ? 'Tiramisu' : s.key === 'powder' ? 'Dust' : s.label}
                </span>
              </button>
            </li>
          ))}
        </ol>
      </nav>

      {/* Counter · price · next */}
      <div className="pointer-events-auto flex items-center gap-4 md:gap-5">
        <span className="mono-label hidden text-ink-soft sm:inline">
          {String(Math.min(stop + 1, STEP_COUNT)).padStart(2, '0')}/07
        </span>
        <Price value={price} big="text-[22px] md:text-[26px]" small="text-[10px] md:text-[12px]" />
        <button
          onClick={() => (stop >= STEP_COUNT ? goToStop(0) : nextStop())}
          disabled={ordered}
          className="grid h-8 w-8 place-items-center rounded-full border border-ink/25 text-ink transition-all duration-500 hover:border-ink hover:bg-ink hover:text-paper disabled:opacity-30"
          aria-label={stop >= STEP_COUNT ? 'Start over' : 'Next gesture'}
        >
          <Icon name={stop >= STEP_COUNT ? 'arrow' : 'play'} className="h-4 w-4" />
        </button>
        <span className="hidden h-8 w-8 place-items-center rounded-full border border-ink/25 md:grid" aria-hidden="true">
          <Icon name="bag" className="h-4 w-4" />
        </span>
      </div>
    </m.header>
  )
}
