"""Build city-wide multi-level road elevation profiles and underpass terrain cuts.

Handles ALL OSM bridge, layer>=1, layer=2 (3-level stack), tunnel/layer<0 underpasses,
and covered passages across the 100-chunk Rajkot grid. Elevations are strictly
clearance-based estimates (+5.4m L1 flyover, +9.8m L2 flyover, -5.5m underpass) —
never layer multiplied blindly by an arbitrary constant.
"""
import collections
import heapq
import json
import math
from pathlib import Path
from shapely.geometry import LineString, box
from shapely import constrained_delaunay_triangles
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parents[1]
elements = json.loads((ROOT / "data-sources/osm-current.json").read_text(encoding="utf-8"))["elements"]
nodes = {e["id"]: e for e in elements if e["type"] == "node"}
ways = {e["id"]: e for e in elements if e["type"] == "way"}

scale = 111320 * math.cos(math.radians(22.296))


def point(n):
    return [round((n["lon"] - 70.792) * scale, 3), round(-(n["lat"] - 22.296) * 110730, 3)]


roads = []
grid = ROOT / "public/data/rajkot-grid"
for p in sorted((grid / "chunks").glob("*.json")):
    ch = json.loads(p.read_text(encoding="utf-8"))
    for r in ch["roads"]:
        w = ways.get(r["id"])
        if not w or any(n not in nodes for n in w["nodes"]):
            continue
        tags = w.get("tags", {})
        r["nodeIds"] = w["nodes"]
        r["points"] = [point(nodes[n]) for n in w["nodes"]]
        r["sourceTags"] = tags
        r["tunnel"] = tags.get("tunnel", "no")
        r["covered"] = tags.get("covered", "no")
        r["layer"] = float(tags.get("layer", 0))
        r["bridge"] = tags.get("bridge", "no") not in ("no", "", "0")
        r["incline"] = tags.get("incline")
        r["oneway"] = tags.get("oneway") in ("yes", "1", "-1") or tags.get("junction") == "roundabout"
        r["onewayReverse"] = tags.get("oneway") == "-1"
        if tags.get("width"):
            try:
                r["width"] = float(str(tags["width"]).removesuffix(" m"))
                r["widthBasis"] = "source-reported"
            except ValueError:
                r["widthBasis"] = "estimated-road-class"
        else:
            r["widthBasis"] = "estimated-road-class"
        r["chunk"] = p.stem
        roads.append(r)

# Identify all depressed underpasses / tunnels & elevated bridges / flyovers
underpass_ways = [
    r for r in roads
    if r["tunnel"] == "yes" or (r["layer"] < 0 and r["tunnel"] != "building_passage")
]
covered_ways = [
    r for r in roads
    if (r["covered"] == "yes" or r["tunnel"] == "building_passage") and r["layer"] >= 0
]
l2_flyover_ways = [r for r in roads if r["layer"] >= 2 and not r["tunnel"] == "yes"]
l1_flyover_ways = [r for r in roads if (r["bridge"] or r["layer"] >= 1) and r["layer"] < 2]

# Build ground-road connectivity graph for smooth approach ramps
ground_graph = collections.defaultdict(list)
node_degree = collections.Counter()
for r in roads:
    if r["bridge"] or r["layer"] >= 1 or r["tunnel"] == "yes" or r["layer"] < 0:
        continue
    if r.get("highway") in ("footway", "path", "cycleway", "steps"):
        continue
    for a, b, pa, pb in zip(r["nodeIds"], r["nodeIds"][1:], r["points"], r["points"][1:]):
        d = math.dist(pa, pb)
        ground_graph[a].append((b, d, pa, pb))
        ground_graph[b].append((a, d, pb, pa))
        node_degree[a] += 1
        node_degree[b] += 1


def compute_ramp_field(seed_ways, max_dist):
    dist = {}
    queue = []
    seed_nodes = set()
    for r in seed_ways:
        for n in r["nodeIds"]:
            seed_nodes.add(n)
            dist[n] = 0.0
            heapq.heappush(queue, (0.0, n, None, None))
    while queue:
        d, n, px, pz = heapq.heappop(queue)
        if d != dist.get(n):
            continue
        for m, step, p_from, p_to in ground_graph[n]:
            # Stop ramp propagation if hitting a perpendicular side-street junction
            if n not in seed_nodes and node_degree[n] >= 3 and px is not None:
                ux, uz = px, pz
                vx, vz = p_to[0] - p_from[0], p_to[1] - p_from[1]
                norm = math.hypot(ux, uz) * math.hypot(vx, vz)
                if norm > 1e-6 and abs((ux * vx + uz * vz) / norm) < 0.72:
                    continue
            nd = d + step
            if nd <= max_dist and nd < dist.get(m, math.inf):
                dist[m] = nd
                dir_x = p_to[0] - p_from[0]
                dir_z = p_to[1] - p_from[1]
                heapq.heappush(queue, (nd, m, dir_x, dir_z))
    return dist


