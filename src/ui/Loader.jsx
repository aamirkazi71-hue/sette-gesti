import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion as m } from 'framer-motion'
import { useStore } from '../store/useStore'
import { STEPS } from '../data/steps'

/*
  Loading curtain: the brand sets in, the seven gestures tick by as a
  counter while assets compile, then the curtain lifts from the bottom
  edge to reveal the glass.
*/
export default function Loader({ ready }) {
  const [count, setCount] = useState(0)
  const [done, setDone] = useState(false)
  const t0 = useRef(performance.now())

  useEffect(() => {
    let raf
    const tick = () => {
      const t = (performance.now() - t0.current) / 1000
      // count paces itself, but waits at 6 until the scene is ready
      const target = Math.min(ready ? 7 : 6, Math.floor(t * 3.2))
      setCount((c) => (c < target ? target : c))
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [ready])

  useEffect(() => {
    if (count >= 7 && ready && !done) {
      const id = setTimeout(() => {
        setDone(true)
        useStore.setState({ loaded: true })
      }, 450)
      return () => clearTimeout(id)
    }
  }, [count, ready, done])

  return (
    <AnimatePresence>
      {!done && (
        <m.div
          key="loader"
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#d9d1c5]"
          initial={{ clipPath: 'inset(0% 0% 0% 0%)' }}
          exit={{ clipPath: 'inset(0% 0% 100% 0%)' }}
          transition={{ duration: 1.25, ease: [0.76, 0, 0.24, 1] }}
        >
          <div className="overflow-hidden">
            <m.div
              initial={{ y: '110%' }}
              animate={{ y: 0 }}
              transition={{ duration: 1.1, ease: [0.22, 1, 0.36, 1], delay: 0.1 }}
              className="font-serif text-[clamp(44px,7vw,92px)] leading-none tracking-[-0.01em] text-ink"
            >
              Sette <span className="italic">Gesti</span>
            </m.div>
          </div>
          <m.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.6, duration: 0.8 }}
            className="mono-label mt-4 text-ink-soft"
          >
            Caffè atelier · N°07
          </m.div>

          <div className="mt-14 flex w-[min(320px,70vw)] items-center gap-1.5">
            {STEPS.map((s, i) => (
              <div key={s.key} className="h-px flex-1 overflow-hidden bg-ink/15">
                <m.div
                  className="h-full bg-ink"
                  initial={{ scaleX: 0 }}
                  animate={{ scaleX: i < count ? 1 : 0 }}
                  style={{ originX: 0 }}
                  transition={{ duration: 0.5, ease: [0.65, 0, 0.35, 1] }}
                />
              </div>
            ))}
          </div>
          <div className="mono-label mt-3 flex w-[min(320px,70vw)] justify-between text-mute">
            <span>{count < 7 ? STEPS[Math.min(count, 6)].label : 'Ready'}</span>
            <span>
              {String(Math.min(count, 7)).padStart(2, '0')} / 07
            </span>
          </div>
        </m.div>
      )}
    </AnimatePresence>
  )
}
