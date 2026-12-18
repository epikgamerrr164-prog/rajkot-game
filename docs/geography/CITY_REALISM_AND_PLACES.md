# Rajkot whole-map audit, major places and home start

## 1. What was asked

1. Analyse the whole map and make the city read as real Rajkot.
2. Add major Rajkot places.
3. Start New Game and Free Roam at the player's home instead of Race Course.
4. Remove all generic city buildings and keep only the player home and the
   curated major Rajkot places.

## 2. Whole-map audit (all 100 chunks)

Measured directly from `public/data/rajkot-grid/chunks/*.json` with
`scripts/audit-whole-map.py`:

| Metric | Value |
|---|---:|
| Chunks | 100 (every chunk has roads) |
| Buildings | 103,410 |
| Road ways | 14,238 |
| Road length | ~2,169.6 km |
| Named buildings in raw data | 33 |
| Named roads in raw data | 332 |
| Sparse outer chunks | `c_4_4` (66), `c_4_3` (72), `c_-5_-2` (90), `c_4_-5` (116) |
| Dense inner chunks | `c_1_2` (2,920), `c_2_2` (2,488), `c_3_0` (2,143), `c_4_-2` (1,897) |

**Finding:** the map is not empty or broken. The sparse chunks are the far
outer edge of the 10x10 km grid (perimeter villages/industrial/outskirts) and
the dense chunks are the western and central residential belts. Every chunk
has roads, so there are no unloaded holes to fill.

**Honest limitation:** only 33 raw buildings and 332 raw roads carry names in
the source data. That is a source-data gap, not an import failure. We did not
invent names or buildings to hide it. Height provenance is still 1 measured +
11 floor-derived versus 103,398 estimated (see `CITY_COVERAGE_REPORT.md`).

## 3. Major places added

Nine recognisable Rajkot places were added. Each has a **source-verified
coordinate** from an OSM POI/way and a **host footprint** from the Overture
2026-11-18.0 or OSM data. The 3D structures are procedural reconstructions,
clearly labelled in `LandmarkCatalog.sourceNote`; no Google geometry was used.

| Landmark | Local X,Z | Chunk | OSM source | Host footprint replaced |
|---|---:|---|---|---|
| Kaba Gandhi No Delo | 1335, -112 | `c_1_-1` | OSM POI `Kaba Gandhi No Delo` | `-150968414547016` |
| GSRTC Central Bus Station | 1049, 548 | `c_1_0` | OSM POIs `GSRTC Central Bus Station` / `Rajkot Bus station` | `-194815993507153` |
| Rajkot New Bus Station | 790, 74 | `c_0_0` | OSM way `542392634`, `name=Rajkot New Bus Station` | `-81238748786691` |
| P.D.U. Medical College | 690, -987 | `c_0_-1` | OSM POI `Pandit Deendayal Upadhyay Medical College Hospital` | `-174621416592262` |
| Atmiya University | -2468, 1576 | `c_-3_1` | OSM POI `Atmiya University` | `-259493312512411` |
| KKV Hall | -2007, 1079 | `c_-3_1` | OSM way `1014028560`, `name=KKV Hall` | `-147572357822825` |
| Akshardham Temple | -2103, 1682 | `c_-3_1` | OSM way `1014030725`, `name=Akshardham` | `-71199635638921` |
| Galaxy Cinema | 3, -381 | `c_0_-1` | OSM way `801000791`, `amenity=cinema`, `name=Galaxy Cinema` | `-29696650774377` |
| Qutbi Masjid | 2024, -617 | `c_2_-1` | OSM POI `Qutbi masjid` | `-145668525084944` |

The raw host building is hidden through the existing `replacedBuildingIds`
mechanism, so no duplicate generic box remains. Each reconstruction has a
bilingual sign, a far-LOD proxy and one static physics body. Geometry is
batched per material with the existing `PartBatcher`, so the cost is a small,
bounded number of draw calls per chunk.

The main massing stays aligned to the real source footprint. The entrance,
porch, canopy, steps and sign are built in a child group rotated toward the
**nearest mapped road**, so the frontage does not face a blank wall onto the
street. The per-site local rotations were measured with
`scripts/check-road-facing.py` from the actual OSM road segments; for example
Kaba Gandhi No Delo's nearest road is 15 m south of the footprint, so its
frontage was turned 180° toward it.

`LandmarkCategory` gained `community_centre` and `cinema`, with map glyphs in
`InteractiveMap`. The catalog now has 25 in-bounds and 3 documented
out-of-bounds landmarks.

### Deliberately not added

- **Nehru Udhyan, Bhagatsinh Garden** — their OSM points sit on/inside a road
  or a larger building footprint. Placing a bespoke structure there would
  fabricate geometry or block a carriageway.
- **Chandramoleshwar Temple** — nearby buildings could not be reliably matched
  to the temple, so no host footprint could be identified.
- **Aji Dam, Atal Sarovar, Hirasar airport** — already documented as outside
  the 10x10 km grid rather than faked inside it.

## 4. Home start

