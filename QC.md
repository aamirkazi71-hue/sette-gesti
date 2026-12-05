# QC checklist: fluid simulation and material realism

Each line was inspected in the in-app browser (Chromium, desktop 800×874 and mobile 375×812 emulation) with `window.__seek(P)` (dev builds only), unless marked otherwise.

✅ = seen working. ⚠️ = works, with a stated limit. ❌ = not done or not verified.

## Fluid interaction (baked Mantaflow)

| Check | Result | Notes |
|---|---|---|
| Milk pours into an empty glass with a FLIP free surface | ✅ | Impact cavity, crown and run-up displace the liquid cap and the wall's top band (`surface.webp`) |
| Matcha enters the milk: plunge, cavity, tendrils, branching | ✅ | Gas-solver dye. The jet plunges, rebounds, mushrooms under the surface and hangs Rayleigh–Taylor fingers |
| Matcha diffuses and settles into a marbled band | ✅ | Settling frames play out as the scroll eases onto the stop |
| Espresso impacts, spreads, swirls and layers above the matcha | ✅ | Hot (buoyant) dye. It reads as a tan coffee band with a mixing gradient and crema on the cap |
| Sims are scroll-synced and fully reversible | ✅ | Scroll only chooses a baked frame (blended between tiles). Scrolling back un-pours to plain milk |
| Dye never appears inside ice or from phantom sources | ✅ | The bake refuses to run if an emitter column overlaps ice (`[check] … 0 samples`) |
| Extra shot | ⚠️ | The baked espresso layer is rescaled in height, not re-simulated |

## Powder

| Check | Result | Notes |
|---|---|---|
| Thousands of instanced grains (5 200; 2 600 on small screens) | ✅ | |
| Gravity, size-dependent drag, draught, flutter, tumble | ✅ | Fine dust drifts; the 3% clumps drop fast |
| Collision with the real foam surface, bounce, slide, settle | ✅ | Uses the same lump field as the cream mesh |
| Accumulation (deposit heightfield) | ✅ | Speckled at first, building into a dusting |
| Start-up cost | ⚠️ | Integrated once at load: about 0.5 s on this machine (dev build) |

## Ice

| Check | Result | Notes |
|---|---|---|
| Tray-mould shape: draft taper, rounded bottom, domed and ridged top, melt waviness | ✅ | One shape module for render, physics and bakes |
| Refraction through the glass (transmission, IOR 1.31) | ✅ | Tested: transmissive ice renders inside the transmissive glass in three r187 |
| Interior: clear shell, feathery milky core, bubble seam, radial beaded bubble threads, crack flashes | ✅ | Raymarched along the refracted ray in object space (parallax as cubes turn) |
| Freezer rime on edges, burning off during the drop; wet gloss in liquid; milk film when they stick out | ✅ | Rime sparkle thinned after the first look |
| Drop: hand-released cubes tumble, collide with each other and the glass, and pile up | ✅ | Rigid-body sim, friction and restitution; settles to rest |
| Buoyancy: cubes lift off and float as milk rises; tops poke out (about 89–92% submerged) | ✅ | Matches Archimedes for 917 vs 1030 kg/m³ |
| Streams push floating ice aside; matcha and espresso enter in the gaps | ✅ | The plunge path is shared by the web stream, the FLIP inflow and the dye emitter |
| Ice ghosts on the liquid wall follow the tumbled orientation | ✅ | |
| Melting over time | ❌ | Not modelled: cubes keep their volume across the gestures |
| Cream weight on the ice | ❌ | Not modelled: the track ends when the espresso settles |

## Pistachio crumble

| Check | Result | Notes |
|---|---|---|
| Real fragment shapes (fractured kernels, not faceted gems) | ✅ | Smooth-shaded ellipsoid kernels cut by 2–5 fracture planes, plus fine crumbs |
| Kernel colour: green outside, paler yellow-green inside; papery purple-brown skin patches | ✅ | |
| Falls, bounces off other pieces, rolls, settles into a low scatter | ✅ | Heightfield stacking; it no longer piles up into the header |
| Macro close-up while it lands | ✅ | Skipped when the crumble option is off |
| Piece-to-piece contact | ⚠️ | Approximated with a heightfield, so pieces can't interlock or rest on their sides against each other |

## Materials

| Check | Result | Notes |
|---|---|---|
| Milk: soft scattering, not flat white | ✅ | Emissive scattering approximation brightens towards the surface. This is not true subsurface transport |
| Matcha: jade cores, pale celadon wisps | ✅ | Colour constants converted from sRGB to linear (they had washed out before) |
| Espresso and crema | ✅ | Caramel where mixed, dark where neat; noise-mottled crema with tiger flecks |
| Glass: IOR 1.52, transmission, Fresnel, rolled lip, thick foot, waviness | ✅ | |
| Condensation: fog, drops, trails, below the liquid line only | ✅ | Forms after the ice goes in |
| Foam: microfoam pores, bubble clusters, uneven boundary, sag into the coffee | ✅ | |
| Micro-bubbles trapped on the wall | ✅ | Rising while pouring |
| Inner-wall droplets above the milk line | ❌ | Not implemented |

## Camera

| Check | Result | Notes |
|---|---|---|
| Macro close-ups on matcha, espresso and powder | ✅ | |
| Thin-lens depth of field, focus on the subject | ✅ | Off in reduced motion and on low quality |

## Baked assets

| Sim | Resolution | Frames | Served size | Level check |
|---|---|---|---|---|
| Ice (rigid bodies) | 98 contact vertices + 64 buoyancy samples per cube, Δt 0.25 ms | 132 drop (60 fps) + 460 pour (24 fps) | 170 KB (bundled JSON) | Final submersion ≈ 90%, as Archimedes predicts for 917 vs 1030 kg/m³ |
| Dye (Mantaflow gas) | 67×67×80 | 300 sim → 150 tiles | 5.0 MB lossless WebP | Emitter/ice overlaps: 0 at every pour frame |
| Free surface (Mantaflow FLIP) | 56, 64×64 heightfield | 460 | 0.6 MB | Level within 5% of the web at each phase end; ~4% outlier cells refilled |

## Platform

| Check | Result | Notes |
|---|---|---|
| Mobile layout and rendering | ✅ | Emulated 375×812 only, not on a real device. Checked at the ice drop, the espresso macro and the composed receipt |
| Reverse scroll | ✅ | From the composed drink back to the ice gesture: every layer, the dye, the ice and the toppings un-pour |
| `npm run build` | ✅ | |
| Shader compile errors | ✅ | None after the fixes |
| Frame rate | ❌ | Not measured: the preview pane is throttled, so numbers would be meaningless. `PerformanceMonitor` adapts DPR and quality at run time |
