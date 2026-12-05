# Baked simulations

A rigid-body ice simulation and two Mantaflow simulations are baked offline (Node, then Blender 5.3 headless). Their results are exported as small texture atlases, which `src/three/simData.js` replays by scroll. Scrolling only picks a frame, so it stays reversible and deterministic. The matcha powder and the pistachio crumble are two more simulations, run in the browser at start-up.

| Sim | Script | Solver | What it drives |
|---|---|---|---|
| Ice | `ice_bake.mjs` → `src/three/iceTrack.json` | Deterministic rigid bodies with penalty contacts and Coulomb friction (static + kinetic, per vertex-target pair). Each cube's render-mesh vertices are tested against the floor, the tapered wall and the other cubes' rounded box SDFs. Buoyancy and drag use 64 interior samples per cube, with layered liquid density, the stream's momentum, and the outward surface current it drives. | The hand-dropped cubes tumbling into the glass; floating, bobbing and being shoved aside by each pour; the ice obstacles of both Mantaflow bakes; the ice "ghosts" in the liquid shader; and the stream's entry point |
| Dye mixing | `dye_bake.py` | Mantaflow gas solver. It advects matcha and espresso as two dye species in incompressible milk, with Boussinesq buoyancy and vorticity confinement. | The colour of the liquid on the wall and under the surface (`Liquid.jsx`) |
| Free surface | `surface_bake.py` | Mantaflow FLIP liquid with volume-correct inflows and floating-ice collision objects | The displacement of the liquid surface and the top of the wall: the impact cavity, rings, run-up against the glass and ice, and the slosh after each pour |
| Powder | `src/three/MatchaPowder.jsx` | Deterministic particle integrator, seeded, run once at load. It models gravity, size-dependent drag (terminal speed), a turbulent draught, flutter, tumble, bounce, slide and settling. Grains also build up a deposit heightfield. | 5 200 instanced matcha grains (2 600 on small screens; about 3% are clumps) falling on and accumulating over the foam, which uses the exact foam surface the cream mesh draws (`foamField.js`) |
| Crumble | `src/three/PistachioCrumble.jsx` | Deterministic rigid-piece integrator, seeded, run once at load (about 0.1 s). Pieces fall from three pinches, tumble, sink slightly into the soft cream and seldom bounce off it, but bounce and roll off other pieces. Settled pieces are stamped into a heightfield. | 674 fractured pistachio fragments and crumbs (414 on small screens) in 8 shape variants, settling into a low scatter |

## The ice track

`node sim/ice_bake.mjs` (no dependencies; about 8 s per seed) drops five cubes, then fills the glass on the surface bake's frame clock: milk frames 1–160, matcha 161–310, espresso 311–460, at 24 fps.

- **One shape.** The cube shape is `src/three/iceShape.js`, a tray-mould cube with draft taper, a rounded bottom and a domed, ridged top. The renderer, the rigid-body sim and both bakes use it as their collision mesh.
- **Plunge path.** Matcha and espresso can't enter where a cube floats. For every pour frame the sim finds clear columns for the dye emitter. A Viterbi search then picks the path that stays nearest the aim while moving like a hand (≤ 0.03 units per frame). The web stream, the FLIP inflow and the dye emitter all use that path. Seeds are tried until every frame is placeable. The track records the seed, the maximum offset from the aim and the path.
- **Consumers.** `drinkState.js` replays the track (slerped). `ice_track.py` keys the bakes' obstacles by quaternion every frame. The dye bake re-checks its emitter columns against the moving cubes and refuses to run on an overlap.

## Inflow calibration (FLIP)

Mantaflow's liquid inflow doesn't deliver its nominal flux:

- With the default emission band (`surface_distance` 1.5 cells), it delivers about 2.5× too much. That overfilled the earlier surface bakes to the top of the domain by the end of the milk.
- The emitter is refilled on every substep, so delivery barely depends on the exit speed. It grows with the radius roughly linearly, not with the area. With adaptive stepping, a vigorous pour (more substeps) delivers several times more per frame than a thin one.

What the bake does instead:

