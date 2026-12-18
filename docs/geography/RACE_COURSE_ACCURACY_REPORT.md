# Rajkot Race Course — Geographic Accuracy Report (Stage 1 baseline)

> **Status:** reference/audit phase complete. **No rebuild has started.** This document records
> what is *verified*, what is *present in the build today*, what is *missing*, and what is
> *approximate* — before any code is changed.
>
> Written: 2026-18-12 · Report revision 1 · Companion to `CITY_REALISM_AND_PLACES.md` §8 (Nanavati)

---

## 1. Method & sources

| Source | Used for | Licence / notes |
| --- | --- | --- |
| OpenStreetMap via Overpass (way/area tags + geometry) | Facility existence, sport/leisure tags, road class/width/lanes/oneway, park polygons | ODbL — attribution required |
| OSM chunk exports in `public/data/rajkot-grid/chunks/*.json` | What the game actually loads today | Same OSM extract |
| Nominatim | Name cross-checks | Usage-limited |
| Google Maps place pages (in-app browser) | Facility **existence, category, address, coordinates** — read only | Reference only. **No Google geometry, imagery or data is copied into the game** |
| Esri World Imagery tiles (z17/z18) + Google satellite tiles | Visual confirmation of surfaces, track shapes, ground extents | Reference only. Traced extents are marked as approximations |
| Stitched overlay `rc-ref/full-overlay.png` (Esri + OSM lines) | Georeferencing checks — OSM roads/areas align with imagery | Debug artefact, not shipped |

**Rules honoured:** Google Maps is used for *reference only*; nothing derived from Google is
committed. Every facility below is either OSM-tagged or confirmed by a Google Maps place entry
(name + category + coordinates). Items that could not be confirmed are listed in §6 as
**unverified** and must not be modelled as if exact.

### Coordinate transform (game ↔ geo)

```
lat = 22.296 − z / 110730
lon = 70.792 + x / (111320 · cos 22.296°)   ≡ 70.792 + x / 103030.6
```

Manifest origin = 22.296 °N, 70.792 °E. `X, Z ∈ [−5000, +5000]` metres.
Inverse: `x = (lon − 70.792) · 103030.6`, `z = −(lat − 22.296) · 110730`.

### Confidence labels used below

- **High** — named place with coordinates from Google Maps *and/or* an OSM tag, both agreeing.
- **Medium** — existence is High, but the *extent* was traced from satellite imagery or the
  two sources disagree on the pin (entrance vs centroid).
- **Low / Unverified** — not confirmable from licensed data; must be documented as approximate.

---

## 2. Area extent & chunk coverage

`isInsideRaceCourseComplex()` bounds: **x −555 … +18, z −1290 … −215**
≈ 573 m (E–W) × 1075 m (N–S). North edge ≈ z −1290 (Race Course Ring Road),
south edge ≈ z −215 (Raiya Road), west edge ≈ x −555 (Race Course Circle),
east edge ≈ x +18 (Race Course Ring Road east arc).

Chunk cells are **1000 m** (`chunkSize` from manifest; `c_X_Y = floor(x/1000), floor(z/1000)`).

| Chunk | Covers | In `RACE_COURSE_CHUNKS` today? | Race-course content |
| --- | --- | --- | --- |
| `c_-1_-1` | x −1000…0, z −1000…0 | **yes** | main body: park, Bal Bhavan, Nehru Udhyan, Scindia, indoor stadium, athletics oval, courts |
| `c_-1_-2` | x −1000…0, z −2000…−1000 | **yes** | Race Course Ground (south/north portion), Ring Road north arc |
| `c_0_-1` | x 0…1000, z −1000…0 | **NO** | Ring Road east arc x −6…+19 (`239407704`, primary w11 4-lane oneway), Kasturba/Sitaram-Pandit Rd, Children Park, Senior Citizen Park |
| `c_0_-2` | x 0…1000, z −2000…−1000 | **NO** | residential roads entering at x ≥ −26 only |

