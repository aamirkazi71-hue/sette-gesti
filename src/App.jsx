import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import gsap from 'gsap'
import { initScroll, motion, prefersReducedMotion } from './lib/scroll'
import { STEP_COUNT } from './data/steps'
import { useStore } from './store/useStore'
import Loader from './ui/Loader'
import Overlay from './ui/Overlay'

// The WebGL bundle is split out and loaded behind the loader.
const Experience = lazy(() => import('./three/Experience'))

export default function App() {
  const track = useRef()
  const [fontsReady, setFontsReady] = useState(false)
  const [glReady, setGlReady] = useState(false)
  const loaded = useStore((s) => s.loaded)

  useEffect(() => {
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual'
    window.scrollTo(0, 0)
    Promise.all([
      document.fonts.load('italic 400 100px "Instrument Serif"'),
      document.fonts.load('400 100px "Instrument Serif"'),
      document.fonts.load('400 12px "IBM Plex Mono"'),
    ])
      .catch(() => {})
      .finally(() => setFontsReady(true))
  }, [])

  useEffect(() => {
    const kill = initScroll(track.current)
    const onMove = (e) => {
      motion.pointer.x = (e.clientX / window.innerWidth) * 2 - 1
      motion.pointer.y = (e.clientY / window.innerHeight) * 2 - 1
    }
    window.addEventListener('pointermove', onMove, { passive: true })
    return () => {
      kill()
      window.removeEventListener('pointermove', onMove)
    }
  }, [])

  // Intro: once fonts + first frame are ready, the loader hands over and
  // the camera eases down onto the glass while "on ice" writes on.
  useEffect(() => {
    if (!loaded) return
    gsap.to(motion, { intro: 1, duration: prefersReducedMotion() ? 0.01 : 2.6, ease: 'power3.inOut', delay: 0.15 })
  }, [loaded])

  return (
    <>
      <div className="fixed inset-0 z-0">
        <Suspense fallback={null}>
          <Experience fontsReady={fontsReady} onReady={() => setGlReady(true)} />
        </Suspense>
      </div>

      {/* Scroll track: one viewport per gesture. */}
      <div ref={track} style={{ height: `${STEP_COUNT * 120 + 100}vh` }} aria-hidden="true" />

      <Overlay />
      <Loader ready={fontsReady && glReady} />
    </>
  )
}