UNDERPASS_APPROACH_M = 85.0
UNDERPASS_DEPTH_M = 5.5
FLYOVER_L1_H = 5.4
FLYOVER_L2_H = 9.8
BRIDGE_APPROACH_M = 48.0

underpass_dist = compute_ramp_field(underpass_ways, UNDERPASS_APPROACH_M)
# Elevated bridge ramp approaches only walk ground ways inline at bridge terminals (never crossing beneath)
elevated_terminal_seeds = []
elevated_way_nodes = collections.Counter()
for r in l1_flyover_ways + l2_flyover_ways:
    elevated_way_nodes[r["nodeIds"][0]] += 1
    elevated_way_nodes[r["nodeIds"][-1]] += 1

# Track endpoint nodes of bridges/flyovers that meet ground (degree==1 in elevated ways)
flyover_ground_ramps = compute_ramp_field(
    [r for r in (l1_flyover_ways + l2_flyover_ways)],
    BRIDGE_APPROACH_M,
)

# Determine elevated node sets
l2_nodes = {n for r in l2_flyover_ways for n in r["nodeIds"]}
l1_nodes = {n for r in l1_flyover_ways for n in r["nodeIds"]} - l2_nodes
elev_connected_count = collections.Counter()
for r in l1_flyover_ways + l2_flyover_ways:
    if len(r["nodeIds"]) >= 2:
        elev_connected_count[r["nodeIds"][0]] += 1
        elev_connected_count[r["nodeIds"][-1]] += 1


def smoothstep_down(d, max_d, depth):
    t = min(1.0, max(0.0, d / max_d))
    return round(-depth * (1.0 - t * t * (3.0 - 2.0 * t)) + 0.04, 3)


def smoothstep_up(d, max_d, height):
    t = min(1.0, max(0.0, d / max_d))
    return round(0.05 + height * (1.0 - t * t * (3.0 - 2.0 * t)), 3)


cuts = []
affected_underpasses = []
affected_flyovers = []

for r in roads:
    is_underpass_core = r in underpass_ways
    is_l2 = r in l2_flyover_ways
    is_l1 = r in l1_flyover_ways
    is_ground_underpass_ramp = (not is_l1 and not is_l2 and not is_underpass_core
                                and any(n in underpass_dist for n in r["nodeIds"]))
    # Ground-approach ramp adjacent to an elevated bridge terminus
    is_ground_bridge_ramp = (
        not is_l1 and not is_l2 and not is_underpass_core and not is_ground_underpass_ramp
        and any(elev_connected_count.get(n, 0) == 1 and n in flyover_ground_ramps for n in r["nodeIds"])
        and r.get("highway") in ("trunk", "primary", "secondary", "trunk_link", "primary_link", "secondary_link")
    )

    if is_underpass_core or is_ground_underpass_ramp:
        pts, ids, ys = [], [], []
        for i in range(len(r["points"]) - 1):
            a, b = r["points"][i:i + 2]
            na, nb = r["nodeIds"][i:i + 2]
            length = math.dist(a, b)
            steps = max(1, math.ceil(length / 6.0))
            da = 0.0 if is_underpass_core else underpass_dist.get(na, math.inf)
            db = 0.0 if is_underpass_core else underpass_dist.get(nb, math.inf)
            for s in range(steps):
                t = s / steps
                d = min(da + t * length, db + (1.0 - t) * length, UNDERPASS_APPROACH_M)
                pts.append([round(a[0] + (b[0] - a[0]) * t, 3), round(a[1] + (b[1] - a[1]) * t, 3)])
                ids.append(na if s == 0 else f"way-{r['id']}-{i}-{s}")
                ys.append(smoothstep_down(d, UNDERPASS_APPROACH_M, UNDERPASS_DEPTH_M))
        pts.append(r["points"][-1])
        ids.append(r["nodeIds"][-1])
        d_last = 0.0 if is_underpass_core else underpass_dist.get(r["nodeIds"][-1], UNDERPASS_APPROACH_M)
        ys.append(smoothstep_down(d_last, UNDERPASS_APPROACH_M, UNDERPASS_DEPTH_M))
        r["points"], r["nodeIds"], r["elevations"] = pts, ids, ys
        r["elevationBasis"] = f"estimated-clearance--{UNDERPASS_DEPTH_M}m-{int(UNDERPASS_APPROACH_M)}m-approach"
        affected_underpasses.append(r["id"])
        for i in range(len(pts) - 1):
            if min(ys[i], ys[i + 1]) < -0.15:
                cuts.append(LineString(pts[i:i + 2]).buffer(r["width"] * 0.5 + 0.7, cap_style=2, join_style=2))

    elif is_l2 or is_l1:
        target_h = FLYOVER_L2_H if is_l2 else FLYOVER_L1_H
        pts = r["points"]
        nids = r["nodeIds"]
        cum = [0.0]
        for i in range(1, len(pts)):
            cum.append(cum[-1] + math.dist(pts[i - 1], pts[i]))
        tot = max(1e-3, cum[-1])
        start_shared = elev_connected_count.get(nids[0], 0) > 1 or nids[0] in l2_nodes
        end_shared = elev_connected_count.get(nids[-1], 0) > 1 or nids[-1] in l2_nodes
        # Short ramps taper smoothly inside the span if unshared with ground approach
        ramp = min(36.0, tot * 0.35)
        ys = []
        for i in range(len(pts)):
            ts = 1.0 if (start_shared or is_ground_bridge_ramp or tot <= 18) else min(1.0, cum[i] / ramp)
            te = 1.0 if (end_shared or tot <= 18) else min(1.0, (tot - cum[i]) / ramp)
            # If endpoint has a ground continuation road adjacent (handled smoothly at ground end if shared), keep raised
            u = min(ts, te)
            smooth_u = u * u * (3.0 - 2.0 * u)
            ys.append(round(0.05 + smooth_u * (target_h - 0.05), 3))
        r["elevations"] = ys
        r["elevationBasis"] = f"estimated-clearance-{target_h}m-{'L2' if is_l2 else 'L1'}"
        affected_flyovers.append(r["id"])