**Finding F1 — chunk set is incomplete.** `RACE_COURSE_CHUNKS = {c_-1_-1, c_-1_-2}` but the
complex extends to x +18, so the eastern Ring Road sliver (18 m wide, ~785 m long) lives in
`c_0_-1`/`c_0_-2` and `RaceCourseBuilder.buildForChunk()` returns early there (line 626).
No fence/curb/promenade treatment is applied on that sliver.

**Finding F2 — landmark coverage is single-chunk.** `LandmarkBuilder.buildChunkLandmarks()`
only calls `buildRaceCourse()` for `key === 'c_-1_-1'` (line 491). Nothing race-course related
is built for `c_-1_-2`.

**Finding F3 — two areas straddle the z = −1000 chunk line.**

| Area | Stored in | Crosses into |
| --- | --- | --- |
| `801008359` Race Course Ground (−377…−33, −1259…−973) | `c_-1_-2` only | z −1000…−973 (i.e. `c_-1_-1` territory) |
| `1009993626` tennis court east (−384…−256, −1000…−929) | `c_-1_-1` only | touches z −1000 exactly |

The perimeter-fence extractor works from `rcAreas` of the loaded chunk, so a gap can appear if
only one of the two chunks is resident. **To be verified on foot in Stage 1 validation.**

---

## 3. Verified facility inventory

All coordinates are **game metres (x, z)**. "Polygon" = OSM ring bounding box.

### 3.1 Parks, gardens, grounds

| Facility | Game position | Polygon / extent | Source | Conf. |
| --- | --- | --- | --- | --- |
| Race Course Park ("Race Course Garden") | centre (−215, −435) | −414…−16, −633…−237 | OSM `a-465388301` `leisure=park`; Nominatim; Google "Race Course Garden" 4.5★ | High |
| Bal Bhavan / Bal Udhyan | centre (−334, −370); Google entrance pin (−440, −329) | −516…−152, −468…−271 | OSM `a-491530492` `leisure=park`; Google Maps | High |
| Nehru Udhyan (05:00–23:00) | centre (−128, −758); Google pin (−122, −752) | −231…−25, −884…−632 | OSM `a-465387713` `leisure=park`; Google Maps | High |
| **Madhavrao Scindia Cricket Ground** (OSM spelling *Sindhiya*) | centre (−311, −663) | −401…−221, −752…−573 | OSM `a-1009993622` `leisure=stadium` `sport=cricket` | High |
| — cricket pitch surface inside it | (−306, −662) | point | OSM `w-378254554` `sport=cricket` | High |
| **Race Course Ground** (large open ground) | centre (−205, −1116) | −377…−33, −1259…−973 | OSM `a-801008359` `leisure=pitch`; Google "Racecourse Ground, Rajkot" | High |
| Unnamed grass under athletics oval | centre (−366, −861) | −415…−316, −923…−800 | OSM `w-647019995` `landuse=grass` | High |
| Unnamed ground east of oval ("Racecourse Ground" per Google) | centre (−267, −815) | −302…−231, −862…−767 | OSM `w-647019994` (untagged); Google pin (−237, −776) | Medium |

### 3.2 Sports facilities

| Facility | Game position | Source | Conf. |
| --- | --- | --- | --- |
| **Athletics Ground** — red oval running track | Google pin (−369, −846); oval traced ≈ **−412…−280, −921…−772** (≈132 × 149 m) | Google Maps "Athletics Ground, Rajkot", category *Athletic track*, 4.7★ (818), opens 17:00; confirmed in Esri imagery. **Not OSM-tagged** | High (existence/position), Medium (extent, imagery-traced ±5 m) |
| **Dhyanchand Hockey Ground** | OSM centre (−358, −512); Google pin (−362, −512) | Google Maps "Dhyanchand Hockey Ground.", Race Course, Sadar, Rajkot 360001, 22.3006274/70.7884888; OSM `w-1009993624` `sport=field_hockey` | High |
| **RMC Swimming Pool** (Rajkot Municipal Corporation) | OSM centre (−261, −541); Google pin (−259, −521) | Google Maps "Rajkot Municipal Corporation Swimming Pool", 22.300708/70.7894886, rmc.gov.in; OSM `w-378254555` `leisure=swimming_pool` | High |
| Tennis court (west) | polygon −502…−453, −622…−573 | OSM `w-1009993625` `sport=tennis` | High |
| Tennis court (east) | polygon −384…−256, −1000…−929 | OSM `w-1009993626` `sport=tennis` | High |
| Basketball court | polygon −294…−238, −915…−869 | OSM `w-1009993627` `sport=basketball` | High |
| **Veer Savarkar Indoor Stadium** | (−435, −706) | OSM `w-1009993623` `leisure=stadium`; Google "8Q2Q+W3G, Race Course Rd" | High |
| **Race Cource Gym.** (private gym) | (−294, −572) | Google Maps, category *Gym*, 22.3011674/70.7891446 | High |

