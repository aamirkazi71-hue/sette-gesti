import { useRef } from 'react'
import { AnimatePresence, motion as m } from 'framer-motion'
import { STEPS, MILKS, SWEETNESS, EXTRA_SHOT } from '../data/steps'
import { useStore } from '../store/useStore'
import { nextStop, goToStop } from '../lib/scroll'
import { anchors } from '../three/CameraRig'
import { useRaf, Icon, Chip, RevealText, EASE } from './kit'

/*
  The arc rail that hugs the right side of the glass: the gesture just
  done, the one you are about to make (big, with its call to action and
  options), and the one after. Positions track the 3D glass every frame.
*/
const ANG = { prev: -0.62, cur: 0.04, next: 0.6 }

export default function StepRail({ stop }) {

  const arcRef = useRef()
  const tickRef = useRef()
  const nodes = useRef({})
  const previewRef = useRef()

  useRaf(() => {
    if (!anchors.ready) return
    const { center, top, bottom } = anchors
    const R = Math.max(150, (bottom.y - top.y) * 0.6)
    const cx = center.x + 4
    const cy = center.y
    if (arcRef.current) {
      const a0 = -1.05
      const a1 = 1.05
      const x0 = cx + R * Math.cos(a0)
      const y0 = cy + R * Math.sin(a0)
      const x1 = cx + R * Math.cos(a1)
      const y1 = cy + R * Math.sin(a1)
      arcRef.current.setAttribute('d', `M ${x0} ${y0} A ${R} ${R} 0 0 1 ${x1} ${y1}`)
    }
    if (tickRef.current) {
      const x = anchors.right.x + 14
      let d = `M ${x} ${top.y + 10} L ${x} ${bottom.y - 6}`
      const n = 10
      for (let i = 0; i <= n; i++) {
        const y = top.y + 10 + ((bottom.y - 16 - top.y) * i) / n
        d += ` M ${x} ${y} L ${x + (i % 5 === 0 ? 7 : 4)} ${y}`
      }
      tickRef.current.setAttribute('d', d)
    }
    for (const k in ANG) {
      const el = nodes.current[k]
      if (!el) continue
      const x = cx + R * Math.cos(ANG[k])
      const y = cy + R * Math.sin(ANG[k])
      el.style.transform = `translate3d(${x}px, ${y}px, 0)`
    }
    if (previewRef.current) previewRef.current.style.transform = `translate3d(${anchors.left.x - 10}px, ${top.y - 26}px, 0)`
  })

  const cur = STEPS[stop]
  const prev = STEPS[stop - 1]
  const next = STEPS[stop + 1]
  if (!cur) return null

  return (
    <m.div
      className="pointer-events-none fixed inset-0 z-20"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.35 } }}
    >
      <svg className="absolute inset-0 h-full w-full overflow-visible">
        <m.path
          ref={arcRef}
          className="hairline"
          style={{ stroke: 'rgba(31,26,22,0.28)' }}
          initial={{ pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 1.2, ease: EASE }}
        />
        <m.path
          ref={tickRef}
          className="hairline"
          style={{ stroke: 'rgba(31,26,22,0.3)' }}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.8, delay: 0.3 }}
        />
      </svg>

      {stop > 0 && (
        <div ref={previewRef} className="absolute left-0 top-0">
          <div className="-translate-x-full">
            <m.span
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.7, ease: EASE, delay: 0.25 }}
              className="mono-label inline-block whitespace-nowrap rounded-full bg-paper/85 px-2.5 py-1 text-[8px] text-ink-soft shadow-sm"
            >
              Preview · after {prev.label.toLowerCase()}
            </m.span>
          </div>
        </div>
      )}

      {/* previous gesture */}
      {prev && (
        <div ref={(el) => (nodes.current.prev = el)} className="absolute left-0 top-0">
          <m.button
            onClick={() => goToStop(stop - 1)}
            initial={{ opacity: 0, x: -8 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.7, ease: EASE, delay: 0.15 }}
            className="pointer-events-auto group -mt-3 -ml-3 flex items-center gap-2.5"
            aria-label={`Back to ${prev.label}`}
          >
            <span className="grid h-6 w-6 place-items-center rounded-full bg-[#d7e3e6] text-ink-soft ring-1 ring-ink/10 transition group-hover:bg-paper">
              <Icon name={prev.icon} className="h-3 w-3" />
            </span>
            <span className="font-serif text-[14px] text-ink-soft">{prev.label}</span>
            <Icon name="check" className="h-3 w-3 text-pist-deep" />
          </m.button>
        </div>
      )}

      {/* current gesture */}
      <div ref={(el) => (nodes.current.cur = el)} className="absolute left-0 top-0">
        <div className="-mt-[22px] -ml-[22px] flex items-start gap-3.5">
          <m.button
            onClick={nextStop}
            initial={{ scale: 0.4, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ duration: 0.8, ease: EASE, delay: 0.1 }}
            className="pointer-events-auto relative grid h-11 w-11 place-items-center rounded-full bg-ink text-paper shadow-[0_10px_24px_-10px_rgba(31,26,22,0.7)]"
            aria-label={cur.verb}
          >
            <span className="absolute inset-0 animate-ping rounded-full bg-ink/20 [animation-duration:2.4s]" />
            <Icon name={cur.icon} className="relative h-4 w-4" />
          </m.button>
          <div className="pt-0.5">
            <RevealText key={cur.key} text={cur.label} className="block font-serif text-[30px] leading-[0.95] tracking-[-0.01em]" delay={0.15} />
            <m.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.45, duration: 0.6 }}
              className="mono-label mt-1.5 text-[8px] text-mute"
            >
              {cur.spec}
            </m.div>

            <m.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.5, duration: 0.7, ease: EASE }}
              className="mt-3.5 flex flex-col items-start gap-2.5"
            >
              <StepOptions step={cur} />
              <button
                onClick={nextStop}
                className="pointer-events-auto group flex h-9 items-center gap-2.5 rounded-full bg-ink pl-4 pr-1.5 text-[12px] font-medium text-paper shadow-[0_12px_24px_-12px_rgba(31,26,22,0.8)] transition-transform duration-500 hover:-translate-y-0.5"
              >
                {cur.verb}
                <span className="rounded-full bg-pist px-2 py-1 font-mono text-[9.5px] text-ink">+${cur.price.toFixed(2)}</span>
              </button>
              {cur.optional && (
                <button
                  onClick={() => {
                    useStore.setState({ crumble: false })
                    goToStop(7)
                  }}
                  className="pointer-events-auto mono-label pl-1 text-[8.5px] text-ink-soft underline-offset-4 hover:underline"
                >
                  Finish without crumble →
                </button>
              )}
            </m.div>
          </div>
        </div>
      </div>

      {/* next gesture */}
      {next && (
        <div ref={(el) => (nodes.current.next = el)} className="absolute left-0 top-0">
          <m.div
            initial={{ opacity: 0, x: -8 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.7, ease: EASE, delay: 0.3 }}
            className="-mt-3 -ml-3 flex items-center gap-2.5 opacity-70"
          >
            <span className="grid h-6 w-6 place-items-center rounded-full border border-ink/25 bg-paper/50 text-ink-soft">
              <Icon name={next.icon} className="h-3 w-3" />
            </span>
            <span className="font-serif text-[14px] text-ink-soft">{next.label}</span>
            {next.optional && <span className="mono-label rounded-full border border-ink/20 px-1.5 py-0.5 text-[7px] text-mute">optional</span>}
          </m.div>
        </div>
      )}
    </m.div>
  )
}

