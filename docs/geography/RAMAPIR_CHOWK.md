# Ramapir Chowk reconstruction

## Location and identification

| Item | Value | Source |
|---|---|---|
| Junction | 150 Feet Ring Road roundabout, west Rajkot | OSM trunk roundabout way `374201277` |
| Local coordinates | `(-2493.5, -1681.5)` m | OSM geometry, project origin `22.296N, 70.792E` |
| Latitude / longitude | `22.31119, 70.76779` | Converted with the project projection |
| Chunk | `c_-3_-2` | 1 km grid |
| "Ramapir Chowk" listing pin | `22.3116268, 70.7662539` (~150 m west of the roundabout) | Google Maps, used only to identify the place |

The junction was identified as Ramapir Chowk by the project owner using Google
Maps. Google Maps was used only to locate the named place; **no Google geometry,
imagery or attributes were copied**. Every coordinate and road in the game comes
from OpenStreetMap (ODbL 1.0) or Overture Maps (CDLA-Permissive-2.0).

At this roundabout the OSM data has a 13 m-wide trunk roundabout joining the
dual-carriageway ring road (`374201279`, `374237107`, `1315841402`,
`1315841403`) with a dense residential street grid. The ring centreline radius is
about 13 m, so the clear inner carriageway edge is about 6.5 m.

## What changed

1. **Honest naming.** `MapLoader.findNearestRoadInfo()` used to return the
   invented label `Rajkot Circle` for *every* unnamed roundabout. In
   `c_-3_-2` it now resolves this roundabout as `Ramapir Chowk`, and other
   unnamed roundabouts are labelled `Unnamed Roundabout` instead of a fake place
   name. The existing OSM-verified Nanavati Chowk keeps its name.
2. **Landmark entry.** `Ramapir Chowk` was added to `LandmarkCatalog.ts` with the
   OSM roundabout coordinates so it appears in the GPS landmark directory and
   discovery system.
3. **Civic island.** `LandmarkBuilder.buildRamapirChowkArea()` adds a 3.05 m
   radius planted island with a sandstone plinth, lamp, bollards, trees and two
   bilingual `RAMAPIR CHOWK / રામાપીર ચોક` sign boards. Cross-rotated box
   colliders approximate the circle (max corner radius 2.84 m inside the 3.05 m
   island), following the existing Nanavati implementation.
4. **Corner aprons.** Up to four 5.4 x 5.4 m paved corners with kerbs, a bench,
   tree and bollard are placed at 24 / 27 / 30 m only when they are clear of
   every mapped carriageway **and** every building bounding box in the chunk.
   Otherwise they are skipped.
5. **No duplicate island.** `InfrastructureBuilder` skips its generic roundabout
   island for this centre, as it already did for Nanavati Chowk.

## What was deliberately not done

- **No buildings were invented.** The chunk keeps its source-derived building
  set (1,781 buildings in the coverage report). No fake shops or houses were
  placed in empty areas.
- **No unverified facilities.** Google's listing mentions a nearby fire station
  and Meldi Ma Mandir, but no geometry for them could be retrieved (Overpass
  returned 502/504 timeouts), so they were not added.
- **No new flyover or underpass here.** The chowk is at grade in the OSM data.
  The existing multi-level work (underbridges, flyovers) is unchanged.

## Estimated versus verified

| Feature | Status |
|---|---|
| Roundabout, connecting roads, road widths, buildings | Source-derived (OSM / Overture) |
| Junction name "Ramapir Chowk" | Owner-identified from Google Maps; not an OSM name |
| Island design, lamp, signs, benches, trees, aprons | Procedural artistic recreation, **not surveyed** |
| Island and apron sizes | Engineered to stay clear of source road widths; not the real chowk dimensions |

## Verification

- `npm run typecheck` and `npm run build` pass. Final bundle: `index-CQhZWi0e.js`.
- In the local production preview the HUD resolves the location as
  `Ramapir Chowk`; chunk `c_-3_-2` loads with the 25-chunk expanded neighbourhood.
- No console errors or uncaught exceptions were reported.
- Physics surface probes at the junction return the ground plane (`0 m`) on all
  four ring-road sides, and route queries pass through the roundabout ring
  (`ringS` 42 m, `ringN` 39 m, east approach 53 m).
- Route queries showed large detours on some approach directions (west crossing
  408 m, north approach 892 m, south approach 763 m for 40-120 m straight-line
  distances). This appears to be one-way / graph connectivity behaviour that
  predates this change; it was **not** fixed and should be reviewed separately.
- The in-app browser reported very low FPS while 25 chunks were being built and
  the page was paused, so no performance claim is made here. Earlier desktop CDP
  runs of the full build reported 28-54 FPS depending on the view.

Screenshots: `screenshots/ramapir-aerial.jpeg` and
`screenshots/ramapir-street.jpeg`.
