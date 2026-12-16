# Rajkot 3D Open World — Geographic Accuracy & 100-Chunk Coverage Report

## 1. Executive Summary & Audit Findings

- **Projection & Bounds:** Origin `(22.296°N, 70.792°E)`, `X, Z ∈ [-5000, +5000] m` (`10 km × 10 km`, 100 chunks `c_-5_-5` .. `c_4_4`).
- **Source Datasets:** Overture Maps `2026-11-18.0` (`103,018` source building records) + current OpenStreetMap Overpass snapshot (`14,238` roads, `10,817` tag-enriched buildings, `+393` gap-supplemented OSM buildings).
- **Total City Buildings (Before -> After):** **98,359 -> 103,410** (`+5,051` buildings recovered; zero invalid polygons, 100/100 chunks populated).
- **Geometry Preserved:** `40` interior courtyard polygon holes (`b.holes`), `26` small structures `< 9 m²` retained without discarding, `4` footprints outside bounds omitted.
- **Unavailable Source Metadata (Not Render/Import Failures):** Overture `building_part` returned `0` records in this bounding box (`overture-2026-11-18.0-building_part.geojsonseq`, 0 bytes); OSM reports explicit `height` on `2` elements (`1` Overture/OSM match) and `building:levels` on `13` (`11` reconciled matches). All remaining buildings carry explicit estimated tags.
- **Production vs Localhost Baseline (`https://rajkot-ten.vercel.app`):** Prior production audit confirmed `102/102` valid HTTP 200 JSON assets (manifest, overview, 100 chunks), matching earlier deployed revision (`102/102`). This local revision updates all 100 chunks to `revision 5` (multi-level topology + class/footprint heights + manual overrides support) until deployed.

## 2. Verified vs. Estimated Properties

| Property / Layer | Verified / Source-Reported | Estimated / Inferred | Basis Tag |
|---|---:|---:|---|
| Building Footprints & Courtyard Holes | 103,410 footprints (`40` holes) | — | Overture `2026-11-18.0` + OSM |
| Building Heights (Measured vs Estimated) | `1` exact + `11` floor-derived | `103,398` footprint+class height | `provenance.height` |
| Building Roofs & Details | OSM `roof:shape` where present (`0`) | Architectural parapet/gabled/hipped/pyramidal, mumty, tanks, balconies, awnings | `roof.basis` |
| Underpasses / Tunnels (`layer < 0` / `tunnel=yes`) | `12` OSM core segments across all chunks | `-5.5 m` depth & `85 m` approach ramps (`45` approach segments), `9` terrain cuts | `estimated-clearance--5.5m-85m-approach` |
| Bridges / Flyovers (`bridge=yes` / `layer=1`) | `167` OSM ways | `+5.4 m` clearance height, concrete NJ crash barriers, hammerhead piers, expansion joints | `estimated-clearance-5.4m-L1` |
| Stacked Upper Flyover (`layer=2`, Shree Ram) | `2` OSM ways (`1314301336`, `1314301337`) | `+9.8 m` stacked clearance over L1 flyover & ground roads | `estimated-clearance-9.8m-L2` |
| Covered Passages (`covered=yes` / `building_passage`) | `5` OSM ways | Overhead `4.65 m` soffit & columns at grade | OSM tags |
| Manual Geographic Corrections | Stored separately in `/data/geography/manual-corrections.json` | Dev-only edits, GeoJSON export & live reload without dataset rebuild | `manual-dev-edit` |

## 3. Bridges, Flyovers & Underpasses Implemented

- **Underpasses & Tunnels (`12` OSM core segments -> `9` localized constrained-Delaunay terrain cutouts):**
  - OSM Way IDs: `374050014, 378258428, 547762072, 547762073, 547762075, 897521256, 897526980, 948632796, 1281392632, 1281392634, 1328708694, 1328708696` — includes `Kalawad Road Underpass` (5 ways), Amrapali/Mahila twin underpass (`1281392632`, `1281392634`), plus `374050014`, `378258428`, `897521256`, `897526980`, `948632796`.
- **Layer-1 Flyovers & Bridges (`167` segments):** Includes `Dr. B R Ambedkar Chowk Flyover`, `Nana Mava Circle Flyover` (`layer=1`), `Swami Vivekananda Flyover`, `150 Foot Ring Road Flyover`, `150Feet Ring Road Railway Flyover`, `AG Chowk Flyover`, `Bhavnagar Circle Flyover`, `Shahid Flyover`, `Jamnagar Bypass Flyover`, `Rajkot - Morbi Highway Flyover`, `Kesri Pool`, and `Victoria Pool`.
- **Layer-2 Stacked Flyover (`2` segments):** `Shree Ram Flyover` (`1314301336`, `1314301337`) elevated at `+9.8 m` over ground and L1 tiers.

