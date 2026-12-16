"""Reproducible baseline audit. Static eligibility is NOT a rendered-frame count."""
import collections
import hashlib
import json
import math
from pathlib import Path
from shapely.geometry import Polygon, shape
from shapely.ops import transform

ROOT = Path(__file__).resolve().parents[1]
GRID = ROOT / "public/data/rajkot-grid"
OUT = ROOT / "docs/geography"
OUT.mkdir(parents=True, exist_ok=True)
manifest = json.loads((GRID / "manifest.json").read_text())
scale = 111320 * math.cos(math.radians(22.296))
def project(x, y, z=None):
    return ((x - 70.792) * scale, -(y - 22.296) * 110730)

sources = list((ROOT / "data-sources").glob("*-building.geojsonseq"))
legacy = Path(r"C:\Users\meetk\.gemini\antigravity\brain\3a30a385-616b-47b3-bc28-2939334858a2\scratch\rajkot_overture_buildings.ndjson")
source_counts = collections.Counter()
source_small = collections.Counter()
source_invalid = 0
source_bounds = [180, 90, -180, -90]
if legacy.exists():
    for line in legacy.open(encoding="utf-8"):
        row = json.loads(line)
        geom = shape(row["geojson"])
        bounds = geom.bounds
        source_bounds = [min(source_bounds[0], bounds[0]), min(source_bounds[1], bounds[1]),
                         max(source_bounds[2], bounds[2]), max(source_bounds[3], bounds[3])]
        local = transform(project, geom)
        for p in ([local] if local.geom_type == "Polygon" else local.geoms):
            if not p.is_valid:
                source_invalid += 1
            # Reproduce old importer's vertex-mean assignment, excluding closing vertex.
            coords = list(p.exterior.coords)[:-1]
            x = sum(v[0] for v in coords) / len(coords)
            z = sum(v[1] for v in coords) / len(coords)
            key = f"c_{math.floor(x/1000)}_{math.floor(z/1000)}"
            source_counts[key] += 1
            source_small[key] += p.area < 9

ids = collections.defaultdict(list)
geometries = collections.defaultdict(list)
rows = []
structures = []
missing = []
for key in manifest["chunks"]:
    path = GRID / "chunks" / (key + ".json")
    if not path.exists():
        missing.append(key)
        continue
    chunk = json.loads(path.read_text())
    invalid = outside = holes = small = 0
    for b in chunk["buildings"]:
        ids[b["id"]].append(key)
        poly = Polygon(b["ring"], b.get("holes", []))
        invalid += not poly.is_valid or poly.is_empty
        small += poly.area < 9
        holes += len(b.get("holes", []))
        cx, cz = chunk["meta"]["cx"], chunk["meta"]["cz"]
        outside += not Polygon([(cx*1000,cz*1000),((cx+1)*1000,cz*1000),
                                ((cx+1)*1000,(cz+1)*1000),(cx*1000,(cz+1)*1000)]).intersects(poly)
        geometries[poly.normalize().wkb_hex].append([key,b["id"]])
    for r in chunk["roads"]:
        if r.get("bridge") or r.get("layer") or r.get("tunnel"):
            structures.append({"chunk": key, **r})
    rows.append({"chunk": key, "legacySourceParts": source_counts[key] if legacy.exists() else None,
                 "legacySourceBelow9m2": source_small[key], "imported": len(chunk["buildings"]),
                 "manifestCount": manifest["chunks"][key]["counts"]["buildings"],
                 "invalidGeometry": invalid, "outsideOwnerChunk": outside,
                 "holesPreserved": holes, "importedBelow9m2": small,
                 "roads": len(chunk["roads"]), "renderedFrameCount": None})
report = {"checkpoint": "checkpoint-pre-geographic-accuracy", "projection": {"origin": manifest["origin"],
          "metersPerDegreeLongitude": scale, "metersPerDegreeLatitude": 110730, "northIsNegativeZ": True},
          "requestedBBox": [70.792-5000/scale,22.296-5000/110730,70.792+5000/scale,22.296+5000/110730],
          "legacySource": {"available": legacy.exists(), "bounds": source_bounds,
                           "invalidPolygons": source_invalid, "parts": sum(source_counts.values()),
                           "partsOutsideGrid": sum(v for k,v in source_counts.items() if k not in manifest["chunks"])},
          "chunks": rows, "missingFiles": missing,
          "duplicateIds": {str(k):v for k,v in ids.items() if len(v)>1},
          "duplicateGeometry": [v for v in geometries.values() if len(v)>1],
          "totals": {"chunks": len(rows), "buildings": sum(r["imported"] for r in rows),
                     "roadRecordsWithStructureTags": len(structures)},
          "runtimeCounts": "Unavailable in static audit; requires loaded-chunk render telemetry."}
(OUT / "baseline.json").write_text(json.dumps(report, indent=2))
(OUT / "baseline-structures.json").write_text(json.dumps(structures, indent=2))
header = list(rows[0])
(OUT / "baseline-chunks.csv").write_text(",".join(header)+"\n"+"\n".join(",".join(str(r[h]) for h in header) for r in rows))
print(json.dumps({k:report[k] for k in ["totals","legacySource","missingFiles"]},indent=2))
