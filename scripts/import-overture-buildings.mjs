/**
 * Merges real Overture Maps Rajkot building footprints (CDLA-Permissive-2.0 / ODbL)
 * into existing OpenStreetMap 10x10 km chunks (public/data/rajkot-grid/chunks/),
 * preserving all OSM roads, parks, POIs, and avoiding road/park intersections.
 *
 * Also generates public/data/rajkot-grid/city-map-overview.json containing the
 * complete 10x10 km road network (including residential/local streets), parks, water,
 * and simplified building boxes so the Full-Screen GPS Map & A* router work
 * independently of 3D chunk loading.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

const ORIGIN = { lat: 22.296, lon: 70.792 };
const METERS_PER_DEG_LAT = 110730;
const METERS_PER_DEG_LON = 111320 * Math.cos((ORIGIN.lat * Math.PI) / 180);
const CHUNK_SIZE = 1000;

const OVERTURE_NDJSON =
  'C:\\Users\\meetk\\.gemini\\antigravity\\brain\\3a30a385-616b-47b3-bc28-2939334858a2\\scratch\\rajkot_overture_buildings.ndjson';
const GRID_DIR = 'e:\\Rajkot\\public\\data\\rajkot-grid';
const CHUNKS_DIR = path.join(GRID_DIR, 'chunks');

function project(lon, lat) {
  return [
    Number(((lon - ORIGIN.lon) * METERS_PER_DEG_LON).toFixed(1)),
    Number((-(lat - ORIGIN.lat) * METERS_PER_DEG_LAT).toFixed(1)),
  ];
}

function simplifyRing(pts) {
  if (pts.length <= 3) return pts;
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const prev = out[out.length - 1];
    const cur = pts[i];
    const dx = cur[0] - prev[0];
    const dz = cur[1] - prev[1];
    if (dx * dx + dz * dz >= 0.45) out.push(cur);
  }
  if (out.length > 2) {
    const f = out[0];
    const l = out[out.length - 1];
    if (Math.hypot(f[0] - l[0], f[1] - l[1]) < 0.6) out.pop();
  }
  return out;
}

function polygonStats(ring) {
  let sx = 0,
    sz = 0,
    area2 = 0;
  let minX = Infinity,
    maxX = -Infinity,
    minZ = Infinity,
    maxZ = -Infinity;
  for (let i = 0; i < ring.length; i++) {
    const [x1, z1] = ring[i];
    const [x2, z2] = ring[(i + 1) % ring.length];
    sx += x1;
    sz += z1;
    area2 += x1 * z2 - x2 * z1;
    if (x1 < minX) minX = x1;
    if (x1 > maxX) maxX = x1;
    if (z1 < minZ) minZ = z1;
    if (z1 > maxZ) maxZ = z1;
  }
  return {
    cx: sx / ring.length,
    cz: sz / ring.length,
    area: Math.abs(area2) * 0.5,
    spanX: maxX - minX,
    spanZ: maxZ - minZ,
  };
}

function pointToSegDistSq(px, pz, ax, az, bx, bz) {
  const dx = bx - ax;
  const dz = bz - az;
  const l2 = dx * dx + dz * dz;
  if (l2 < 0.01) return (px - ax) ** 2 + (pz - az) ** 2;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2));
  return (px - (ax + t * dx)) ** 2 + (pz - (az + t * dz)) ** 2;
}

function pointInPoly(x, z, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i];
    const [xj, zj] = ring[j];
    const hit = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-9) + xi;
    if (hit) inside = !inside;
  }
  return inside;
}

function deterministicHash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function estimateKindAndHeight(b, area, nearMajorRoad, idNum) {
  if (b.height && Number.isFinite(b.height) && b.height >= 2.8 && b.height <= 120) {
    return { kind: b.class || b.subtype || 'apartments', height: Number(b.height.toFixed(1)) };
  }
  if (b.num_floors && Number.isFinite(b.num_floors) && b.num_floors >= 1 && b.num_floors <= 40) {
    return {
      kind: b.class || b.subtype || 'apartments',
      height: Number((b.num_floors * 3.3 + 1.2).toFixed(1)),
    };
  }
  const cls = (b.class || b.subtype || '').toLowerCase();
  const varRoll = (idNum % 100) / 100;

  if (cls === 'commercial' || cls === 'retail' || cls === 'office') {
    return { kind: cls, height: Number((10.5 + varRoll * 11.5).toFixed(1)) };
  }
  if (cls === 'apartments' || cls === 'residential') {
    return { kind: area > 220 ? 'apartments' : 'house', height: area > 220 ? 11.5 + varRoll * 7 : 6.2 + varRoll * 4 }
  }
  if (area > 1600) {
    return { kind: nearMajorRoad ? 'mall' : 'warehouse', height: Number((8.5 + varRoll * 6.5).toFixed(1)) };
  }
  if (nearMajorRoad && area > 170) {
    return {
      kind: varRoll > 0.45 ? 'commercial' : 'shopping_complex',
      height: Number((9.5 + varRoll * 13.0).toFixed(1)),
    };
  }
  if (area > 260) {
    return { kind: 'apartments', height: Number((9.8 + varRoll * 8.5).toFixed(1)) };
  }
  if (area > 95) {
    return { kind: varRoll > 0.72 ? 'apartments' : 'house', height: Number((5.2 + varRoll * 5.2).toFixed(1)) };
  }
  return { kind: 'house', height: Number((3.8 + varRoll * 3.0).toFixed(1)) };
}

async function main() {
  const manifest = JSON.parse(await fs.readFile(path.join(GRID_DIR, 'manifest.json'), 'utf8'));

  // 1. Load all existing chunks so we can reuse OSM building tags + check road/park clearances
  const chunkMap = new Map();
  for (const key of Object.keys(manifest.chunks)) {
    const ch = JSON.parse(await fs.readFile(path.join(CHUNKS_DIR, `${key}.json`), 'utf8'));
    chunkMap.set(key, ch);
  }

  // Build spatial grid of road segments and park polygons per chunk neighborhood
  const bucketOverture = new Map();
  for (const key of chunkMap.keys()) bucketOverture.set(key, []);

  const raw = await fs.readFile(OVERTURE_NDJSON, 'utf8');
  const lines = raw.trim().split('\n');
  let parsedCount = 0;

  for (const line of lines) {
    if (!line) continue;
    const item = JSON.parse(line);
    const geom = item.geojson;
    if (!geom) continue;
    const outer =
      geom.type === 'Polygon'
        ? geom.coordinates?.[0]
        : geom.type === 'MultiPolygon'
          ? geom.coordinates?.[0]?.[0]
          : null;
    if (!outer || outer.length < 4) continue;

    const projPts = [];
    for (let i = 0; i < outer.length - 1; i++) {
      projPts.push(project(outer[i][0], outer[i][1]));
    }
    const ring = simplifyRing(projPts);
    if (ring.length < 3) continue;

    const stats = polygonStats(ring);
    if (stats.area < 14 || stats.area > 45000) continue;

    const cx = Math.floor(stats.cx / CHUNK_SIZE);
    const cz = Math.floor(stats.cz / CHUNK_SIZE);
    const key = `c_${cx}_${cz}`;
    if (!bucketOverture.has(key)) continue;

    bucketOverture.get(key).push({ item, ring, stats });
    parsedCount++;
  }

  console.log(`Parsed ${parsedCount} valid Overture footprints across 100 Rajkot chunks.`);

  let finalBuildingTotal = 0;
  let skippedOnRoadOrPark = 0;

  const overviewRoads = [];
  const overviewAreas = [];
  const overviewBuildingRects = []; // Compact [cx, cz, hx, hz] for 10x10km GPS map display

  const seenRoadIds = new Set();
  const seenAreaIds = new Set();

  for (const [key, ch] of chunkMap.entries()) {
    // Index existing OSM building metadata by spatial position so we retain real names/amenities/heights
    const osmBldgs = ch.buildings || [];
    const osmMatched = new Set();

    // Collect roads & parks from this chunk + neighbors for boundary checks
    const localRoads = [];
    const localAreas = [];
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const nch = chunkMap.get(`c_${ch.meta.cx + dx}_${ch.meta.cz + dz}`);
        if (!nch) continue;
        localRoads.push(...(nch.roads || []));
        localAreas.push(...(nch.areas || []));
      }
    }

    const candidates = bucketOverture.get(key) || [];
    const mergedBuildings = [];

    for (const c of candidates) {
      const { item, ring, stats } = c;

      // Skip footprints inside parks, playgrounds, cricket grounds, or water bodies
      let insideArea = false;
      for (const area of localAreas) {
        if (area.ring.length >= 3 && pointInPoly(stats.cx, stats.cz, area.ring)) {
          insideArea = true;
          break;
        }
      }
      if (insideArea) {
        skippedOnRoadOrPark++;
        continue;
      }

      // Skip footprints overlapping road carriageways & check if adjacent to major commercial road
      let onRoad = false;
      let nearMajorRoad = false;
      const halfApprox = Math.min(8, Math.max(stats.spanX, stats.spanZ) * 0.28);

      for (const r of localRoads) {
        if (r.highway === 'footway' || r.highway === 'path') continue;
        const clearDist = r.width * 0.5 + 1.2;
        const pts = r.points;
        for (let i = 0; i < pts.length - 1; i++) {
          const d2 = pointToSegDistSq(stats.cx, stats.cz, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
          if (d2 < (clearDist + halfApprox * 0.35) ** 2) {
            onRoad = true;
            break;
          }
          if (
            !nearMajorRoad &&
            (r.highway === 'trunk' || r.highway === 'primary' || r.highway === 'secondary') &&
            d2 < 34 * 34
          ) {
            nearMajorRoad = true;
          }
        }
        if (onRoad) break;
      }
      if (onRoad) {
        skippedOnRoadOrPark++;
        continue;
      }

      // Match any pre-existing OSM building within 12m to preserve exact OSM height/name/amenity
      let matchedOsm = null;
      for (let idx = 0; idx < osmBldgs.length; idx++) {
        if (osmMatched.has(idx)) continue;
        const ob = osmBldgs[idx];
        const ost = polygonStats(ob.ring);
        if (Math.hypot(ost.cx - stats.cx, ost.cz - stats.cz) < 12) {
          matchedOsm = ob;
          osmMatched.add(idx);
          break;
        }
      }

      const idNum = matchedOsm ? matchedOsm.id : deterministicHash(item.id);
      const est = estimateKindAndHeight(item, stats.area, nearMajorRoad, idNum);

      const finalBldg = {
        id: idNum,
        name: matchedOsm?.name || item.name || '',
        kind: matchedOsm?.kind && matchedOsm.kind !== 'yes' ? matchedOsm.kind : est.kind,
        amenity: matchedOsm?.amenity || '',
        height: matchedOsm ? Math.max(matchedOsm.height, est.height * 0.85) : est.height,
        minHeight: matchedOsm?.minHeight || 0,
        ring,
      };
      mergedBuildings.push(finalBldg);
      overviewBuildingRects.push([
        Math.round(stats.cx),
        Math.round(stats.cz),
        Math.max(2, Math.round(stats.spanX * 0.5)),
        Math.max(2, Math.round(stats.spanZ * 0.5)),
      ]);
    }

    // Preserve any unmatched existing OSM landmark buildings too
    for (let idx = 0; idx < osmBldgs.length; idx++) {
      if (!osmMatched.has(idx)) {
        const ob = osmBldgs[idx];
        mergedBuildings.push(ob);
        const ost = polygonStats(ob.ring);
        overviewBuildingRects.push([
          Math.round(ost.cx),
          Math.round(ost.cz),
          Math.max(2, Math.round(ost.spanX * 0.5)),
          Math.max(2, Math.round(ost.spanZ * 0.5)),
        ]);
      }
    }

    ch.buildings = mergedBuildings;
    ch.meta.counts.buildings = mergedBuildings.length;
    ch.meta.attribution =
      'Map Data © OpenStreetMap contributors (ODbL 1.0) & Overture Maps Foundation (CDLA-Permissive-2.0)';
    finalBuildingTotal += mergedBuildings.length;

    await fs.writeFile(path.join(CHUNKS_DIR, `${key}.json`), JSON.stringify(ch));

    if (manifest.chunks[key]) {
      manifest.chunks[key].counts.buildings = mergedBuildings.length;
    }

    // Collect overview network for chunk-independent Full-Screen GPS Map
    for (const r of ch.roads || []) {
      if (seenRoadIds.has(r.id) || r.points.length < 2) continue;
      seenRoadIds.add(r.id);
      overviewRoads.push({
        id: r.id,
        name: r.name,
        highway: r.highway,
        width: r.width,
        oneway: r.oneway,
        bridge: r.bridge,
        roundabout: r.roundabout,
        points: r.points.map(([x, z]) => [Math.round(x), Math.round(z)]),
      });
    }
    for (const a of ch.areas || []) {
      if (seenAreaIds.has(a.id) || a.ring.length < 3) continue;
      seenAreaIds.add(a.id);
      overviewAreas.push({
        id: a.id,
        kind: a.kind,
        ring: a.ring.map(([x, z]) => [Math.round(x), Math.round(z)]),
      });
    }
  }

  manifest.attribution =
    'Map Data © OpenStreetMap contributors (ODbL 1.0) & Overture Maps Foundation (CDLA-Permissive-2.0)';
  await fs.writeFile(path.join(GRID_DIR, 'manifest.json'), JSON.stringify(manifest));

  const overview = {
    roads: overviewRoads,
    areas: overviewAreas,
    buildings: overviewBuildingRects,
  };
  await fs.writeFile(path.join(GRID_DIR, 'city-map-overview.json'), JSON.stringify(overview));

  console.log({
    finalBuildingTotal,
    skippedOnRoadOrPark,
    overviewRoads: overviewRoads.length,
    overviewAreas: overviewAreas.length,
    overviewBuildings: overviewBuildingRects.length,
    raceCourseCount: chunkMap.get('c_-1_-1')?.buildings.length,
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
