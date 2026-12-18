# Gandhigram home and Nanavati approach

Pre-environment checkpoint: `2b703e0`. The study rectangle (x −2520…−1930,
z −1420…−880, in game metres) covers housing around the home and its approach
to the arterial. It is not a surveyed neighborhood boundary. Previously
selected houses outside the rectangle remain in the scene.

## What the data supports

Counting unique building IDs by mean ring vertex across the checked-in
`public/data/rajkot-grid/chunks` gives **464 source footprints** in the
rectangle. All 464 have `kind: yes`, `classification: estimated-default` and
`height: estimated-from-footprint-and-class`. Footprints are source geometry;
storeys, roof treatment, residential materials and balcony placement are
representations. No building-by-building use or elevation survey is available.

The licensed POI dataset includes Sterling Hospital (OSM node 6975854565)
and Wings IVF Speciality Hospital (node 7862473708). Both are available to
the full map; the minimap now uses hospital POIs for its medical markers.
An Overpass name query found a way named `gandhigram` (1581853619), which
does not establish a district boundary. Nominatim returned Rajkot West Taluka.
Google satellite imagery at 22.30517 N, 70.77125 E was a visual reference;
no street names, road alignments or assets were copied from it.

## Implementation and comparison

Four old footprint suppression entries were removed; the home and entrance
exclusion, replaced-landmark exclusion, and road-strip and open-area tests
still apply. Compact multistorey blocks can receive batched balcony geometry.
Roof caps and tanks already existed before this pass. No road links or
elevations changed.

![Before](screenshots/gandhigram-core-before.jpg)
![After](screenshots/gandhigram-core-after.jpg)

Production preview, Free Roam, camera (−2320,115,−1370) toward
(−2140,0,−1130), player near (−2210,−1225). Four local high-detail chunks:

| Owner chunk | Before | After |
|---|---:|---:|
| c_-3_-2 | 78 | 202 |
| c_-3_-1 | 77 | 87 |
| c_-2_-2 | 19 | 36 |
| c_-2_-1 | 1 | 1 |
| **Total** | **175** | **326** |

These are rendered counts including the old home radius, not the number of
source records in the rectangle. Home road entry (−2148,−1031) returned
ground only; GPS to (−2430,−1200) returned 14 points / 473 m. Neither test
establishes that every lane or pedestrian route is clear.

At a 1051×770 CSS viewport, the settled overview averaged 37.0 animation
frames/s over four seconds on High and 88.2 on Mobile Low in desktop
Chromium. A High streaming sample immediately after teleporting was 11 FPS.
These measurements preceded the minimap marker change. They are not 1080p
RTX 4050 or physical Redmi measurements.

## Outstanding evidence and validation

No user-supplied street photos, surveyed boundary, pole/vendor inventory,
verified service-road changes or local facade survey were available. Building
use, signs, gate openings and street furniture cannot be verified per address.
Neighborhood-wide pedestrian exclusion, driven lane checks, physical-device
performance, and integration with the wider district remain unverified.
