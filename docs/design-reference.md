# After the Click — cinematic reference study

Reference inspected on 2026-12-28 at 1440×900 and 390×844:
- [Type One Ventures](https://type1ventures.com/?ref=minimal.gallery)
- [Minimal Gallery reference](https://minimal.gallery/type-one-ventures/)
- Product UI precedents: [Missing API](https://missingapi.mpst.me/) and [Raycast](https://raycast.com/)

Type One's observed desktop composition uses near-black midnight, symmetric clipped fine cobalt orbital arcs, an atmospheric bottom-centre glow, isolated sparse specks, a small left brand mark and discreet right menu, and a central geometric headline (about 96px in the original desktop capture). The mobile screenshot retains the large cropped arc above the centered headline rather than simply scaling down a desktop layout. The next section transitions via a horizon arc, a larger editorial heading at the left and a narrow atmospheric glow. None of the reference assets/fonts/scripts are copied; these are observations about composition.

## Chosen implementation

After the Click retains its original orange signal mark and neutral dark product surfaces, adds an original symmetric 2D canvas orbit above the fold, and shows the real product's distinctive evidence contrast within the hero rather than hiding it underneath a full-viewport introduction. The proof matrix is explicitly labeled as an illustrative seeded scenario (no status or numeric claim is presented as a current live run). The primary action calls the actual compare callback; the workbench renders authoritative returned evidence separately. The original mark is inlined from this repository's own `public/mark.svg` to remain visible even with static asset failure. Typography is Inter (licensed Open Font License assets from the original repository, when loaded by the frontend) with native system fallback, not the reference's proprietary font.

The circular Type One scroll action is translated to a compact outlined Explore control, with a small focus-safe pointer movement. Keyboard and assistive technology have native anchor, button and table semantics. Optional secondary motion is not required to use the product. The nav popup closes on outside interaction or Escape, with Escape returning focus. The distinctive evidence matrix remains two columns at mobile widths.

### Motion and source manifest

| Component | Upstream source / variant | Integration |
|---|---|---|
| Landing orbital scene | Original local SVG/canvas; inspired by Type One composition and [Magic Rings](https://reactbits.dev/backgrounds/magic-rings), [Particles](https://reactbits.dev/backgrounds/particles), [Grainient](https://reactbits.dev/backgrounds/grainient); no copying of these three component implementations | Deterministic seeded field, symmetric thin arcs, capped device-pixel ratio, automatic resize/offscreen/visibility pausing, reduced-motion static frame, static SVG background if canvas is unavailable. Atmospheric gradient is native CSS. |
| LandingMagnet.tsx | React Bits [Magnet](https://reactbits.dev/animations/magnet), TS plain CSS version, source https://raw.githubusercontent.com/DavidHDev/react-bits/main/src/ts-default/Animations/Magnet/Magnet.tsx | Only optional secondary action; 3px maximum offset, no primary-action displacement. Upstream source retrieved 2026-12-28; SHA-256 `f2f4dcbb666b0323f8ad0c42e8d10cdb954fb69a1c39f9de2a9278b3651f1ab7`. Dependencies: React only. Published as part of the website, not as a standalone component. License MIT + Commons Clause retained in `judge-web/src/components/LandingMagnet.LICENSE.txt` (upstream SHA-256 `4bdd1fa59a6b7d5954bc3b213dbc34e455c635a94bbcecf9293553797d0fad02`). |
| Navigation and buttons | Original native React/CSS, visual principles from [Staggered Menu](https://reactbits.dev/components/staggered-menu) and [Specular Button](https://reactbits.dev/components/specular-button) | Minimal visual transition; clear focus states and labels, no duplicate component dependencies or inaccessible bespoke input. |
| Hero evidence matrix | Original HTML table semantics | No animated count-up, independent result remains the source of truth. Compact row labels and side-by-side evidence on touch screens. |

The reference's 100vh marketing splash was intentionally **not** copied; on desktop the proof and real comparison CTA fit within the initial viewport, and the mobile layout compresses the introduction so the core proof is immediately discoverable. Retain no more than one moving background and one secondary pointer motion. Avoid cursor replacements and animation inside dense evidence tables. Accessibility and functionality take precedence over literal effects.