// Options that feed straight into the 3D drink.
export function StepOptions({ step, compact }) {
  const s = useStore()
  if (step.key === 'milk')
    return (
      <div className="flex flex-wrap gap-1.5">
        {MILKS.map((mk) => (
          <Chip key={mk.key} active={s.milk === mk.key} onClick={() => useStore.setState({ milk: mk.key })} sub={mk.delta ? `+$${mk.delta.toFixed(2)}` : null}>
            {mk.label}
          </Chip>
        ))}
      </div>
    )
  if (step.key === 'matcha')
    return (
      <div className="flex flex-wrap gap-1.5">
        {SWEETNESS.map((sw) => (
          <Chip key={sw} active={s.sweetness === sw} onClick={() => useStore.setState({ sweetness: sw })}>
            {sw}
          </Chip>
        ))}
      </div>
    )
  if (step.key === 'espresso')
    return (
      <div className="flex flex-wrap gap-1.5">
        <Chip active={!s.extraShot} onClick={() => useStore.setState({ extraShot: false })}>
          Full espresso
        </Chip>
        <Chip active={s.extraShot} onClick={() => useStore.setState({ extraShot: true })} sub={`+$${EXTRA_SHOT.toFixed(2)}`}>
          Extra shot
        </Chip>
      </div>
    )
  if (compact) return null
  return null
}
