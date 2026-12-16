# Rajkot infrastructure reconstruction

Validation date: 2026-12-16. Project: `E:\Rajkot`.

## Checkpoints and scope

- Before: `checkpoint-pre-infrastructure-upgrade` (`a394e0e`).
- Intermediate implementation: `checkpoint-infra-wip` (`61697af`).
- Matching camera comparisons: 11 sites below, including all five requested site categories.
- Generation is integrated with the existing city chunk builder; expanded streaming retains a local 5x5 set within the 100-chunk map.

This is an implemented infrastructure pass with outstanding acceptance gaps listed below, not a survey-grade reconstruction or certification that every road and AI route is correct.

## Implemented

- Instanced concrete/narrow/planted medians, alternating black/white curbs, shrubs and lamps; junction clearance and static collision boxes.
- Flyover concrete edge barriers, steel guardrails, supports, ramp/deck geometry, expansion markings and elevated collision geometry. Roads below remain separate.
- Old-airport runway, aprons and taxiways aligned to additional OSM geometry, markings, apron fences and four procedural parked aircraft.
- Compound boundaries, entrance gaps and roadside clearance; sidewalk/curb generation integrated with the road-clearance index.
- Junction crosswalk and stop-line placement using nearby carriageway orientation and width, incoming-lane offsets for left-hand traffic, roadside signal structures, bollards, drains, signs and visual speed breakers.
- Mapped railway ribbons, ballast, twin rails, instanced sleepers, two platform footprints, trackside fences and inferred level-crossing gate structures.
- Park/water boundary colliders and underpass retaining-wall runs split at crossing surface roads.
- Airport/railway exclusion checks for NPC spawning and route choices; pedestrian restricted-zone recovery uses the previous safe position.
- Corrected landmark footprint rotation and Rajkot Junction concourse placement.
- Existing ESC/map/modal behavior preserved and corrected; screenshot free camera is inactive unless explicitly enabled through the debug API.

Repeated details use instancing or merged geometry and existing chunk/LOD groups. Collision bodies use the existing proximity attachment system.

## Geographic evidence and inference

### Existing exports

`public/data/rajkot-grid/chunks/` contains OSM/Overture-derived roads, buildings, parks/water and POIs. `RoadData` preserves `highway`, `width`, `lanes`, `oneway`, `bridge`, `layer`, `roundabout` and centerline points. Building records preserve footprints, use/amenity and height.

The runtime export does **not** preserve comprehensive `surface`, `barrier`, cadastral parcels, gates, sidewalk/accessibility tags, turn restrictions or general landuse polygons. A road width may itself be an exporter default. Building rings are not parcel boundaries.

### Additional OSM features

`src/world/VerifiedInfraData.ts` stores locally projected OSM API v0.6 geometry fetched on 2026-12-16, using the project's origin 22.296 N, 70.792 E. “Verified” here means matched to the retrieved map feature, not independently surveyed or verified as current operating infrastructure.

Map data: © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Way references can be inspected at `https://www.openstreetmap.org/way/<id>` and retrieved at `https://api.openstreetmap.org/api/0.6/way/<id>/full`.

| Feature | OSM references |
| --- | --- |
| Old-airport runway 05/23 | 891069901 |
| Terminal / tower | 891069910 / 911843895 |
| Aprons | 891069903, 980243730, 980243734, 980243735, 980243736 |
| Main station-area railways | 226987756, 226987792, 226987793, 226987796, 226987802, 226987803 |
| Additional railways | 1177943058, 1177943059, 1177943060, 1177943064, 1252952173 |
| Platforms | 1177943054, 1177943055 |
| Station concourse building | 1082451768 |

The airport reconstructed inside this city map is **old Rajkot Airport**, not Rajkot International Airport at Hirasar. Hirasar is outside the current city footprint; this pass does not relocate it into central Rajkot.

### Generated approximations

- Opposite parallel major one-way roads provide evidence of divided carriageways. Median style, plants, curb paint and lamps are inferred. Wide two-way major-road medians are currently width/class heuristics, **not geographically verified divider locations**.
- Bridge height, ramp length, pillar spacing and barriers are generic structural approximations, not engineering drawings.
- Runway width is an assumed 45 m. The stored reported length is 1846 m, while the projected centerline spans approximately 1644 m; the rendered ribbon follows the exported points.
- Runway/taxiway markings, taxiway widths, apron fence lines and openings, aircraft positions and terminal facade are game-art approximations. They do not reproduce a real security/access plan.
- Track alignments/platform footprints are mapped; fencing and gates at computed road/rail intersections are inferred, not verified operational crossing layouts.
- Compound setbacks, gates, parking/driveways, accessibility details and furniture are procedural rather than cadastral or surveyed placement.

## Before / after evidence

Screenshots use the same free-camera poses, 1600x900 viewport and approximately 11:12 game time. NPC positions and small clock differences vary. JPEG copies are retained to keep repository size manageable.