### 3.3 Culture, amusement, civic

| Facility | Game position | Source | Conf. |
| --- | --- | --- | --- |
| **Shyama Prasad Mukherjee Art Gallery** | (−118, −332) | Google Maps, category *Art gallery*, plus code 7QXR+H8X, Race Course, Sadar, Rajkot 360001, 22.2989957/70.7908581 | High |
| **Kavi Shri Ramesh Parekh Rangdarshan** — open-air theatre / auditorium | (−335, −1043) | Google Maps, category *Auditorium*, plus code 8Q4Q+4GF, Race Course, Sadar, Rajkot 360001, 22.3054177/70.7887443 | High |
| **Fun World** amusement park (Mo–Su 14:00–22:00) | OSM polygon centre (−136, −923); Google entrance pin (−53, −941) | OSM `a-490387638` `tourism=theme_park`; Google 4.3★ (8,822), funworldparks.com, 096625 12859 | High (existence), Medium (entrance vs centroid, ~85 m apart) |

### 3.4 Verified road network

| Road | Class / width / lanes / oneway | OSM ways | Game bbox |
| --- | --- | --- | --- |
| **Race Course Circle** | primary, w 11, 4 lanes, one-way | `33523707`, `374242258`, `125229106`, `125229110`, `125229115`, `374242265`, `125229121` | −552…−343, −1150…−79 |
| **Race Course Ring Road** | primary, w 11, 4 lanes, one-way (+ secondary w 9 / 2-lane sections) | `239407701`, `239407702`, `374242261`, `374242267`, `374242268`, `373172617`, `373172619`, `239407704` (in `c_0_-1`) | −56…+19, −1299…−273 |
| **Raiya Road** | tertiary w 7.5 / secondary w 9, 2 lanes | `125229105`, `239407699`, `374242259`, `1281422303`, `1281422304`, `1281418164` | −736…+203, −290…−211 |
| **Kasturba Road / Sitaram-Pandit Road** (Ring Road continuation east of x=0) | primary, w 11, 4 lanes, one-way | `374242264`, `392068159`, `893312831` | +3…+261, −745…−654 |
| **Nehru Udyog path** + ~60 other pedestrian ways | pedestrian/footway, w 4 | e.g. `1174021640`, `374242263`, `469647506`, `490380676-678`, `643145960-970`, `643147358-368`, `893331161-168` | scattered through the complex |
| Service roads | w 3.8 | `372829317`, `1314998946-948`, `893312832-835` | inside/near complex |
| Adjacent residential | w 5.5, 2 lanes | `3728293xx`, `374237109`, `949586569`, … | surrounding blocks |

Traffic direction: **Indian left-hand** — all `oneway=yes` ways must be driven accordingly.

---

## 4. What exists in the build today (baseline — do not regress)

