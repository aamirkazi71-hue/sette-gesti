import { useEffect, useRef, useState } from 'react'
import { motion as m, useSpring } from 'framer-motion'
import { money } from '../data/steps'

export const EASE = [0.22, 1, 0.36, 1]
export const EASE_IO = [0.76, 0, 0.24, 1]

// rAF loop that survives re-renders; callback reads refs, never state.
export function useRaf(cb) {
  const ref = useRef(cb)
  ref.current = cb
  useEffect(() => {
    let id
    const loop = () => {
      ref.current()
      id = requestAnimationFrame(loop)
    }
    id = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(id)
  }, [])
}

export function useMedia(q) {
  const [v, setV] = useState(() => window.matchMedia(q).matches)
  useEffect(() => {
    const mq = window.matchMedia(q)
    const on = () => setV(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [q])
  return v
}

// Character-masked headline reveal.
export function RevealText({ text, className = '', delay = 0, stagger = 0.022, as: Tag = 'span' }) {
  const words = text.split(' ')
  let idx = 0
  return (
    <Tag className={className} aria-label={text}>
      {words.map((w, wi) => (
        <span key={wi} className="inline-block whitespace-nowrap" aria-hidden="true">
          {w.split('').map((ch) => {
            const i = idx++
            return (
              <span key={i} className="inline-block overflow-hidden pb-[0.08em] -mb-[0.08em] align-bottom">
                <m.span
                  className="inline-block"
                  initial={{ y: '105%' }}
                  animate={{ y: 0 }}
                  exit={{ y: '-105%' }}
                  transition={{ duration: 0.8, ease: EASE, delay: delay + i * stagger }}
                >
                  {ch}
                </m.span>
              </span>
            )
          })}
          {wi < words.length - 1 && <span className="inline-block">&nbsp;</span>}
        </span>
      ))}
    </Tag>
  )
}

// Price with a soft spring roll between values: "$3" big + ".70" small.
export function Price({ value, className = '', big = 'text-[22px]', small = 'text-[11px]' }) {
  const spring = useSpring(value, { stiffness: 90, damping: 20, mass: 0.8 })
  const wholeRef = useRef()
  const centsRef = useRef()
  useEffect(() => {
    spring.set(value)
  }, [value, spring])
  useEffect(
    () =>
      spring.on('change', (v) => {
        const p = money(Math.round(v * 100) / 100)
        if (wholeRef.current) wholeRef.current.textContent = p.whole
        if (centsRef.current) centsRef.current.textContent = p.cents
      }),
    [spring]
  )
  const p = money(value)
  return (
    <span className={`inline-flex items-start font-serif leading-none tabular-nums ${className}`}>
      <span className={`${small} mt-[0.15em] mr-[1px]`}>$</span>
      <span ref={wholeRef} className={big}>
        {p.whole}
      </span>
      <span ref={centsRef} className={`${small} mt-[0.15em] ml-[1px]`}>
        {p.cents}
      </span>
    </span>
  )
}

export function Chip({ active, onClick, children, sub }) {
  return (
    <button
      onClick={onClick}
      className={`pointer-events-auto group relative h-8 rounded-full px-3.5 text-[11px] font-medium tracking-[0.01em] transition-all duration-500 ${
        active ? 'bg-ink text-paper shadow-[0_6px_16px_-8px_rgba(31,26,22,0.6)]' : 'bg-ink/[0.06] text-ink hover:bg-ink/[0.1]'
      }`}
    >
      {children}
      {sub && <span className={`ml-1.5 font-mono text-[9px] ${active ? 'text-paper/60' : 'text-mute'}`}>{sub}</span>}
    </button>
  )
}

export function Icon({ name, className = 'h-3.5 w-3.5' }) {
  const p = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round' }
  const paths = {
    ice: (
      <>
        <path {...p} d="M4 7.5 10 4l6 3.5v6L10 17l-6-3.5z" />
        <path {...p} d="M4 7.5 10 11l6-3.5M10 11v6" />
      </>
    ),
    drop: <path {...p} d="M10 3.5s5 5.2 5 8.6a5 5 0 0 1-10 0c0-3.4 5-8.6 5-8.6z" />,
    leaf: (
      <>
        <path {...p} d="M4.5 15.5C4 9 8 4.5 15.5 4.5 15.5 11 12 15.5 4.5 15.5z" />
        <path {...p} d="M4.5 15.5 12 8" />
      </>
    ),
    bean: (
      <>
        <ellipse {...p} cx="10" cy="10" rx="4.6" ry="6.3" transform="rotate(30 10 10)" />
        <path {...p} d="M7.6 5.8c2.6 2 .1 5.6 2.8 8.4" />
      </>
    ),
    cream: (
      <>
        <path {...p} d="M4 12.5h12M5 12.5c0-3 2.2-5.5 5-5.5s5 2.5 5 5.5" />
        <path {...p} d="M8 7.4c.2-1.6 1-2.9 2-2.9" />
        <path {...p} d="M5.5 15.5h9" />
      </>
    ),
    sieve: (
      <>
        <circle {...p} cx="9" cy="8" r="4.5" />
        <path {...p} d="M12.3 11.2 16.5 15.5M7 14.5v.01M9.5 16v.01M5.5 16.5v.01" />
      </>
    ),
    crumble: (
      <>
        <path {...p} d="m5 10 2.2-2.6 2.8 1-.6 3zM11 6.4l2.6-.9 1.4 2.3-2.2 1.3zM10.5 13l2.7-.8 1.1 2.6-2.9.7z" />
      </>
    ),
    arrow: <path {...p} d="M5 10h10m-4-4 4 4-4 4" />,
    play: <path d="M8 6.5v7l5.5-3.5z" fill="currentColor" />,
    bag: (
      <>
        <path {...p} d="M5.5 7.5h9l-.8 8.5H6.3z" />
        <path {...p} d="M8 7.5V6a2 2 0 0 1 4 0v1.5" />
      </>
    ),
    check: <path {...p} d="m5.5 10.5 3 3 6-7" />,
  }
  return (
    <svg viewBox="0 0 20 20" className={className} aria-hidden="true">
      {paths[name]}
    </svg>
  )
}
