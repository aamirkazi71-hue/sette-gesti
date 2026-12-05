import { useRef } from 'react'
import { motion as m } from 'framer-motion'
import { STEPS } from '../data/steps'
import { useStore } from '../store/useStore'
import { anchors } from '../three/CameraRig'
import { useRaf, EASE } from './kit'

/*
  Ingredient callouts down the left of the glass ("Pistachio crumble ·
  Matcha powder · Tiramisu cream · Espresso · Matcha · Ice · Milk"). Each one
  sits at the height of its layer in the 3D drink and a hairline leader
  runs from its dot to that layer. Click one to read its note.
*/
const ORDER = ['crumble', 'powder', 'tiramisu', 'espresso', 'matcha', 'ice', 'milk']

export default function Callouts({ count, composed }) {
  const s = useStore()
  const items = ORDER.map((k) => STEPS.find((x) => x.key === k)).filter((st) => {
    const i = STEPS.indexOf(st)
    if (i >= count) return false
    if (st.key === 'crumble' && !s.crumble) return false
    return true
  })
  const latest = STEPS[count - 1]?.key
  const active = s.activeCallout || (composed ? null : latest)

  const els = useRef({})
  const dots = useRef({})
  const lines = useRef({})

  useRaf(() => {
    if (!anchors.ready) return
    const xRight = anchors.left.x - (composed ? 70 : 84)
    // target heights from the 3D layers, then push apart so nothing overlaps
    const list = items
      .map((st) => ({ st, el: els.current[st.key], y: anchors.layers[st.key]?.y ?? anchors.center.y }))
      .filter((o) => o.el)
      .sort((a, b) => a.y - b.y)
    let prevBottom = -Infinity
    for (const o of list) {
      const h = o.el.offsetHeight || 30
      let y = o.y - 12
      if (y < prevBottom + 6) y = prevBottom + 6
      prevBottom = y + h
      o.el.style.transform = `translate3d(${xRight}px, ${y}px, 0) translateX(-100%)`
      const L = lines.current[o.st.key]
      const a = anchors.layers[o.st.key]
      if (L && a) {
        const dy = y + 12
        L.setAttribute('d', `M ${xRight + 8} ${dy} L ${xRight + 26} ${dy} L ${a.x} ${a.y}`)
      }
    }
  })

  return (
    <m.div
      className="pointer-events-none fixed inset-0 z-20"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.3 } }}
    >
      <svg className="absolute inset-0 h-full w-full overflow-visible">
        {items.map((st, i) => (
          <m.path
            key={st.key}
            ref={(el) => (lines.current[st.key] = el)}
            className="hairline"
            style={{ stroke: active === st.key ? 'rgba(31,26,22,0.7)' : 'rgba(31,26,22,0.32)' }}
            initial={{ pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: 0.9, ease: EASE, delay: 0.25 + i * 0.07 }}
          />
        ))}
      </svg>
      {items.map((st, i) => {
        const open = active === st.key
        return (
          <div key={st.key} ref={(el) => (els.current[st.key] = el)} className="absolute left-0 top-0 will-change-transform">
            <m.button
              initial={{ opacity: 0, x: -14 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.8, ease: EASE, delay: 0.1 + i * 0.06 }}
              onClick={() => useStore.setState({ activeCallout: open && s.activeCallout ? null : st.key })}
              className="pointer-events-auto group flex max-w-[240px] flex-col items-end text-right"
              aria-expanded={open}
            >
              <span className="flex items-center gap-2">
                <span className={`font-serif leading-none tracking-[-0.01em] transition-all duration-500 ${open ? 'text-[24px]' : 'text-[19px]'} group-hover:text-ink`}>
                  {st.label}
                </span>
                <span
                  ref={(el) => (dots.current[st.key] = el)}
                  className={`h-[7px] w-[7px] rounded-full border border-ink/60 transition-colors duration-500 ${open ? 'bg-ink' : 'bg-paper'}`}
                />
              </span>
              <span className="mono-label mt-1 pr-4 text-[7.5px] text-mute">{st.spec}</span>
              <m.span
                initial={false}
                animate={{ height: open ? 'auto' : 0, opacity: open ? 1 : 0 }}
                transition={{ duration: 0.6, ease: EASE }}
                className="block overflow-hidden pr-4"
              >
                <span className="block pt-1.5 text-[11px] leading-[1.45] text-ink-soft">{st.desc}</span>
              </m.span>
            </m.button>
          </div>
        )
      })}
    </m.div>
  )
}
