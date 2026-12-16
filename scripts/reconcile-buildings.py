"""Stage a provenance-preserving building rebuild. No estimated-road-width vetoes.

Requires shapely. Output remains separate from runtime chunks until --apply.
OSM enrichment is matched by polygon overlap, never centroid proximity alone.
"""
import argparse
import collections
import hashlib
import json
import math
from pathlib import Path
from shapely.geometry import Polygon, shape, box
from shapely.ops import transform, polygonize, unary_union
from shapely.strtree import STRtree

ROOT = Path(__file__).resolve().parents[1]
GRID = ROOT / "public/data/rajkot-grid"
OUT = ROOT / "data-sources/reconciled"
OUT.mkdir(exist_ok=True)
args = argparse.ArgumentParser()
args.add_argument("--apply", action="store_true")
args.add_argument("--chunk")
args = args.parse_args()
manifest = json.loads((GRID / "manifest.json").read_text())
scale = 111320 * math.cos(math.radians(22.296))
def project(x, y, z=None):
    return ((x-70.792)*scale, -(y-22.296)*110730)
def ring(coords):
    return [[round(x,3),round(y,3)] for x,y in list(coords)[:-1]]
def num(value):
    try:
        text = str(value).strip()
        return float(text.removesuffix(" m")) if "'" not in text and "ft" not in text else None
    except (ValueError,TypeError):
        return None
def stable_id(value):
    # 48 bits, exactly representable in JavaScript; negative namespace avoids OSM IDs.
    return -int(hashlib.sha256(value.encode()).hexdigest()[:12],16)

osm_path = ROOT / "data-sources/osm-current.json"
osm = json.loads(osm_path.read_text(encoding="utf-8"))["elements"] if osm_path.exists() else []
nodes = {e["id"]:e for e in osm if e["type"]=="node"}
ways = {e["id"]:e for e in osm if e["type"]=="way"}
osm_polys, osm_props = [], []
osm_errors = []
for e in osm:
    tags = e.get("tags",{})
    if not (tags.get("building") or tags.get("building:part")):
        continue
    try:
        if e["type"]=="way":
            ns = e["nodes"]
            if ns[0]!=ns[-1]:
                raise ValueError("open building way")
            geom = Polygon([(nodes[n]["lon"],nodes[n]["lat"]) for n in ns])
        elif e["type"]=="relation":
            from shapely.geometry import LineString
            lines = {"outer":[], "inner":[]}
            for m in e.get("members",[]):
                if m["type"]!="way" or m.get("role","outer") not in ("","outer","inner"):
                    continue
                w = ways[m["ref"]]
                lines[m.get("role") or "outer"].append(LineString([(nodes[n]["lon"],nodes[n]["lat"]) for n in w["nodes"]]))
            outer = unary_union(list(polygonize(unary_union(lines["outer"]))))
            inner = unary_union(list(polygonize(unary_union(lines["inner"]))))
            geom = outer.difference(inner)
        else:
            continue
        geom = transform(project,geom)
        for p in ([geom] if geom.geom_type=="Polygon" else geom.geoms):
            if not p.is_valid or p.is_empty:
                raise ValueError("invalid polygon")
            osm_polys.append(p)
            osm_props.append({"id":e["id"],"sourceId":f"osm:{e['type']}/{e['id']}", "tags":tags})
    except (KeyError,ValueError) as exc:
        osm_errors.append({"id":e["id"],"reason":str(exc)})
tree = STRtree(osm_polys)
matched_osm = set()
buckets = {k:[] for k in manifest["chunks"]}
ledger = {k:[] for k in buckets}
counts = collections.Counter()
seen = {}
source = sorted((ROOT / "data-sources").glob("*-building.geojsonseq"))[-1]
release = source.name.removeprefix("overture-").removesuffix("-building.geojsonseq")
city = box(-5000,-5000,5000,5000)