## 4. Runtime Performance & Physics Verification

- **Headless Chromium Verification (`consoleErrors=0`, `pageErrors=0`, `failedRequests=0`):**
  - Dense Residential (`c_2_2`): `31 FPS`, `6939` rendered buildings across 25 active chunks, `502` draw calls.
  - Kalawad Underpass (`-725, 208`): `28 FPS`, physics surface probes `kalawadTunnel=[-5.456]`, `kalawadPortal=[-5.46]`.
  - Second Underbridge (`1281392632` at `-197.5, 1254.7`): `30 FPS`, physics surface probes `[-5.459, -5.461]`.
  - Shree Ram L2 Stacked Flyover (`-2012, 1057`): surface probes `[5.4, 0]`.
  - Landscape Mobile Viewport (`844×390` touch + mobile preset): `29 FPS` (`35.86 ms`, `405` draw calls, `4052` buildings across 4 starter chunks).
  - Multi-Level GPS Routing: Kalawad→Race Course `1215 m` (`1.5 ms`), Shree Ram→Yagnik `3284 m` (`3.6 ms`), Second Underpass corridor `512 m`.
  - `[F4]` Dev GIS Accuracy & GeoJSON Editor: `100` chunk rows loaded; live manual building add + reload tested (`{'beforeCount': 4052, 'afterAddCount': 4053, 'afterClearCount': 27467}`).

## 5. Complete Per-Chunk Building Coverage (All 100 Chunks)

