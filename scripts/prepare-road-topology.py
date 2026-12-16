"""Preserve OSM node identity/structure tags and stage an explicit underpass pilot.

Elevations are clearance-based estimates, never layer multiplied by a height.
The pilot is Kalawad Road Underpass; all source structure metadata is inventoried.
"""
import collections
import heapq
import json
import math
from pathlib import Path
from shapely.geometry import LineString, mapping, box
from shapely import constrained_delaunay_triangles
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parents[1]
elements = json.loads((ROOT/"data-sources/osm-current.json").read_text(encoding="utf-8"))["elements"]
nodes = {e["id"]:e for e in elements if e["type"]=="node"}
ways = {e["id"]:e for e in elements if e["type"]=="way"}
scale = 111320*math.cos(math.radians(22.296))
def point(n):
    return [round((n["lon"]-70.792)*scale,3),round(-(n["lat"]-22.296)*110730,3)]
roads = []
grid = ROOT/"public/data/rajkot-grid"
for p in (grid/"chunks").glob("*.json"):
    ch = json.loads(p.read_text())
    for r in ch["roads"]:
        w = ways.get(r["id"])
        if not w or any(n not in nodes for n in w["nodes"]):
            continue
        tags = w.get("tags",{})
        r["nodeIds"] = w["nodes"]
        r["points"] = [point(nodes[n]) for n in w["nodes"]]
        r["sourceTags"] = tags
        r["tunnel"] = tags.get("tunnel","no")
        r["covered"] = tags.get("covered","no")
        r["layer"] = float(tags.get("layer",0))
        r["bridge"] = tags.get("bridge","no") not in ("no","","0")
        r["incline"] = tags.get("incline")
        r["oneway"] = tags.get("oneway") in ("yes","1","-1") or tags.get("junction")=="roundabout"
        r["onewayReverse"] = tags.get("oneway")=="-1"
        if tags.get("width"):
            try:
                r["width"] = float(tags["width"].removesuffix(" m"))
                r["widthBasis"] = "source-reported"
            except ValueError:
                r["widthBasis"] = "estimated-road-class"
        else:
            r["widthBasis"] = "estimated-road-class"
        r["chunk"] = p.stem
        roads.append(r)

pilot = [r for r in roads if r.get("sourceTags",{}).get("name")=="Kalawad Road Underpass" and r["tunnel"]=="yes"]
graph = collections.defaultdict(list)
for r in roads:
    if r["bridge"]:
        continue
    for a,b,pa,pb in zip(r["nodeIds"],r["nodeIds"][1:],r["points"],r["points"][1:]):
        d = math.dist(pa,pb)
        graph[a].append((b,d))
        graph[b].append((a,d))
dist = {}
queue = []
for r in pilot:
    for n in r["nodeIds"]:
        dist[n]=0
        heapq.heappush(queue,(0,n))
while queue:
    d,n = heapq.heappop(queue)
    if d!=dist[n]:
        continue
    for m,step in graph[n]:
        nd=d+step
        if nd<=110 and nd<dist.get(m,math.inf):
            dist[m]=nd
            heapq.heappush(queue,(nd,m))
def elevation(n):
    t = min(1,dist.get(n,110)/110)
    return round(-5.5*(1-t*t*(3-2*t)),3)

cuts = []
affected = []
for r in roads:
    if not any(n in dist for n in r["nodeIds"]) or r["bridge"]:
        continue
    # Densify edges, interpolating the distance field for smooth, bounded approaches.
    pts, ids, ys = [],[],[]
    for i in range(len(r["points"])-1):
        a,b=r["points"][i:i+2]
        na,nb=r["nodeIds"][i:i+2]
        length=math.dist(a,b)
        steps=max(1,math.ceil(length/6))
        da,db=dist.get(na,math.inf),dist.get(nb,math.inf)
        for s in range(steps):
            t=s/steps
            d=min(da+t*length,db+(1-t)*length,110)
            u=d/110
            pts.append([round(a[0]+(b[0]-a[0])*t,3),round(a[1]+(b[1]-a[1])*t,3)])
            ids.append(na if s==0 else f"way-{r['id']}-{i}-{s}")
            ys.append(round(-5.5*(1-u*u*(3-2*u))+0.04,3))
    pts.append(r["points"][-1]);ids.append(r["nodeIds"][-1]);ys.append(elevation(r["nodeIds"][-1])+0.04)
    r["points"],r["nodeIds"],r["elevations"]=pts,ids,ys
    r["elevationBasis"]="estimated-clearance-5.5m-110m-approach"
    affected.append(r["id"])
    for i in range(len(pts)-1):
        if min(ys[i:i+2]) < 0.035:
            cuts.append(LineString(pts[i:i+2]).buffer(r["width"]/2+0.65,cap_style=2,join_style=2))
terrain = unary_union(cuts)
polygons = [terrain] if terrain.geom_type=="Polygon" else list(terrain.geoms)
payload = {"roads":roads,"terrainCuts":[{"ring":list(p.exterior.coords)[:-1],"holes":[list(i.coords)[:-1] for i in p.interiors]} for p in polygons],
           "pilot":{"name":"Kalawad Road Underpass","sourceWayIds":[r["id"] for r in pilot],
                    "affectedWayIds":affected,"depthM":5.5,"approachM":110,"basis":"estimated; not surveyed"}}
(ROOT/"data-sources/road-topology.json").write_text(json.dumps(payload,separators=(",",":")))
inventory = [{"id":w["id"],"tags":w.get("tags"),"points":[point(nodes[n]) for n in w["nodes"] if n in nodes]}
             for w in ways.values() if any(k in w.get("tags",{}) for k in ("bridge","tunnel","covered","layer","incline"))]
(ROOT/"docs/geography/osm-structures.json").write_text(json.dumps(inventory,indent=2))
print(json.dumps({"roadsWithOriginalNodes":len(roads),"inventory":len(inventory),"pilot":payload["pilot"],"terrainCuts":len(polygons)},indent=2))
ground = {"boxes":[], "triangles":[], "pilot":payload["pilot"]}
for x in range(-11000,11000,1000):
    for z in range(-11000,11000,1000):
        cell=box(x,z,x+1000,z+1000)
        if not cell.intersects(terrain):
            ground["boxes"].append([x+500,z+500,500,500])
        else:
            remaining=cell.difference(terrain)
            for t in constrained_delaunay_triangles(remaining).geoms:
                ground["triangles"].append([[round(a,3),round(b,3)] for a,b in list(t.exterior.coords)[:3]])
(ROOT/"data-sources/pilot-terrain.json").write_text(json.dumps(ground,separators=(",",":")))