def accept(poly, props, source_id, part, enrichment=None):
    point = poly.representative_point()
    # Full boundary footprints retained, assigned once using an in-city interior point.
    if not city.intersects(poly):
        counts["outside"]+=1
        return
    if not city.covers(point):
        point = poly.intersection(city).representative_point()
    key = f"c_{min(4,max(-5,math.floor(point.x/1000)))}_{min(4,max(-5,math.floor(point.y/1000)))}"
    if not poly.is_valid or poly.area<=0:
        ledger[key].append({"sourceId":source_id,"status":"invalid","part":part})
        counts["invalid"]+=1
        return
    sig = poly.normalize().wkb_hex
    if sig in seen:
        ledger[key].append({"sourceId":source_id,"status":"duplicate-geometry","duplicateOf":seen[sig]})
        counts["duplicate"]+=1
        return
    seen[sig] = source_id
    tags = (enrichment or {}).get("tags",{})
    h = num(tags.get("height")) or num(props.get("height"))
    floors = num(tags.get("building:levels")) or num(props.get("num_floors"))
    height_basis = "source-reported" if h and h>0 else "estimated-from-floors" if floors and floors>0 else "estimated-default"
    kind = tags.get("building") or props.get("class") or props.get("subtype") or "yes"
    uid = f"{source_id}:{part}"
    landmark_ids = {1009993623,1192158114,1082451768,475590831,1840408778,891069910}
    building_id = enrichment["id"] if enrichment and enrichment["id"] in landmark_ids else stable_id(uid)
    if not h or h<=0:
        if floors and floors>0:
            h = floors*3.3
        else:
            area = poly.area
            hv = abs(building_id) % 100
            height_basis = "estimated-from-footprint-and-class"
            if kind in ("shed", "garage", "garages", "roof", "hut", "kiosk") or area < 20:
                h = 3.1 + (hv % 8) * 0.1
                floors = 1
            elif kind in ("industrial", "warehouse", "manufacture"):
                h = 7.6 + (hv % 12) * 0.2
                floors = 2
            elif kind in ("apartments", "commercial", "retail", "hotel", "office", "hospital", "mall") or area > 240:
                floors = 3 + (hv % 3) + (1 if area > 520 else 0)
                h = floors * 3.35 + (hv % 5) * 0.18
            elif kind in ("school", "college", "university", "public", "civic", "temple", "place_of_worship"):
                floors = 2 + (hv % 2)
                h = floors * 3.6 + 0.8
            elif area >= 95:
                floors = 2 + (1 if (hv % 3 == 0) else 0)
                h = floors * 3.25 + (hv % 4) * 0.2
            else:
                floors = 1 + (1 if (area > 45 and hv % 2 == 0) else 0)
                h = 3.6 + (floors - 1) * 3.0 + (hv % 5) * 0.22
    minimum = num(tags.get("min_height")) or num(props.get("min_height")) or 0
    raw_roof = tags.get("roof:shape") or props.get("roof_shape")
    if raw_roof:
        roof_shape = raw_roof
        roof_basis = "source-reported"
    else:
        roof_basis = "estimated-from-class"
        if kind in ("temple", "place_of_worship"):
            roof_shape = "pyramidal"
        elif (kind in ("house", "residential", "detached", "school", "college", "yes") and poly.area < 160 and abs(building_id) % 5 == 0):
            roof_shape = "hipped" if poly.area > 70 else "gabled"
        else:
            roof_shape = "flat"
    roof_h = num(tags.get("roof:height")) or num(props.get("roof_height")) or (1.15 if roof_shape in ("gabled", "hipped", "pyramidal") else 0)
    b = {"id":building_id,"sourceId":source_id,"sourcePart":part,"name":tags.get("name") or (props.get("names") or {}).get("primary",""),
         "kind":kind,"amenity":tags.get("amenity",""),"height":round(max(h,minimum+0.1),2),
         "minHeight":minimum,"ring":ring(poly.exterior.coords),
         "holes":[ring(i.coords) for i in poly.interiors],
         "provenance":{"geometry":source_id,"release":release if source_id.startswith("overture:") else "osm-current",
                       "height":height_basis,"classification":"source-reported" if kind!="yes" else "estimated-default",
                       "sources":props.get("sources",[]),"osmMatch":(enrichment or {}).get("sourceId")},
         "roof":{"shape":roof_shape,"basis":roof_basis,"height":round(roof_h, 2)},
         "floors":floors}
    if tags.get("building:part"):
        b["buildingPart"] = True
    buckets[key].append(b)
    ledger[key].append({"sourceId":source_id,"part":part,"status":"imported","id":b["id"]})
    counts[height_basis]+=1
    counts["holes"]+=len(b["holes"])
    counts["smallBelow9m2"]+=poly.area<9