| Site | Before | After |
| --- | --- | --- |
| Divided 150 Foot Ring Road | [Before](before/before_divided_ring150.jpg) | [After](after/after_divided_ring150.jpg) |
| Sitaram-Pandit Road (inferred median) | [Before](before/before_divided_sitaram.jpg) | [After](after/after_divided_sitaram.jpg) |
| Ambedkar Chowk flyover | [Before](before/before_flyover_ambedkar.jpg) | [After](after/after_flyover_ambedkar.jpg) |
| Old-airport overview | [Before](before/before_airport_overview.jpg) | [After](after/after_airport_overview.jpg) |
| Old-airport terminal | [Before](before/before_airport_terminal.jpg) | [After](after/after_airport_terminal.jpg) |
| Apron / runway | [Before](before/before_airport_apron_runway.jpg) | [After](after/after_airport_apron_runway.jpg) |
| Railway overview | [Before](before/before_railway_overview.jpg) | [After](after/after_railway_overview.jpg) |
| Railway crossing | [Before](before/before_railway_crossing.jpg) | [After](after/after_railway_crossing.jpg) |
| Residential block | [Before](before/before_residential_block.jpg) | [After](after/after_residential_block.jpg) |
| Race Course junction | [Before](before/before_intersection_racecourse.jpg) | [After](after/after_intersection_racecourse.jpg) |
| Malaviya roundabout | [Before](before/before_roundabout_malaviya.jpg) | [After](after/after_roundabout_malaviya.jpg) |

Before captures used a worktree at the checkpoint plus the same debug-camera hook. The screenshots establish visual comparisons; they do not prove collision containment or exhaustive navigation correctness.

## Measured performance

Headless Chrome, Windows, ANGLE/D3D11, AMD Radeon 740M integrated GPU, 1600x900. Same capture sequence, eight samples per site at 450 ms intervals after settling. These are short development-server measurements, not deterministic benchmarks or RTX 4050 results.

| View | Chunks | FPS before → after | Draw calls before → after | Triangles before → after | Physics ms before → after |
| --- | ---: | ---: | ---: | ---: | ---: |
| Starter spawn | 4 | 25.3 → 25.5 | 1132 → 1120 | 1,217,883 → 1,490,671 | 1.93 → 2.81 |
| Race Course junction | 25 | 30.5 → 28.5 | 771 → 777 | 852,265 → 1,212,162 | 1.48 → 2.38 |
| Residential block | 25 | 28.5 → 23.5 | 853 → 921 | 969,566 → 1,282,505 | 3.61 → 12.27 |
| Airport overview | 25 | 29.5 → 27.4 | 1093 → 1161 | 912,481 → 1,199,281 | 1.32 → 1.68 |

Residential attached static colliders increased from 202 to 583; total physics bodies from 273 to 654. This is a measurable regression requiring further collision batching/profiling. Draw-call batching alone does not establish the RTX 4050 / 6 GB VRAM / 16 GB RAM target; VRAM and peak memory budgets have not been measured on that hardware.

## Checks performed

- `npm run typecheck`: passed.
- `npm run build`: passed (Vite 6.4.6).
- Eleven after-site captures: no reported console/page/network errors.
- Browser production-preview smoke test: main menu, free roam, M map toggle, ESC map close, missions/character modal close, pause → map → pause, resume and walking all produced expected state transitions. Walking after close/resume moved 3.40 m / 3.62 m.
- Expanded-map site probes reached 25 built chunks. A station-area route query returned 25 points / 802 m.
- Airport probe found zero listed drivable vehicles near the runway. Traffic count at the distant airport/station probes was also zero, so this is **not** proof that live traffic successfully avoids every restricted boundary.
- Runtime reported all 14 local vehicle GLBs loaded. These existing Mint CC0 assets are AI-generated textured meshes with opaque windows, not detailed interiors; see the vehicle attribution ledger.

## Outstanding acceptance gaps

1. Wide-road median inference still needs explicit divided-road evidence; width alone is insufficient. Pair matching is chunk-local and cannot establish every junction opening or turn restriction citywide.
2. Junction arm discovery samples four directions before aligning to the nearest carriageway; skewed/multi-arm junctions need further review. Static signal furniture is not fully synchronized with the separate dynamic traffic-signal system.
3. AI exclusion exists, but player exclusion is primarily physical fencing and is not a continuous sealed airport boundary. Full player/vehicle containment and high-speed collision tests remain outstanding.
4. NPC road-graph filtering is not a complete sidewalk navigation mesh. Wall avoidance, emergency routes and every valid intersection turn have not been exhaustively tested.
5. Park fence runs longer than 24 m currently receive a centered capped panel, leaving gaps. Continuous parcel boundaries and all public entrances are not surveyed.
6. Speed breakers are visual only. Crossing gates are static approximations, not train-controlled gates; there is no validated train timetable or crossing-control simulation.
7. Accessible crossing ramps, detailed drainage, parking and boundary continuity need additional location-specific validation. Underground road elevations and bridge joints remain simplified.
8. Geographic provenance is stored in source with feature IDs; the complete raw OSM response archive and an automatic refresh/import pipeline are not included.
9. Performance target and complete feature-regression testing remain open. Existing features passed the listed smoke checks; this is not an exhaustive gameplay test.

## Reproduction

Run `npm run dev -- --host 127.0.0.1 --port 5180` for the current tree.
The scripts in `validation/` preserve camera locations, runtime probes, UI smoke sequence and performance sampling used in this pass.
The CDP harness expects Chrome at its standard Windows installation path and uses port 9333: run captures sequentially. Example:

```powershell
node docs/infrastructure/validation/cdp.mjs http://127.0.0.1:5180/ 9000 "$env:TEMP/rajkot-validation" docs/infrastructure/validation/shots_after.js
```

For production checks, run `npm run build`, then `npm run preview -- --host 127.0.0.1 --port 5182` and point the harness at port 5182.
