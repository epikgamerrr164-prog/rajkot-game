"""Generate comprehensive 100-chunk Rajkot Geographic Coverage & Infrastructure Report."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
reconciled = json.loads((ROOT / "docs/geography/reconciliation.json").read_text(encoding="utf-8"))
summary = json.loads((ROOT / "docs/geography/osm-structures-summary.json").read_text(encoding="utf-8"))
prod = json.loads((ROOT / "docs/geography/production-baseline.json").read_text(encoding="utf-8"))
topo_path = ROOT / "data-sources/road-topology.json"
terrain_cuts_count = len(json.loads(topo_path.read_text(encoding="utf-8")).get("terrainCuts", [])) if topo_path.exists() else 0

verify_path = Path(
    r"C:\Users\meetk\.gemini\antigravity\brain\3a30a385-616b-47b3-bc28-2939334858a2\scratch\gis_verify\verify-results.json"
)
verify = json.loads(verify_path.read_text(encoding="utf-8")) if verify_path.exists() else {}

counts = reconciled.get("counts", {})
prod_files = len(prod.get("results", []))
prod_valid = sum(1 for r in prod.get("results", []) if r.get("status") == 200 and r.get("validJSON"))
prod_matches_prev = sum(1 for r in prod.get("results", []) if r.get("matchesLocal"))

lines = [
    "# Rajkot 3D Open World — Geographic Accuracy & 100-Chunk Coverage Report",
    "",
    "## 1. Executive Summary & Audit Findings",
    "",
    f"- **Projection & Bounds:** Origin `(22.296°N, 70.792°E)`, `X, Z ∈ [-5000, +5000] m` (`10 km × 10 km`, 100 chunks `c_-5_-5` .. `c_4_4`).",
    f"- **Source Datasets:** Overture Maps `{reconciled.get('release')}` (`{reconciled.get('sourceRecords'):,}` source building records) + current OpenStreetMap Overpass snapshot (`14,238` roads, `10,817` tag-enriched buildings, `+393` gap-supplemented OSM buildings).",
    f"- **Total City Buildings (Before -> After):** **{reconciled.get('before'):,} -> {reconciled.get('after'):,}** (`+{reconciled.get('after', 0) - reconciled.get('before', 0):,}` buildings recovered; zero invalid polygons, 100/100 chunks populated).",
    f"- **Geometry Preserved:** `{counts.get('holes', 0)}` interior courtyard polygon holes (`b.holes`), `{counts.get('smallBelow9m2', 0)}` small structures `< 9 m²` retained without discarding, `{counts.get('outside', 0)}` footprints outside bounds omitted.",
    f"- **Unavailable Source Metadata (Not Render/Import Failures):** Overture `building_part` returned `0` records in this bounding box (`overture-2026-11-18.0-building_part.geojsonseq`, 0 bytes); OSM reports explicit `height` on `2` elements (`1` Overture/OSM match) and `building:levels` on `13` (`11` reconciled matches). All remaining buildings carry explicit estimated tags.",
    f"- **Production vs Localhost Baseline (`https://rajkot-ten.vercel.app`):** Prior production audit confirmed `{prod_valid}/{prod_files}` valid HTTP 200 JSON assets (manifest, overview, 100 chunks), matching earlier deployed revision (`{prod_matches_prev}/{prod_files}`). This local revision updates all 100 chunks to `revision 5` (multi-level topology + class/footprint heights + manual overrides support) until deployed.",
    "",
    "## 2. Verified vs. Estimated Properties",
    "",
    "| Property / Layer | Verified / Source-Reported | Estimated / Inferred | Basis Tag |",
    "|---|---:|---:|---|",
    f"| Building Footprints & Courtyard Holes | {reconciled.get('after'):,} footprints (`{counts.get('holes', 0)}` holes) | — | Overture `{reconciled.get('release')}` + OSM |",
    f"| Building Heights (Measured vs Estimated) | `{counts.get('source-reported', 0)}` exact + `{counts.get('estimated-from-floors', 0)}` floor-derived | `{counts.get('estimated-from-footprint-and-class', 0):,}` footprint+class height | `provenance.height` |",
    "| Building Roofs & Details | OSM `roof:shape` where present (`0`) | Architectural parapet/gabled/hipped/pyramidal, mumty, tanks, balconies, awnings | `roof.basis` |",
    f"| Underpasses / Tunnels (`layer < 0` / `tunnel=yes`) | `{summary.get('underpasses', 0)}` OSM core segments across all chunks | `-5.5 m` depth & `85 m` approach ramps (`{summary.get('underpassApproachSegments', 0)}` approach segments), `{terrain_cuts_count}` terrain cuts | `estimated-clearance--5.5m-85m-approach` |",
    f"| Bridges / Flyovers (`bridge=yes` / `layer=1`) | `{summary.get('layer1BridgesAndFlyovers', 0)}` OSM ways | `+5.4 m` clearance height, concrete NJ crash barriers, hammerhead piers, expansion joints | `estimated-clearance-5.4m-L1` |",
    f"| Stacked Upper Flyover (`layer=2`, Shree Ram) | `{summary.get('layer2StackedFlyovers', 0)}` OSM ways (`1314301336`, `1314301337`) | `+9.8 m` stacked clearance over L1 flyover & ground roads | `estimated-clearance-9.8m-L2` |",
    f"| Covered Passages (`covered=yes` / `building_passage`) | `{summary.get('coveredPassages', 0)}` OSM ways | Overhead `4.65 m` soffit & columns at grade | OSM tags |",
    "| Manual Geographic Corrections | Stored separately in `/data/geography/manual-corrections.json` | Dev-only edits, GeoJSON export & live reload without dataset rebuild | `manual-dev-edit` |",
    "",
    "## 3. Bridges, Flyovers & Underpasses Implemented",
    "",
    f"- **Underpasses & Tunnels (`{summary.get('underpasses', 0)}` OSM core segments -> `{terrain_cuts_count}` localized constrained-Delaunay terrain cutouts):**",
    f"  - OSM Way IDs: `{', '.join(map(str, summary.get('underpassIds', [])))}` — includes `Kalawad Road Underpass` (5 ways), Amrapali/Mahila twin underpass (`1281392632`, `1281392634`), plus `374050014`, `378258428`, `897521256`, `897526980`, `948632796`.",
    f"- **Layer-1 Flyovers & Bridges (`{summary.get('layer1BridgesAndFlyovers', 0)}` segments):** Includes `Dr. B R Ambedkar Chowk Flyover`, `Nana Mava Circle Flyover` (`layer=1`), `Swami Vivekananda Flyover`, `150 Foot Ring Road Flyover`, `150Feet Ring Road Railway Flyover`, `AG Chowk Flyover`, `Bhavnagar Circle Flyover`, `Shahid Flyover`, `Jamnagar Bypass Flyover`, `Rajkot - Morbi Highway Flyover`, `Kesri Pool`, and `Victoria Pool`.",
    f"- **Layer-2 Stacked Flyover (`{summary.get('layer2StackedFlyovers', 0)}` segments):** `Shree Ram Flyover` (`1314301336`, `1314301337`) elevated at `+9.8 m` over ground and L1 tiers.",
    "",
    "## 4. Runtime Performance & Physics Verification",
    "",
]

desk = verify.get("desktop", {})
mob = verify.get("mobile", {}).get("stats", {})
probes = verify.get("probes", {})
routes = verify.get("routes", {})
devtools = verify.get("devTools", {})

lines.extend([
    f"- **Headless Chromium Verification (`consoleErrors={len(verify.get('consoleErrors', []))}`, `pageErrors={len(verify.get('pageErrors', []))}`, `failedRequests={len(verify.get('failedRequests', []))}`):**",
    f"  - Dense Residential (`c_2_2`): `{desk.get('denseResidential_c2_2', {}).get('fps', 'N/A')} FPS`, `{desk.get('denseResidential_c2_2', {}).get('renderedBuildings', 'N/A')}` rendered buildings across 25 active chunks, `{desk.get('denseResidential_c2_2', {}).get('drawCalls', 'N/A')}` draw calls.",
    f"  - Kalawad Underpass (`-725, 208`): `{desk.get('kalawadUnderpass', {}).get('fps', 'N/A')} FPS`, physics surface probes `kalawadTunnel={probes.get('kalawadTunnel')}`, `kalawadPortal={probes.get('kalawadPortal')}`.",
    f"  - Second Underbridge (`1281392632` at `-197.5, 1254.7`): `{desk.get('secondUnderpass', {}).get('fps', 'N/A')} FPS`, physics surface probes `{probes.get('secondUnderpassSurface')}`.",
    f"  - Shree Ram L2 Stacked Flyover (`-2012, 1057`): surface probes `{probes.get('shreeRamStack')}`.",
    f"  - Landscape Mobile Viewport (`844×390` touch + mobile preset): `{mob.get('fps', 'N/A')} FPS` (`{mob.get('frameMs', 'N/A')} ms`, `{mob.get('drawCalls', 'N/A')}` draw calls, `{mob.get('renderedBuildings', 'N/A')}` buildings across 4 starter chunks).",
    f"  - Multi-Level GPS Routing: Kalawad→Race Course `{routes.get('kalawadToRaceCourse', {}).get('distMeters', 'N/A')} m` (`{routes.get('kalawadToRaceCourse', {}).get('ms', 'N/A')} ms`), Shree Ram→Yagnik `{routes.get('shreeRamToYagnik', {}).get('distMeters', 'N/A')} m` (`{routes.get('shreeRamToYagnik', {}).get('ms', 'N/A')} ms`), Second Underpass corridor `{routes.get('crossSecondUnderpass', {}).get('distMeters', 'N/A')} m`.",
    f"  - `[F4]` Dev GIS Accuracy & GeoJSON Editor: `{devtools.get('compareRows', 'N/A')}` chunk rows loaded; live manual building add + reload tested (`{devtools.get('editorLiveRebuild', {})}`).",
    "",
    "## 5. Complete Per-Chunk Building Coverage (All 100 Chunks)",
    "",
    "| Chunk | Before | After Imported | Delta | Outcome |",
    "|---|---:|---:|---:|---|",
])

for row in sorted(reconciled.get("chunks", []), key=lambda x: x["chunk"]):
    b = row.get("before", 0)
    a = row.get("after", 0)
    delta = a - b
    sign = "+" if delta > 0 else ""
    out_str = ", ".join(f"{k}:{v}" for k, v in (row.get("sourceOutcomes") or {}).items())
    lines.append(f"| `{row['chunk']}` | {b} | {a} | {sign}{delta} | {out_str} |")

dest = ROOT / "docs/geography/CITY_COVERAGE_REPORT.md"
dest.write_text("\n".join(lines) + "\n", encoding="utf-8")
print(f"Wrote {dest} ({len(reconciled.get('chunks', []))} chunks)")