| Component | File / location | What it does |
| --- | --- | --- |
| `RaceCourseBuilder` (1372 lines) | `src/world/RaceCourseBuilder.ts` | Perimeter extraction from `RACE_COURSE_AREA_IDS` (10 areas) with gate/road cutouts; instanced ornamental fence (stone base, floral panels, pillars, medallions, far-LOD wall); 12 hard-coded gates + auto footway gates; gate pier lanterns; yellow-black curbs; promenade; bins; lamps; interior jogging paths, hedges, benches; `FenceColliderIndex` physics colliders |
| `RACE_COURSE_CHUNKS` | line 25 | `{'c_-1_-1', 'c_-1_-2'}` — see **F1** |
| `isInsideRaceCourseComplex` | line 42 | bounds test used by fence, curbs and path filters |
| `isRaceCourseParkArea` | exported, used at `InfrastructureBuilder.ts:1182` | stops generic area fills from painting over race-course ground |
| `LandmarkBuilder.buildRaceCourse()` | `src/world/LandmarkBuilder.ts:528`, gated on `c_-1_-1` (line 491) | central fountain/monument at Race Course Park POI (−134, −405) with 4 radial arms + east-gate signage; Veer Savarkar Indoor Stadium massing from building `1009993623`; Scindia pavilion at (−398, −660) + 4 floodlight masts |
| `LandmarkCatalog` | `src/world/LandmarkCatalog.ts:48` (`race-course`), `REPLACED_LANDMARK_BUILDING_IDS` | landmark registry |
| Roads | `InfrastructureBuilder.ts` | rendered from OSM `width`/`lanes`/`oneway` |
| Generic city buildings | `CityBuilder.ts`, `ENABLE_GENERIC_CITY_BUILDINGS = false` | **no** surrounding shops/blocks are drawn (landmarks-only mode) |

---

## 5. Gaps — real vs present

### 5.1 Missing entirely (not modelled anywhere)

| # | Missing item | Verified reference for it |
| --- | --- | --- |
| M1 | Athletics Ground oval track + infield | §3.2 |
| M2 | RMC Swimming Pool (pool basin, deck, block) | §3.2 |
| M3 | Dhyanchand Hockey Ground (pitch, goals, touchlines) | §3.2 |
| M4 | Race Cource Gym building | §3.2 |
| M5 | Shyama Prasad Mukherjee Art Gallery | §3.3 |
| M6 | Kavi Shri Ramesh Parekh Rangdarshan (open-air theatre) | §3.3 |
| M7 | Fun World — entrance, ticket counters, kiosks, ride footprints, fencing, lighting | §3.3 |
| M8 | Bal Bhavan buildings (only the park polygon exists) | §3.1 |
| M9 | Nehru Udhyan gardens (paths, lawns, planting, gates) | §3.1 |
| M10 | Tennis courts ×2, basketball court (surfaces, markings, nets, fencing) | §3.2 |
| M11 | **Madhavrao Scindia Cricket Ground interior** — field, pitch/wicket, seating/stands, gates, scoreboard, pavilion detail, floodlight detail, internal fencing, pathways (only a pavilion block + 4 masts exist today) | §3.1 |
| M12 | Race Course Ground surface (dust/dirt, cricket pitch, wicket, boundary, nets, goalposts, connecting paths) | §3.1 |
| M13 | Ring Road / Circle furniture — lane markings, dividers (with entrance gaps), zebra crossings, signals, signs, bus stops, parking bays, streetlights, curbs, drains, manholes, utility poles | §3.4 |
| M14 | Pedestrian path treatment — surfacing, curb ramps, benches, drinking water, pedestrian lighting, at-grade crossings | §3.4 (~60 ways) |
| M15 | Surrounding real-footprint buildings/shops with Gujarati+English signage (blocked by `ENABLE_GENERIC_CITY_BUILDINGS = false`) | chunk `buildings` data |
| M16 | Time-of-day NPC activity, positional audio, minimap markers, GPS road/parking routing | — (Stage 3) |

### 5.2 Present in licensed data but **absent from the game's chunk files**

These OSM ways exist and were confirmed, but the chunk exporter did not include them, so the
builder cannot find them at runtime. They must be supplied explicitly (hard-coded verified
geometry or an export fix):

