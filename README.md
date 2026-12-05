# Sette Gesti: Caffè Atelier N°07

**Live:** https://aamirkazi71-hue.github.io/sette-gesti/ (deployed to GitHub Pages by `.github/workflows/deploy.yml` on every push to `main`)

A full-viewport WebGL rebuild of the "seven gestures" iced-latte builder from the reference video. Scroll, tap the glass, or use the CTA to pour each layer:

ice → milk → matcha → espresso → tiramisu cream → matcha powder → pistachio crumble → *Your pour, composed.* → *Serving… / enjoy*

```bash
npm install
npm run dev      # http://localhost:5173
npm run build && npm run preview
```

## Stack
React 19 + Vite 8, three.js r187 via React Three Fiber 9 and Drei 10, GSAP + ScrollTrigger, Lenis, Framer Motion, Tailwind 4, and Zustand.

## How it fits together

| Layer | File | Role |
|---|---|---|
| Timeline | `src/lib/scroll.js` | Lenis smooth scroll drives a GSAP master timeline (ScrollTrigger scrub). It writes `motion.P` (0…7, one unit per gesture) and the camera keys. Snapping parks the scroll on each gesture. |
| Drink state | `src/three/drinkState.js` | A pure function of `P` and the options gives layer heights, ice poses and the pour stream. Scrolling back un-pours the drink. |
| Scene | `src/three/Stage.jsx` | Plaster wall and limestone table. A leaf-shadow gobo is projected along the key light, plus a procedural Lightformer environment, soft PCF shadows and contact shadows. |
| Glass | `src/three/Glass.jsx`, `src/lib/condensation.js` | A lathed tumbler with real wall thickness, rolled lip and heavy foot. It uses a physical transmission material (IOR 1.52) with faint hand-blown waviness. Condensation (fog, drops, trails) forms below the liquid line once the ice is in. Sits on a stone coaster. |
| Liquid | `src/three/Liquid.jsx`, `simData.js` | A single column whose shader replays two baked Mantaflow simulations (see [`sim/README.md`](sim/README.md)): the matcha and espresso dye fields on the wall and under the surface, and the FLIP free surface that displaces the cap. It adds an emissive scattering glow, micro-bubbles, crema and ice "ghosts" against the glass. |
| Toppings | `src/three/Toppings.jsx`, `MatchaPowder.jsx`, `PistachioCrumble.jsx`, `foamField.js`, `Ice.jsx`, `PourStream.jsx` | Lumpy mascarpone dome with worley microfoam and bubbles. Matcha powder is simulated as thousands of instanced grains that fall, tumble, bounce and pile up on the foam. Crushed pistachio is fractured kernels with skin patches, plus fine crumbs, scattered from three pinches; they bounce off each other and settle. Also falling ice cubes and wobbling pour streams. |
| Words | `src/three/BackdropWords.jsx` | Giant italic words drawn in the opaque pass, so the glass really refracts them. Each word writes on as an outline, floods with fill during the pour, then wipes away. |
| Camera | `src/three/CameraRig.jsx`, `DepthOfField.jsx` | Scroll keys, macro close-ups during the matcha, espresso, powder and crumble gestures, the serve close-up, the intro push-in, pointer parallax and portrait framing. A thin-lens depth-of-field pass follows the focus point. Also projects screen anchors for the HTML layer. |
| UI | `src/ui/*` | Header progress rail and price, arc step rail with options, ingredient callouts with leader lines tracked to 3D layers, receipt, serving card, hover pour-cursor, and the mobile bottom sheet. |

Options feed straight back into the 3D drink:
- milk type changes the colour
- extra shot gives a taller, darker espresso layer (the baked espresso field is rescaled, not re-simulated)
- sweetness deepens the matcha
- 16 oz scales the glass
- skipping crumble removes it

Keyboard: ←/→ or ↑/↓ steps through the gestures. Reduced motion is respected. DPR and quality adapt through `PerformanceMonitor`.