| Chunk | Before | After Imported | Delta | Outcome |
|---|---:|---:|---:|---|
| `c_-1_-1` | 697 | 799 | +102 | imported:799 |
| `c_-1_-2` | 757 | 817 | +60 | imported:817 |
| `c_-1_-3` | 570 | 600 | +30 | imported:600 |
| `c_-1_-4` | 634 | 674 | +40 | imported:674 |
| `c_-1_-5` | 763 | 751 | -12 | imported:751 |
| `c_-1_0` | 1049 | 1067 | +18 | imported:1067 |
| `c_-1_1` | 1276 | 1324 | +48 | imported:1324 |
| `c_-1_2` | 1124 | 1173 | +49 | imported:1173 |
| `c_-1_3` | 1396 | 1497 | +101 | imported:1497 |
| `c_-1_4` | 1178 | 1243 | +65 | imported:1243 |
| `c_-2_-1` | 1099 | 1161 | +62 | imported:1161 |
| `c_-2_-2` | 763 | 810 | +47 | imported:810 |
| `c_-2_-3` | 999 | 1082 | +83 | imported:1082 |
| `c_-2_-4` | 641 | 677 | +36 | imported:677 |
| `c_-2_-5` | 508 | 533 | +25 | imported:533 |
| `c_-2_0` | 906 | 903 | -3 | imported:903 |
| `c_-2_1` | 1050 | 1066 | +16 | imported:1066 |
| `c_-2_2` | 669 | 696 | +27 | imported:696 |
| `c_-2_3` | 1112 | 1176 | +64 | imported:1176 |
| `c_-2_4` | 876 | 936 | +60 | imported:936 |
| `c_-3_-1` | 999 | 1047 | +48 | imported:1047 |
| `c_-3_-2` | 1680 | 1781 | +101 | imported:1781 |
| `c_-3_-3` | 903 | 974 | +71 | imported:974 |
| `c_-3_-4` | 760 | 804 | +44 | imported:804 |
| `c_-3_-5` | 854 | 891 | +37 | imported:891 |
| `c_-3_0` | 892 | 908 | +16 | imported:908 |
| `c_-3_1` | 845 | 873 | +28 | imported:873 |
| `c_-3_2` | 866 | 886 | +20 | imported:886 |
| `c_-3_3` | 506 | 529 | +23 | imported:529 |
| `c_-3_4` | 667 | 674 | +7 | imported:674 |
| `c_-4_-1` | 1253 | 1244 | -9 | imported:1244 |
| `c_-4_-2` | 1026 | 1134 | +108 | imported:1134 |
| `c_-4_-3` | 1586 | 1699 | +113 | imported:1699 |
| `c_-4_-4` | 1218 | 1311 | +93 | imported:1311 |
| `c_-4_-5` | 950 | 1019 | +69 | imported:1019 |
| `c_-4_0` | 1182 | 1211 | +29 | imported:1211 |
| `c_-4_1` | 1436 | 1439 | +3 | imported:1439 |
| `c_-4_2` | 985 | 1046 | +61 | imported:1046 |
| `c_-4_3` | 584 | 613 | +29 | imported:613 |
| `c_-4_4` | 487 | 486 | -1 | imported:486 |
| `c_-5_-1` | 1278 | 1359 | +81 | imported:1359 |
| `c_-5_-2` | 85 | 90 | +5 | imported:90 |
| `c_-5_-3` | 442 | 472 | +30 | imported:472 |
| `c_-5_-4` | 374 | 394 | +20 | imported:394 |
| `c_-5_-5` | 775 | 813 | +38 | imported:813 |
| `c_-5_0` | 462 | 483 | +21 | imported:483 |
| `c_-5_1` | 914 | 901 | -13 | imported:901 |
| `c_-5_2` | 693 | 731 | +38 | imported:731 |
| `c_-5_3` | 422 | 427 | +5 | imported:427 |
| `c_-5_4` | 272 | 279 | +7 | imported:279 |
| `c_0_-1` | 1122 | 1171 | +49 | imported:1171 |
| `c_0_-2` | 1017 | 1072 | +55 | imported:1072 |
| `c_0_-3` | 1170 | 1248 | +78 | imported:1248 |
| `c_0_-4` | 1779 | 1790 | +11 | imported:1790 |
| `c_0_-5` | 767 | 739 | -28 | imported:739 |
| `c_0_0` | 940 | 1016 | +76 | imported:1016 |
| `c_0_1` | 1058 | 1113 | +55 | imported:1113 |
| `c_0_2` | 1355 | 1403 | +48 | imported:1403 |
| `c_0_3` | 1165 | 1221 | +56 | imported:1221 |
| `c_0_4` | 1393 | 1466 | +73 | imported:1466 |
| `c_1_-1` | 1640 | 1797 | +157 | imported:1797 |
| `c_1_-2` | 1201 | 1315 | +114 | imported:1315 |
| `c_1_-3` | 1067 | 1148 | +81 | imported:1148 |
| `c_1_-4` | 288 | 285 | -3 | imported:285 |
| `c_1_-5` | 389 | 431 | +42 | imported:431 |
| `c_1_0` | 1006 | 1060 | +54 | imported:1060 |
| `c_1_1` | 1257 | 1319 | +62 | imported:1319 |
| `c_1_2` | 2925 | 2920 | -5 | imported:2920 |
| `c_1_3` | 1365 | 1438 | +73 | imported:1438 |
| `c_1_4` | 976 | 1041 | +65 | imported:1041 |
| `c_2_-1` | 1281 | 1352 | +71 | imported:1352 |
| `c_2_-2` | 1250 | 1332 | +82 | imported:1332 |
| `c_2_-3` | 603 | 639 | +36 | imported:639 |
| `c_2_-4` | 867 | 963 | +96 | imported:963 |
| `c_2_-5` | 1198 | 1173 | -25 | imported:1173 |
| `c_2_0` | 1389 | 1495 | +106 | imported:1495 |
| `c_2_1` | 1452 | 1531 | +79 | imported:1531 |
| `c_2_2` | 2389 | 2488 | +99 | imported:2488 |
| `c_2_3` | 1241 | 1377 | +136 | imported:1377 |
| `c_2_4` | 1494 | 1597 | +103 | imported:1597 |
| `c_3_-1` | 1548 | 1675 | +127 | imported:1675 |
| `c_3_-2` | 1005 | 1066 | +61 | imported:1066 |
| `c_3_-3` | 610 | 653 | +43 | imported:653 |
| `c_3_-4` | 1122 | 1207 | +85 | imported:1207 |
| `c_3_-5` | 490 | 498 | +8 | imported:498 |
| `c_3_0` | 1975 | 2143 | +168 | imported:2143 |
| `c_3_1` | 1498 | 1575 | +77 | imported:1575 |
| `c_3_2` | 1066 | 1096 | +30 | imported:1096 |
| `c_3_3` | 1062 | 1096 | +34 | imported:1096 |
| `c_3_4` | 564 | 602 | +38 | imported:602 |
| `c_4_-1` | 1322 | 1425 | +103 | imported:1425 |
| `c_4_-2` | 1807 | 1897 | +90 | imported:1897 |
| `c_4_-3` | 955 | 1023 | +68 | imported:1023 |
| `c_4_-4` | 266 | 270 | +4 | imported:270 |
| `c_4_-5` | 111 | 116 | +5 | imported:116 |
| `c_4_0` | 925 | 991 | +66 | imported:991 |
| `c_4_1` | 1124 | 1203 | +79 | imported:1203 |
| `c_4_2` | 275 | 293 | +18 | imported:293 |
| `c_4_3` | 70 | 72 | +2 | imported:72 |
| `c_4_4` | 57 | 66 | +9 | imported:66 |