| OSM id | Facility | Game centre |
| --- | --- | --- |
| `490387638` | Fun World polygon | (−136, −923) |
| `378254555` | swimming pool polygon | (−261, −541) |
| `1009993624` | field-hockey pitch polygon | (−358, −512) |
| `378254554` | cricket pitch surface | (−306, −662) |

(`1009993623` Veer Savarkar Indoor Stadium *is* present — as a **building**, which is why
`LandmarkBuilder` can already use it.)

### 5.3 Structural issues to fix in Stage 1

| ID | Issue |
| --- | --- |
| **F1** | `RACE_COURSE_CHUNKS` omits `c_0_-1` / `c_0_-2` → eastern Ring Road sliver gets no race-course treatment |
| **F2** | `buildRaceCourse()` only runs for `c_-1_-1` → `c_-1_-2` has no landmarks |
| **F3** | Race Course Ground and east tennis court straddle the z = −1000 chunk line → possible fence gap |
| **F4** | Fence gate list is hard-coded (12 gates). Real gates must be reconciled against imagery/Street View before trusting the openings |
| **F5** | Ring Road lane geometry must be validated for Indian left-hand driving and for divider gaps at every entrance |

---

## 6. Unverified / not found — do NOT model as exact

| Claim | Result of search |
| --- | --- |
| Volleyball court in the Race Course area | **No** OSM tag, **no** Google Maps listing found → not modelled |
| Separate municipal gymnasium (other than the private *Race Cource Gym.*) | **Not found** |
| Football ground | **Not found** — a **hockey** ground exists instead (§3.2) |
| OSM `leisure=track` athletics tag | **Absent** — only Google Maps + imagery confirm the oval |
| "Race Cource Cricket Stadium" (Google, 4.4★, 10 reviews) | Listed but **coordinates not pinned** → position unknown |
| Any named facility north of the Race Course Ring Road (Maruti Nagar side) | **None found** in OSM or Google Maps |
| Rectangular red-earth ground **north of the Ring Road** | **Imagery only** — see §7 |

---

## 7. Imagery-only observations (approximations — never claim these as exact)

| Observation | Approximate game extent | Basis |
| --- | --- | --- |
| **Rectangular red-earth ground north of the Ring Road** — a bright orange/red rectangular circuit around a dusty field, with a worn curved area on its west side. No OSM tag, no Google POI (area label is only "Maruti Nagar"). Owner/use unknown. | x −210…−100, z −1435…−1315 (≈110 × 120 m), centre ≈ (−155, −1375) | Esri z17 imagery, stitched overlay. **±10 m** |
| Athletics Ground oval extent | x −412…−280, z −921…−772 | traced from Esri z17, **±5 m**. Position (Google pin) is High confidence |
| Fun World extent | OSM polygon centre (−136, −923) vs Google entrance pin (−53, −941) — **~85 m apart** | use the OSM polygon for the footprint; treat the Google pin as the entrance |
| Race Course Ground surface condition | dusty/dirt with scattered temporary structures & vehicles in imagery | Esri imagery — confirms "open ground, no permanent buildings" |
| Scindia ground shape | roughly oval, OSM ring 16 points, −401…−221 × −752…−573 | OSM High; interior layout not OSM-mapped → interior is design work constrained by the ring |