for line in source.open(encoding="utf-8"):
    f = json.loads(line.lstrip("\x1e"))
    geom = transform(project,shape(f["geometry"]))
    for i,p in enumerate([geom] if geom.geom_type=="Polygon" else geom.geoms):
        enrichment = None
        best = 0
        if p.is_valid:
            for j in tree.query(p):
                q = osm_polys[j]
                intersection = p.intersection(q).area
                iou = intersection / max(1e-9,p.union(q).area)
                # Avoid combining adjacent homes or a building part with its parent.
                if iou > 0.65 and iou > best and not osm_props[j]["tags"].get("building:part"):
                    enrichment = osm_props[j]
                    best = iou
                    matched_osm.add(int(j))
        accept(p,f["properties"],"overture:"+f["id"],i,enrichment)

# Supplement OSM only where no substantial overlap exists. Parts are retained as
# source evidence but not overlaid on whole-building mass without a parent model.
all_polys = [Polygon(b["ring"],b["holes"]) for bs in buckets.values() for b in bs]
combined_tree = STRtree(all_polys)
for i,(p,props) in enumerate(zip(osm_polys,osm_props)):
    if i in matched_osm:
        counts["osmEnriched"]+=1
        continue
    if props["tags"].get("building:part"):
        counts["osmPartsPendingParentReconciliation"]+=1
        continue
    overlaps = any(p.intersection(all_polys[j]).area/max(1e-9,min(p.area,all_polys[j].area))>0.5 for j in combined_tree.query(p))
    if overlaps:
        counts["osmOverlapNotAdded"]+=1
        continue
    accept(p,{},props["sourceId"],i,props)
    counts["osmSupplemented"]+=1

report = {"release":release,"sourceRecords":sum(1 for _ in source.open()),"osmAvailable":bool(osm),
          "counts":dict(counts),"osmErrors":osm_errors,"chunks":[],
          "note":"Source-reported is not field-verified. Classification and height defaults are explicitly estimates."}
overview = json.loads((GRID / "city-map-overview.json").read_text())
baseline_path = ROOT / "docs/geography/baseline.json"
baseline_counts = {}
if baseline_path.exists():
    b_doc = json.loads(baseline_path.read_text(encoding="utf-8"))
    baseline_counts = {c["chunk"]: c["imported"] for c in b_doc.get("chunks", [])}
rects = []
for key,bs in buckets.items():
    ch = json.loads((GRID / "chunks" / (key+".json")).read_text())
    report["chunks"].append({"chunk":key,"before":baseline_counts.get(key, len(ch["buildings"])),"after":len(bs),
                            "sourceOutcomes":dict(collections.Counter(x["status"] for x in ledger[key]))})
    ch["buildings"] = bs
    ch["meta"]["counts"]["buildings"] = len(bs)
    ch["meta"]["dataRevision"] = 4
    ch["meta"]["attribution"] = "© OpenStreetMap contributors; Overture Maps and its named source contributors. ODbL-1.0; see geographic provenance."
    (OUT / (key+".json")).write_text(json.dumps(ch,separators=(",",":")),encoding="utf-8")
    (OUT / (key+".ledger.json")).write_text(json.dumps(ledger[key],separators=(",",":")))
    for b in bs:
        xs,zs = zip(*b["ring"])
        rects.append([(min(xs)+max(xs))/2,(min(zs)+max(zs))/2,(max(xs)-min(xs))/2,(max(zs)-min(zs))/2])
    if args.apply and (not args.chunk or args.chunk==key):
        (GRID / "chunks" / (key+".json")).write_bytes((OUT / (key+".json")).read_bytes())
        manifest["chunks"][key]["counts"]["buildings"]=len(bs)
report["before"] = sum(r["before"] for r in report["chunks"])
report["after"] = sum(r["after"] for r in report["chunks"])
(ROOT / "docs/geography/reconciliation.json").write_text(json.dumps(report,indent=2))
if args.apply:
    manifest["dataRevision"] = 4
    (GRID / "manifest.json").write_text(json.dumps(manifest,separators=(",",":")))
    if not args.chunk:
        overview["buildings"]=rects
        overview["generatedFromRevision"]=4
        (GRID / "city-map-overview.json").write_text(json.dumps(overview,separators=(",",":")))
print(json.dumps({k:v for k,v in report.items() if k not in ["chunks","osmErrors"]},indent=2))