terrain = unary_union(cuts) if cuts else box(-1, -1, 1, 1)
polygons = [] if not cuts else ([terrain] if terrain.geom_type == "Polygon" else list(terrain.geoms))

structures_summary = {
    "underpasses": len(underpass_ways),
    "underpassApproachSegments": len(affected_underpasses) - len(underpass_ways),
    "coveredPassages": len(covered_ways),
    "layer1BridgesAndFlyovers": len(l1_flyover_ways),
    "layer2StackedFlyovers": len(l2_flyover_ways),
    "underpassIds": sorted({r["id"] for r in underpass_ways}),
    "layer2Ids": sorted({r["id"] for r in l2_flyover_ways}),
}

payload = {
    "roads": roads,
    "terrainCuts": [{"ring": list(p.exterior.coords)[:-1], "holes": [list(i.coords)[:-1] for i in p.interiors]} for p in polygons],
    "structuresSummary": structures_summary,
    "pilot": {
        "name": "All City Underbridges & Multi-Level Flyovers",
        "sourceWayIds": sorted({r["id"] for r in underpass_ways}),
        "affectedWayIds": affected_underpasses,
        "depthM": UNDERPASS_DEPTH_M,
        "approachM": UNDERPASS_APPROACH_M,
        "basis": "estimated clearance-based depth & ramp geometry; not ground-surveyed",
    },
}
(ROOT / "data-sources/road-topology.json").write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")

inventory = [
    {"id": w["id"], "tags": w.get("tags"), "points": [point(nodes[n]) for n in w["nodes"] if n in nodes]}
    for w in ways.values()
    if any(k in w.get("tags", {}) for k in ("bridge", "tunnel", "covered", "layer", "incline"))
]
(ROOT / "docs/geography/osm-structures.json").write_text(json.dumps(inventory, indent=2), encoding="utf-8")
(ROOT / "docs/geography/osm-structures-summary.json").write_text(json.dumps(structures_summary, indent=2), encoding="utf-8")

ground = {"boxes": [], "triangles": [], "structuresSummary": structures_summary, "pilot": payload["pilot"]}
for x in range(-11000, 11000, 1000):
    for z in range(-11000, 11000, 1000):
        cell = box(x, z, x + 1000, z + 1000)
        if not cuts or not cell.intersects(terrain):
            ground["boxes"].append([x + 500, z + 500, 500, 500])
        else:
            remaining = cell.difference(terrain)
            for t in constrained_delaunay_triangles(remaining).geoms:
                ground["triangles"].append([[round(a, 3), round(b, 3)] for a, b in list(t.exterior.coords)[:3]])

(ROOT / "data-sources/pilot-terrain.json").write_text(json.dumps(ground, separators=(",", ":")), encoding="utf-8")
print(json.dumps({"roadsProcessed": len(roads), "terrainCuts": len(polygons), "terrainTriangles": len(ground["triangles"]), **structures_summary}, indent=2))
