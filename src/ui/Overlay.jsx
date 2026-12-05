import { useEffect, useRef } from 'react'
import { AnimatePresence, motion as m, useSpring } from 'framer-motion'
import { STEPS, STEP_COUNT } from '../data/steps'
import { useStore } from '../store/useStore'
import { motion, nextStop, goToStop } from '../lib/scroll'
import Header from './Header'
import StepRail, { StepOptions } from './StepRail'
import Callouts from './Callouts'
import { Receipt, Serving } from './Receipt'
import { useMedia, useRaf, Icon, RevealText, EASE } from './kit'

export default function Overlay() {
  const { stop, atRest, ordered: orderedRaw, rewinding, loaded, hoverGlass } = useStore()
  const ordered = orderedRaw || rewinding
  const mobile = useMedia('(max-width: 820px)')
  const composed = stop >= STEP_COUNT

  return (
    <>
      <Header />
      {loaded && !mobile && (
        <>
          <AnimatePresence>
            {atRest && !ordered && !composed && <StepRail key={`rail-${stop}`} stop={stop} />}
          </AnimatePresence>
          <AnimatePresence>
            {atRest && !ordered && stop > 0 && <Callouts key={composed ? 'callouts-all' : `callouts-${stop}`} count={Math.min(stop, STEP_COUNT)} composed={composed} />}
          </AnimatePresence>
          <div className="pointer-events-none fixed inset-y-0 right-[4.5vw] z-30 flex items-center">
            <AnimatePresence mode="wait">
              {atRest && composed && !ordered && <Receipt key="receipt" />}
              {orderedRaw && !rewinding && <Serving key="serving" />}
            </AnimatePresence>
          </div>
          <PourCursor active={hoverGlass && !ordered && !composed} label={STEPS[stop]?.verb} />
        </>
      )}
      {loaded && mobile && <MobileSheet stop={stop} atRest={atRest} ordered={ordered} serving={orderedRaw && !rewinding} composed={composed} />}
      <AnimatePresence>{loaded && stop === 0 && atRest && <ScrollHint key="hint" />}</AnimatePresence>
    </>
  )
}

// Circular "POUR MILK" button that follows the pointer over the glass.
function PourCursor({ active, label }) {
  const x = useSpring(0, { stiffness: 300, damping: 30, mass: 0.6 })
  const y = useSpring(0, { stiffness: 300, damping: 30, mass: 0.6 })
  useEffect(() => {
    const on = (e) => {
      x.set(e.clientX)
      y.set(e.clientY)
    }
    window.addEventListener('pointermove', on, { passive: true })
    return () => window.removeEventListener('pointermove', on)
  }, [x, y])
  return (
    <m.div className="pointer-events-none fixed left-0 top-0 z-40" style={{ x, y }}>
      <AnimatePresence>
        {active && label && (
          <m.div
            key={label}
            initial={{ scale: 0, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0, opacity: 0 }}
            transition={{ duration: 0.45, ease: EASE }}
            className="-ml-[38px] -mt-[38px] grid h-[76px] w-[76px] place-items-center rounded-full border border-ink/15 bg-paper/90 text-center shadow-[0_10px_30px_-12px_rgba(31,26,22,0.45)] backdrop-blur"
          >
            <span className="mono-label px-2 text-[8px] leading-[1.35] text-ink">{label}</span>
          </m.div>
        )}
      </AnimatePresence>
    </m.div>
  )
}

function ScrollHint() {
  return (
    <m.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 10 }}
      transition={{ duration: 0.9, ease: EASE, delay: 1.6 }}
      className="pointer-events-none fixed bottom-6 left-1/2 z-20 hidden -translate-x-1/2 flex-col items-center gap-2 md:flex"
    >
      <span className="mono-label text-[8px] text-ink-soft">Scroll to pour · or tap the glass</span>
      <span className="relative h-8 w-px overflow-hidden bg-ink/15">
        <span className="absolute inset-x-0 top-0 h-1/2 animate-[hint_1.8s_cubic-bezier(.76,0,.24,1)_infinite] bg-ink" />
      </span>
      <style>{`@keyframes hint{0%{transform:translateY(-100%)}100%{transform:translateY(200%)}}`}</style>
    </m.div>
  )
}