1. Every stream comes from the same 3 mm spout at 0.3 m/s, emitting from the mesh only (`surface_distance` 0), with a fixed 6 substeps per frame. Each on-frame then delivers the same volume.
2. That volume is measured once at the bake resolution (`--noice --frames 100 --er 3 --vexit 0.3`): level slope × glass area ≈ 0.0081 web³ per frame at res 56.
3. Each phase's volume is set by a duty cycle. The inflow is on for an evenly spread (Bresenham) fraction of its pour frames, which is linear in the delivered volume.
4. Each phase delivers its layer's volume minus the ice it newly submerges (the track's `vsub`), so the FLIP level follows the web's level curve.
5. Moving collision objects delete the liquid in the cells they move into. Cubes rising with the level therefore steal volume (about 0.4 units³ during the milk). `--boost` puts it back per phase. It was found by proportional correction over two bakes, and the result lands within 5% of the web level at every phase end (1.016 / 1.157 / 1.527 against 0.98 / 1.10 / 1.48). Above 100% duty the spout widens instead.
6. `surface_clean.py` refills the few cells (about 4%) beyond ±0.12 units, which are air pockets between packed cubes and the deepest instant of the impact cavity, then re-encodes the atlas.

Two more Mantaflow pitfalls handled in the script:

- **Ice proxies are shrunk to 0.9.** Resting cubes touch the floor, the wall and each other, and a liquid pocket sealed in by obstacles makes the pressure solve singular (the CG solver diverges).
- **Columns covered by a floating cube are dropped from the heightfield.** Their highest up-facing liquid face is the cube's underside, and they're filled from the open liquid around them.

Also note that `--nobake` against an existing cache directory wipes it. Re-extract from a copy.

## Physics of the dye bake

- **Scale.** 1 web unit = 0.055 m, so the glass is real size (about 7 cm across, 172 ml of milk).
- **Matcha.** The stream is poured in a small circle (`--swr/--swv`) and gives a tangential kick (`--swt`).
  - It plunges as a jet (`--vm`).
  - It is very slightly lighter than cold milk, so it rebounds, mushrooms under the surface and hangs Rayleigh–Taylor fingers down into the milk.
  - Uniform milk has no level of neutral buoyancy. A lighter dye ends as a band with fingers; a denser one ends as a pool on the floor. We tested both regimes (sheets in `preview/`).
- **Espresso.** Hot (`--te`), so it floats above the matcha and spreads into a layer with a mixing gradient.
- **Obstacles.**
  - The tapered glass wall.
  - The five ice cubes, moving every frame as the track says.
  - A lid at the liquid level that rises linearly while each stream runs.
- **Emitter guard.** The script refuses to bake if an emitter column intersects an ice cube at any pour frame. Dye emitted inside an obstacle would bleed back out forever.

## Export

- **Dye atlas** `public/sim/dye/dye_0.webp`. Lossless WebP; lossy 4:2:0 chroma would bleed the channels together.
  - Each tile is a cylindrical shell just inside the glass (θ × height) plus a polar cap under the surface.
  - R = matcha, G = espresso, B = deeper total dye, all sqrt-encoded.
  - Each channel is normalised by its settled wall band.
  - `dye.json` holds the layout, levels per frame and stream path.
- **Surface atlas** `public/sim/surface/surface.webp`. A 64×64 heightfield per frame, relative to the mean level. `surface.json` holds the range, means and phases.

Rebake (run one at a time; the Blender bakes each use every core):

```bash
node sim/ice_bake.mjs                       # ice track -> src/three/iceTrack.json (bakes read it)
blender -b --factory-startup --python sim/surface_bake.py -- --res 56 --er 3 --vexit 0.3 --rate 0.0081 --boost 1.65,2.9,2.0 --out public/sim/surface
blender -b --factory-startup --python sim/dye_bake.py -- --res 80 --sr 0.05 --alpha -0.3 --tm 0.32 --vm 0.24 --dm 0.4 --swr 0.12 --swt 0.2 --swv 1.5 --out public/sim/dye
```

If the resolution changes, re-measure `--rate` first (see above). Delete the `_cache` folders after a bake; they are not served.
