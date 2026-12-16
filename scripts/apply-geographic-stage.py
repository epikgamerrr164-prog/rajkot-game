"""Promote a validated stage; --all otherwise promotes only the dense pilot."""
import argparse
import json
from pathlib import Path

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser()
parser.add_argument("--all",action="store_true")
args=parser.parse_args()
grid=root/"public/data/rajkot-grid"
manifest=json.loads((grid/"manifest.json").read_text())
topology=json.loads((root/"data-sources/road-topology.json").read_text())
roads={r["id"]:{k:v for k,v in r.items() if k!="chunk"} for r in topology["roads"]}
overview=json.loads((grid/"city-map-overview.json").read_text())
overview["roads"]=[roads.get(r["id"],r) for r in overview["roads"]]
rects=[]
for key in manifest["chunks"]:
    p=grid/"chunks"/(key+".json")
    ch=json.loads(p.read_text())
    if args.all or key=="c_2_2":
        staged=json.loads((root/"data-sources/reconciled"/(key+".json")).read_text(encoding="utf-8"))
        ch["buildings"]=staged["buildings"]
        # Preserve existing landmark replacement hooks where OSM geometry matched.
        for b in ch["buildings"]:
            osm_id=(b.get("provenance",{}).get("osmMatch") or "").split("/")[-1]
            if osm_id.isdigit() and int(osm_id) in {1009993623,1192158114,1082451768,475590831,1840408778,891069910}:
                b["id"]=int(osm_id)
        ch["meta"]["counts"]["buildings"]=len(ch["buildings"])
    ch["roads"]=[roads.get(r["id"],r) for r in ch["roads"]]
    ch["meta"]["dataRevision"]=5 if args.all else 4
    manifest["chunks"][key]["counts"]=ch["meta"]["counts"]
    for b in ch["buildings"]:
        xs,zs=zip(*b["ring"])
        rects.append([(min(xs)+max(xs))/2,(min(zs)+max(zs))/2,(max(xs)-min(xs))/2,(max(zs)-min(zs))/2])
    p.write_text(json.dumps(ch,separators=(",",":")),encoding="utf-8")
manifest["dataRevision"]=5 if args.all else 4
manifest["attribution"]="© OpenStreetMap contributors; Overture Maps Foundation and source contributors. See /data/geography/NOTICE.md"
overview["buildings"]=rects
overview["generatedFromRevision"]=manifest["dataRevision"]
(grid/"manifest.json").write_text(json.dumps(manifest,separators=(",",":")))
(grid/"city-map-overview.json").write_text(json.dumps(overview,separators=(",",":")))
geo=root/"public/data/geography"
geo.mkdir(exist_ok=True)
(geo/"terrain.json").write_bytes((root/"data-sources/pilot-terrain.json").read_bytes())
(geo/"coverage.json").write_bytes((root/"docs/geography/reconciliation.json").read_bytes())
print(f"Promoted {'100 chunks' if args.all else 'c_2_2'}; all road metadata and pilot terrain; revision {manifest['dataRevision']}")