// Mobile: a bottom sheet carries the gesture, its options and the CTA.
function MobileSheet({ stop, atRest, ordered, serving, composed }) {
  const cur = STEPS[stop]
  const fills = useRef([])
  useRaf(() => {
    for (let i = 0; i < STEP_COUNT; i++) {
      const el = fills.current[i]
      if (el) el.style.transform = `scaleX(${Math.max(0, Math.min(1, motion.P - i))})`
    }
  })
  return (
    <>
      <div className="pointer-events-none fixed inset-x-5 top-[58px] z-30 flex gap-1">
        {STEPS.map((s, i) => (
          <span key={s.key} className="relative h-[2px] flex-1 overflow-hidden bg-ink/15">
            <span ref={(el) => (fills.current[i] = el)} className="absolute inset-0 origin-left scale-x-0 bg-ink" />
          </span>
        ))}
      </div>
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex justify-center">
        <AnimatePresence mode="wait">
          {serving ? (
            <m.div key="serve" className="w-full" exit={{ y: '100%' }}>
              <Serving sheet />
            </m.div>
          ) : composed && atRest && !ordered ? (
            <m.div key="receipt" className="max-h-[56vh] w-full overflow-y-auto overscroll-contain" exit={{ y: '100%' }} data-lenis-prevent>
              <Receipt sheet />
            </m.div>
          ) : (
            cur &&
            atRest && !ordered && (
              <m.div
                key={`step-${stop}`}
                initial={{ y: '100%' }}
                animate={{ y: 0 }}
                exit={{ y: '100%' }}
                transition={{ duration: 0.7, ease: EASE }}
                className="glass-card pointer-events-auto w-full rounded-t-[22px] px-5 pb-[max(18px,env(safe-area-inset-bottom))] pt-4"
              >
                <div className="flex items-start justify-between">
                  <div>
                    <div className="mono-label text-[8px] text-mute">
                      Gesture {String(stop + 1).padStart(2, '0')} / 07
                    </div>
                    <RevealText key={cur.key} text={cur.label} className="mt-1 block font-serif text-[30px] leading-none" />
                    <div className="mono-label mt-1 text-[8px] text-mute">{cur.spec}</div>
                  </div>
                  <span className="grid h-10 w-10 place-items-center rounded-full bg-ink text-paper">
                    <Icon name={cur.icon} className="h-4 w-4" />
                  </span>
                </div>
                <p className="mt-2.5 text-[12px] leading-[1.45] text-ink-soft">{cur.desc}</p>
                <div className="mt-3">
                  <StepOptions step={cur} />
                </div>
                <div className="mt-3.5 flex items-center gap-2">
                  {stop > 0 && (
                    <button onClick={() => goToStop(stop - 1)} className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-ink/20" aria-label="Previous gesture">
                      <Icon name="arrow" className="h-4 w-4 rotate-180" />
                    </button>
                  )}
                  <button onClick={nextStop} className="flex h-11 flex-1 items-center justify-between rounded-full bg-ink pl-5 pr-1.5 text-[13px] font-medium text-paper">
                    {cur.verb}
                    <span className="rounded-full bg-pist px-2.5 py-1.5 font-mono text-[10px] text-ink">+${cur.price.toFixed(2)}</span>
                  </button>
                </div>
                {cur.optional && (
                  <button
                    onClick={() => {
                      useStore.setState({ crumble: false })
                      goToStop(7)
                    }}
                    className="mono-label mt-2.5 w-full text-center text-[8.5px] text-ink-soft"
                  >
                    Finish without crumble →
                  </button>
                )}
              </m.div>
            )
          )}
        </AnimatePresence>
      </div>
    </>
  )
}