- **New Game** already used `startNewGameAtHome()`; it now starts in the
  bedroom at Shanti Nivas, Gandhigram at 8:00 AM with the leave-home objective.
- **Free Roam** previously called `resetSpawn()`, which restored the Race Course
  road pose. It now calls `startFreeRoamAtHome()`: it expands the 10 km city
  around the home, exits any active vehicle, and places the player at the home
  arrival pose `(-2137.6, -1021)`, inside Shanti Nivas compound.
- The debug `startPlay('freeroam')` uses the same home start. The old
  Race Course `resetSpawn` helper was removed so no code path can restore it.
- Menu labels now read **New Game / PLAYER HOME** and **Free Roam / PLAYER HOME**;
  the menu badge, initial HUD subline, credits and a loading tip were updated.

## 5. Verification

- `npm run typecheck` and `npm run build` pass. Final bundle: `index-Q3cmbi44.js`.
- Local production preview on `127.0.0.1:5183` served the new bundle; menu
  showed both buttons labelled `PLAYER HOME`.
- Free Roam produced player position `(-2137.6, -1021)`, `insideCompound: true`,
  mode `playing`, 25 chunks streamed after expansion, no console errors.
- All 9 new IDs are present in `getLandmarksCatalog().inBounds` (25 total).
- Discovery HUD showed `Kaba Gandhi No Delo`, `KKV Hall` and `Galaxy Cinema`
  as landmarks discovered when the player approached them; GPS routes to
  Kaba Gandhi returned a 32 m path and to KKV Hall a 1,081 m path.
- Galaxy Cinema's batched geometry and Kaba Gandhi's heritage block rendered
  in the live preview; no uncaught exceptions were reported.

### Not verified

- No physical phone/tablet run: the 30 FPS mobile target remains unverified on
  real hardware (earlier emulation sampled ~29 FPS).
- The in-app browser reported unreliable FPS while chunks were streaming; only
  the CDP harness should be used for frame-time claims.
- No deployment: Vercel still serves an earlier build until a deploy is made.

## 6. Data licence

OpenStreetMap data © OpenStreetMap contributors, ODbL 1.0. Overture Maps
Foundation data, CDLA-Permissive-2.0. Source lookups are cached in
`docs/geography/osm-named-features.json`; helper scripts live in `scripts/`.

## 7. Landmarks-only world (generic buildings removed)

The 3D world now builds **only the Gandhigram player home and the curated
real Rajkot places**. Generic Overture/OSM infill buildings are not meshed,
instanced, or given physics colliders.

- `src/world/CityBuilder.ts` has `ENABLE_GENERIC_CITY_BUILDINGS = false`.
  Setting it back to `true` restores the full generic city.
- Raw building footprints in the chunk JSON are deliberately still loaded.
  They remain available for the full-city map, routing, developer tools and
  `LandmarkBuilder.findBuilding()` host-footprint lookups. Only the 3D
  rendering/collision path is disabled, so landmark positions and sizes still
  derive from their real source footprints.
- Kept places: the player home (Shanti Nivas) plus all 25 in-bounds catalog
  landmarks and the real major structures built with them: Race Course, Veer
  Savarkar Stadium, Scindia Cricket Ground, Kotecha Chowk, Mahila College
  Circle, Yagnik Road/Kalawad Road/KKV Ring Road portals, Trikon Baug, Jubilee
  Garden, Watson Museum, Alfred High School, Rajkot Railway Station,
  Swaminarayan Mandir, Crystal Mall, Raiya Circle, Rajkot Old Airport,
  Nanavati Chowk, BRTS shelters, Sterling Hospital, Ramapir Chowk, and the
  nine recently added source-verified places (Kaba Gandhi No Delo, GSRTC
  Central Bus Station, Rajkot New Bus Station, P.D.U. Medical College, Atmiya
  University, KKV Hall, Akshardham Temple, Galaxy Cinema, Qutbi Masjid).
- Roads, bridges/flyovers, railway and airport markings, parks, water, trees,
  streetlights, utility poles, signals, roadside stalls and traffic remain.
- The full-city interactive map still shows the real building-footprint
  cartography layer; those are flat map outlines, not 3D buildings.

### Landmarks-only verification

- `npm run typecheck` and `npm run build` pass. Bundle: `index-Q3cmbi44.js`.
- Production preview on `127.0.0.1:5183`: `getPerfStats().renderedBuildings`
  is `0` in the menu (4 chunks) and after Free Roam (25 chunks).
- Free Roam still spawns at the home compound (`insideCompound: true`), with
  `GandhigramPlayerHome` present in the scene, all 25 catalog landmarks loaded,
  and `getMapStats().totalBuildings === 103410` retained for map/routing.
- Dense residential test chunk `c_2_2` (2,488 raw footprints): its
  `chunk-buildings` and `chunk-far` scene groups are both empty, while roads,
  trucks/cars, streetlights and signals render.
- Landmark chunk `c_1_-1` still renders Kaba Gandhi No Delo, Jubilee Garden,
  Watson Museum and Alfred High School; Kaba's road-facing sign and verandah
  are visible from the street. Aerial views show roads and landmark silhouettes
  with no generic building blocks.
