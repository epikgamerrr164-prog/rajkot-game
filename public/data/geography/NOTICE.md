# Rajkot 3D Open World — Geographic Data Attribution & Provenance Notice

The 10 km × 10 km geographic map (`X, Z ∈ [-5000, +5000] m`, origin `22.296°N, 70.792°E`) combines open geographic datasets with documented clearance-based and architectural estimations.

## Source Datasets & Licenses

1. **Overture Maps Foundation (`release 2026-11-18.0`, Buildings Theme)**
   - Attribution: © Overture Maps Foundation and contributing data partners.
   - License: Community Data License Agreement – Permissive, Version 2.0 (CDLA-Permissive-2.0) / ODbL where derived from OpenStreetMap.
   - Scope: 103,018 source building records covering the 10 km × 10 km Rajkot grid (`overture-2026-11-18.0-building.geojsonseq`). Note: Overture `building_part` returned 0 records in this bounding box (`overture-2026-11-18.0-building_part.geojsonseq`, 0 bytes).

2. **OpenStreetMap Contributors (Overpass / OSM Snapshot)**
   - Attribution: © OpenStreetMap contributors (`osm-current.json`).
   - License: Open Database License (ODbL-1.0).
   - Scope: Road networks, intersections (`osmNodeId`), speed/width/class metadata, bridge/tunnel/covered/layer structure tags, parks, water bodies, railway corridors, and building tag enrichment / gap supplementation (+393 footprints without duplicate overlap).

## Verified vs. Estimated Properties

- **Source-Reported:** Footprint polygons & interior courtyard holes, road centerlines, OSM node connectivity (`nodeIds`), named landmarks, explicit `height` (2 OSM buildings / 1 reconciled report match before enrichment) and `building:levels` (13 OSM elements).
- **Estimated / Inferred (Explicitly Tagged):**
  - Missing building heights & floor counts are estimated deterministically from footprint area and building class (`provenance.height = "estimated-from-footprint-and-class"`).
  - Default roof styles (`flat`, `gabled`, `hipped`, `pyramidal`) are marked `roof.basis = "estimated-from-class"` unless `roof:shape` is reported.
  - Multi-level vertical clearances (`+5.4 m` L1 bridges/flyovers, `+9.8 m` L2 stacked flyover spans such as Shree Ram Flyover, `-5.5 m` underpasses/tunnels) are clearance-based engineering approximations, never unverified field surveys.
  - Manual developer overrides live separately in `/data/geography/manual-corrections.json` and never overwrite raw source files.