Reference images (debug only, not shipped):
`C:\Users\meetk\AppData\Local\Temp\opencode\rc-ref\` — `full-esri-z17.png`,
`full-overlay.png`, `z18-*.png`, `check-athletics-google.png`, `check-north-rect.png`,
`check-north-wide.png`.

---

## 8. Planned corrections (staged, no full rebuild)

### Stage 1 — geographic layout & roads
1. Add `c_0_-1` (and `c_0_-2` if needed) to `RACE_COURSE_CHUNKS`; extend `buildChunkLandmarks`
   to cover `c_-1_-2` (**F1, F2**).
2. Reconcile fence perimeter continuity across z = −1000 and at every gate/road cutout (**F3, F4**);
   keep legitimate openings; no chunk-boundary gaps.
3. Ring Road + Circle: correct widths/lane counts, Indian left-hand lanes, asphalt, dividers that
   stop at entrances, lane markings, zebra crossings, signals, signs, bus stops, parking,
   streetlights, curbs, drains, manholes, utility poles (**M13**, **F5**).
4. Internal roads & ~60 pedestrian ways: surfacing, curb ramps, at-grade crossings, benches,
   drinking water, pedestrian lighting (**M14**).
5. Open-ground surfaces: Race Course Ground + all pitches as dirt/dust with real markings; no
   random buildings inside grounds (**M12**).
6. Keep `ENABLE_GENERIC_CITY_BUILDINGS = false` until Stage 2 surrounding-block work.

### Stage 2 — buildings, sports, facilities, fences, vegetation, objects
1. Madhavrao Scindia Cricket Ground full interior (**M11**), explorable on foot, consistent collision.
2. Athletics oval track, swimming pool, hockey ground, tennis ×2, basketball, gym (**M1–M4, M10**).
3. Fun World, Bal Bhavan, Rangdarshan open-air theatre, Art Gallery (**M5–M9**) — reference-based
   architecture; no invented rides; animated rides only if assets exist.
4. Gardens/vegetation: varied Indian trees (neem/banyan), flower beds, lawns, hedges, tree guards,
   subtle wind, no identical repeats, none on roads.
5. Small objects with real collision: fences, benches, bins, bollards, gates, bike stands, poles,
   signals, signs, direction boards, utility boxes, drains, tree guards, water units, planters,
   exercise machines, wickets, goalposts, slides, swings, barricades, stone seating, vendor carts,
   kiosks, parking barriers, parked vehicles.
6. Surrounding buildings/shops from real footprints with Gujarati+English signage (**M15**).
7. Supply the four missing OSM polygons from §5.2.

### Stage 3 — activity, audio, optimisation
- Time-of-day NPC activity; optional toggleable festival/Lok Mela mode (separable assets).
- Positional licensed audio (birds, wind, traffic, horns, sports, surface footsteps, crowds).
- PBR/weathering, soft shadows, AO, sunlight, night lighting; real-world scale; no primitive
  landmark models.
- Map/minimap markers (grounds, Ring Road, walking paths, stadium, facilities, gardens, Fun World,
  Bal Bhavan, entrances, parking), searchable; pedestrian vs vehicle roads distinguished; GPS
  routes to roads/parking only, never into gardens.
- Optional player activities wired to health/stamina/economy **only if they actually work**.
- Perf: PC RTX 4050 6GB/16 GB @ 60 FPS 1080p; Redmi Note 12 5G @ 30 FPS Mobile Low.
  Instancing, merging, LOD, texture compression, geometry/material reuse, device-scaled NPCs,
  chunk streaming, lightweight collision, no interiors. **Accuracy is not traded for FPS.**

---

## 9. Validation plan (after each stage)

1. 2D comparison: in-game footprint vs licensed data (overlay screenshots).
2. Perimeter drive-through of the Ring Road + walking tour of the complex.
3. Facility, fence, collision, GPS and traffic-lane checks.
4. Day / night screenshots; mobile touch check.
5. Performance: draw calls, frame time, chunk build summary.
6. `npm run typecheck` + `npm run build`; zero browser console errors.
7. Screenshot comparison set saved under `docs/geography/screenshots/`.

---

## 10. Honest statement of fidelity

- **Verified exact (licensed data):** road centre-lines, widths, lane counts, one-way directions,
  park/ground polygons, facility *existence* and *position* for everything in §3.
- **Approximate (imagery-traced):** athletics oval bounds, Fun World entrance pin, the untagged
  rectangular ground north of the Ring Road (±5–10 m).
- **Design work, not survey:** interiors of Scindia ground, Fun World rides, Bal Bhavan and
  Rangdarshan buildings, signage text, vegetation layout, NPC behaviour — these are *constrained*
  by verified footprints but are not claimed to be surveyed reproductions.
- **Not modelled:** anything in §6.

Nothing in this report should be described in-game or in docs as "exactly as real" where it is
labelled approximate above.