- Full-city map stats remain 103,410 footprints, 14,238 roads, 56 areas and 352
  POIs; `findRoute` and landmark discovery still operate.

Screenshots: `docs/geography/screenshots/landmarks-only-kaba-gandhi.jpeg` and
`docs/geography/screenshots/landmarks-only-aerial.jpeg`.

### Not verified for this change

- Only the in-app Chromium preview was used for runtime checks; no physical
  mobile device test was run. The pointer-lock `SecurityError` messages came
  from the automated click not being a user gesture, not from the world code.
- No Vercel deployment was made; production still needs a redeploy.

## 8. Nanavati Chowk photo-reference reconstruction

The owner's two photos guide the junction furniture, Bliss/Jasal and
Divya Bhaskar/Wings commercial row, northern white building, and Sterling
Hospital. Google Maps/Street View views around Nanavati Chowk and the
[Sterling Hospital listing](https://www.google.com/maps/search/?api=1&query=Sterling+Hospitals+Rajkot)
were consulted for visual context, with satellite views used to check the
relationship of buildings and roads. No reference photographs, map tiles,
or Google geometry are shipped in the game.

Implementation:

- `src/world/NanavatiChowk.ts`: batched architecture and furniture, cached
  materials, collision bodies, and distant proxies.
- `src/world/NanavatiChowkArt.ts`: original canvas-painted facade and sign
  artwork. Gujarati lettering uses available system fonts.
- The stepped commercial-row base and northern building are extruded from
  host footprints `-215506649072673` and `-126001741606176`. Sterling uses
  the principal dimensions/orientation of host `-67881821527911`.
- The row includes blue glazing, white slabs/piers, shop signs, rooftop
  lettering, a ribbed barrel canopy and recessed linking bays.
- Sterling includes the tile-pattern facade, blue curtain wall, pale-blue
  balcony bays with projecting slabs/rails, entrance canopy, sign pylon,
  trees and gold/navy loop fencing with a central gate opening.
- The old decorative roundabout monument is replaced with blue Gujarati
  direction panels, a metal drum, advertising boards, a small slatted
  kiosk, saffron flags, and yellow/black curbing. BRTS stop railings,
  bollards and the circular bus sign sit alongside the existing shelters.

These are stylised procedural reconstructions, not surveyed or photorealistic
models. Heights, facade segmentation, advertising and small details are
approximated. Traffic uses the game's existing vehicle system.

### Verification

- Production build (including TypeScript checks) passes.
- In-app Chromium street-level checks cover the junction and hospital;
  browser console reported no errors during the checked run.
- Mapped carriageway clearance checks: island centre 4.077 m versus a
  3.67 m outer curb; hospital fence outer edge at least 1.267 m clear;
  BRTS fence/bollard sampling at least 0.31 m clear.
- Free Roam still starts inside the home compound. Runtime generic rendered
  building count remains zero; map retains 103,410 footprints and 14,238 roads.
- Scene pieces use material batching and the existing chunk LOD/collision
  system. Desktop/mobile FPS targets have not been certified by this change;
  physical-device testing remains pending.

Screenshots: `screenshots/nanavati-photo-rebuild.jpeg`,
`screenshots/nanavati-sterling-rebuild.jpeg`, and
`screenshots/nanavati-rebuild-aerial.jpeg`.

## 9. Race Course reconstruction (in progress)

The Race Course area rebuild has its own pre-change audit:
**`RACE_COURSE_ACCURACY_REPORT.md`**. It records the verified facility
inventory (OSM + Google Maps reference, game-metre coordinates), the road
network, what exists in the build today, what is missing, chunk-coverage
findings F1–F5, and every approximation — written **before** any code change,
per the staged plan (1 layout/roads, 2 structures, 3 activity/audio/optimisation).

### Surrounding buildings and Gandhigram

- Renders **175** mapped footprints within roughly 235 m of the player’s
  Gandhigram home and **292** around the north, east, south and west sides of
  Race Course. The Race Course frontage extends roughly 160 m beyond the
  perimeter roads. The home compound, driveway, mapped roads and paths, parks
  and sports grounds are excluded from infill.
- Google Maps satellite views of [Gandhigram](https://www.google.com/maps/@22.30517,70.77125,425m/data=!3m1!1e3)
  and [Race Course](https://www.google.com/maps/@22.3028,70.78915,1700m/data=!3m1!1e3)
  were used as visual references. Shipped geometry uses the existing OSM and
  Overture footprint data and its height/roof estimates. Façades, roof details
  and shop signs are representative; individual properties were not surveyed.
- Buildings use the existing chunk LOD, batched façade meshes and
  proximity-based physics. The road clearance check includes adjoining chunks.
  Removed 19 earlier bulk deletions near the home after checking their source
  footprints against the driveway and surrounding roads.
- In-game captures: [Gandhigram](screenshots/gandhigram-neighborhood.jpeg) and
  [Race Course](screenshots/race-course-perimeter-buildings.jpeg).
