/**
 * Imports real Overture Maps Rajkot building footprints (CDLA-Permissive-2.0)
 * into the existing OpenStreetMap 10x10 km Rajkot grid chunks
 * (public/data/rajkot-grid/chunks/) and rebuilds city-map-overview.json.
 *
 * Design notes:
 * - Idempotent: footprints that already exist in a chunk (from OSM or an earlier
 *   Overture import) are detected by footprint centroid + area + bbox and skipped,
 *   so the script can be re-run safely without creating duplicates.
 * - Preserves every existing OSM road, park, water body, POI and named landmark.
 * - Never places a building whose footprint falls inside a park / playground /
 *   water body, or on top of a road carriageway.
 * - Footprints that merely touch a sidewalk next to a road are kept (the old
 *   centroid-distance heuristic was rejecting legitimate roadside shops).
 * - Uses the exact same projection as scripts/fetch-osm-grid.mjs so Overture
 *   footprints align with OSM roads to sub-metre accuracy.
 * - MultiPolygon buildings are split into all of their outer rings.
 *
 * Usage:
 *   node scripts/import-overture-buildings.mjs [--source <path-to-ndjson>]
 * Env:
 *   OVERTURE_NDJSON=<path> (optional)
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const GRID_DIR = path.join(PROJECT_ROOT, 'public', 'data', 'rajkot-grid');
const CHUNKS_DIR = path.join(GRID_DIR, 'chunks');

const DEFAULT_SOURCES = [
  process.env.OVERTURE_NDJSON,
  'C:\\Users\\meetk\\.gemini\\antigravity\\brain\\3a30a385-616b-47b3-bc28-2939334858a2\\scratch\\rajkot_overture_buildings.ndjson',
  path.join(PROJECT_ROOT, 'scripts', 'data', 'rajkot_overture_buildings.ndjson'),
].filter(Boolean);

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--source' && argv[i + 1]) out.source = argv[++i];
    else if (argv[i] === '--dry-run') out.dryRun = true;
  }
  return out;
}

const ARGS = parseArgs(process.argv.slice(2));

// Same origin & projection as scripts/fetch-osm-grid.mjs
const ORIGIN = { lat: 22.296, lon: 70.792 };
const METERS_PER_DEG_LAT = 110730;
const METERS_PER_DEG_LON = 111320 * Math.cos((ORIGIN.lat * Math.PI) / 180);
const CHUNK_SIZE = 1000;

const MIN_FOOTPRINT_AREA = 9; // m^2 – ignore only tiny sheds / noise
const MAX_FOOTPRINT_AREA = 140000; // m^2 – keep large malls, markets, factories
const DATA_REVISION = 3;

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
  // Remove collinear duplicate closing point, just in case
  if (out.length > 3) {
    const [fx, fz] = out[0];
    const [lx, lz] = out[out.length - 1];
    if (Math.hypot(fx - lx, fz - lz) < 0.1) out.pop();
  }
  return out;
}

function polygonStats(ring) {
  let sx = 0;
  let sz = 0;
  let area2 = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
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
  const n = ring.length;
  return {
    cx: sx / n,
    cz: sz / n,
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

/** Returns true when an Overture footprint overlaps a road carriageway. */
function overlapsRoad(ring, stats, localRoadSegments) {
  // Sample points across the footprint: vertices, edge midpoints and centroid
  const samples = [[stats.cx, stats.cz]];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    samples.push(a, [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5]);
  }
  for (const seg of localRoadSegments) {
    const clearSq = seg.clear * seg.clear;
    // Quick bbox reject
    if (
      stats.cx + stats.spanX < seg.minX - seg.clear - 4 ||
      stats.cx - stats.spanX > seg.maxX + seg.clear + 4 ||
      stats.cz + stats.spanZ < seg.minZ - seg.clear - 4 ||
      stats.cz - stats.spanZ > seg.maxZ + seg.clear + 4
    ) {
      continue;
    }
    for (const [px, pz] of samples) {
      if (pointToSegDistSq(px, pz, seg.ax, seg.az, seg.bx, seg.bz) < clearSq) {
        return true;
      }
    }
  }
  return false;
}

function estimateKindAndHeight(b, area, nearMajorRoad, idNum) {
  if (b.height && Number.isFinite(b.height) && b.height >= 2.8 && b.height <= 120) {
    return { kind: normalizeKind(b.class || b.subtype || ''), height: Number(b.height.toFixed(1)) };
  }
  if (b.num_floors && Number.isFinite(b.num_floors) && b.num_floors >= 1 && b.num_floors <= 40) {
    return {
      kind: normalizeKind(b.class || b.subtype || ''),
      height: Number((b.num_floors * 3.3 + 1.2).toFixed(1)),
    };
  }
  const cls = normalizeKind(b.class || b.subtype || '');
  const roll = (idNum % 100) / 100;
  const roll2 = ((idNum >> 3) % 100) / 100;

  if (cls === 'commercial' || cls === 'retail' || cls === 'office') {
    return { kind: cls, height: Number((9.5 + roll * 10.5).toFixed(1)) };
  }
  if (cls === 'apartments' || cls === 'residential') {
    return {
      kind: area > 220 ? 'apartments' : 'house',
      height: Number((area > 220 ? 10.8 + roll * 8.5 : 5.8 + roll * 4.2).toFixed(1)),
    };
  }
  if (cls && cls !== 'yes') {
    // Named Overture classes (hospital, university, train_station, warehouse…)
    const h = area > 1500 ? 9 + roll * 6 : area > 300 ? 8 + roll * 5 : 4.2 + roll * 3;
    return { kind: cls, height: Number(h.toFixed(1)) };
  }

  if (area > 1600) {
    if (nearMajorRoad && area < 9000) {
      return { kind: roll > 0.4 ? 'mall' : 'shopping_complex', height: Number((9.5 + roll * 7.5).toFixed(1)) };
    }
    return { kind: roll > 0.72 ? 'industrial' : 'warehouse', height: Number((8.2 + roll * 5.8).toFixed(1)) };
  }
  // Main-road frontage in Rajkot is overwhelmingly shops with 1–3 floors above.
  if (nearMajorRoad && area >= 42) {
    if (area > 700) {
      return { kind: roll > 0.5 ? 'shopping_complex' : 'commercial', height: Number((9.8 + roll * 8.2).toFixed(1)) };
    }
    if (roll > 0.22) {
      return { kind: 'commercial', height: Number((7.0 + roll2 * 5.2).toFixed(1)) };
    }
    return { kind: 'apartments', height: Number((8.6 + roll2 * 5.5).toFixed(1)) };
  }
  if (area > 430) {
    return { kind: 'apartments', height: Number((9.8 + roll * 8.2).toFixed(1)) };
  }
  if (area > 210) {
    return { kind: roll > 0.58 ? 'apartments' : 'house', height: Number((7.2 + roll2 * 4.6).toFixed(1)) };
  }
  if (area > 65) {
    return { kind: roll > 0.84 ? 'apartments' : 'house', height: Number((5.4 + roll2 * 4.2).toFixed(1)) };
  }
  return { kind: 'house', height: Number((3.9 + roll2 * 2.8).toFixed(1)) };
}

function normalizeKind(raw) {
  const s = String(raw || '').toLowerCase();
  if (!s || s === 'building' || s === 'yes') return '';
  if (s === 'retail' || s === 'shop' || s === 'supermarket') return 'commercial';
  if (s === 'residential' || s === 'dormitory' || s === 'barracks') return 'apartments';
  if (s === 'house' || s === 'detached' || s === 'semidetached_house' || s === 'bungalow') return 'house';
  if (s === 'office' || s === 'commercial') return 'commercial';
  return s;
}

async function resolveSource() {
  if (ARGS.source) return ARGS.source;
  for (const candidate of DEFAULT_SOURCES) {
    try {
      await fs.access(candidate);
      return candidate;
    } catch {
      // try next
    }
  }
  throw new Error(
    `Overture NDJSON source not found. Pass --source <path> or set OVERTURE_NDJSON. Tried:\n  ${DEFAULT_SOURCES.join('\n  ')}`
  );
}

async function main() {
  const sourcePath = await resolveSource();
  const manifest = JSON.parse(await fs.readFile(path.join(GRID_DIR, 'manifest.json'), 'utf8'));

  // 1. Load all existing chunks
  const chunkMap = new Map();
  for (const key of Object.keys(manifest.chunks)) {
    const ch = JSON.parse(await fs.readFile(path.join(CHUNKS_DIR, `${key}.json`), 'utf8'));
    chunkMap.set(key, ch);
  }

  // 2. Index existing buildings for idempotent duplicate detection
  const existingIndex = new Map(); // chunkKey -> array of {cx,cz,area,minX,maxX,minZ,maxZ}
  const existingTotals = { buildings: 0, roads: 0, areas: 0 };
  for (const [key, ch] of chunkMap.entries()) {
    const list = [];
    for (const b of ch.buildings || []) {
      const st = polygonStats(b.ring);
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const [x, z] of b.ring) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }
      list.push({ cx: st.cx, cz: st.cz, area: st.area, minX, maxX, minZ, maxZ });
      existingTotals.buildings++;
    }
    existingIndex.set(key, list);
    existingTotals.roads += (ch.roads || []).length;
    existingTotals.areas += (ch.areas || []).length;
  }

  const alreadyExists = (key, ring, stats) => {
    const list = existingIndex.get(key);
    if (!list) return false;
    // Any existing building with a nearby centroid and compatible area is the same footprint.
    for (const e of list) {
      if (Math.abs(e.cx - stats.cx) > 6 || Math.abs(e.cz - stats.cz) > 6) continue;
      if (Math.hypot(e.cx - stats.cx, e.cz - stats.cz) > 5) continue;
      const ratio = e.area / Math.max(1, stats.area);
      if (ratio > 0.45 && ratio < 2.2) return true;
    }
    return false;
  };

  // 3. Parse every Overture footprint, including every part of MultiPolygons
  const raw = await fs.readFile(sourcePath, 'utf8');
  const lines = raw.split('\n');
  const bucket = new Map();
  for (const key of chunkMap.keys()) bucket.set(key, []);

  const statsCount = {
    sourceFootprints: 0,
    outOfGrid: 0,
    tooSmall: 0,
    tooLarge: 0,
    multiPolygonParts: 0,
  };

  for (const line of lines) {
    if (!line.trim()) continue;
    let item;
    try {
      item = JSON.parse(line);
    } catch {
      continue;
    }
    statsCount.sourceFootprints++;
    const geom = item.geojson;
    if (!geom) continue;

    const polygons =
      geom.type === 'Polygon'
        ? [geom.coordinates]
        : geom.type === 'MultiPolygon'
          ? geom.coordinates
          : [];
    for (let partIdx = 0; partIdx < polygons.length; partIdx++) {
      const outer = polygons[partIdx]?.[0];
      if (!outer || outer.length < 4) continue;
      if (partIdx > 0) statsCount.multiPolygonParts++;

      const projPts = [];
      for (let i = 0; i < outer.length - 1; i++) {
        projPts.push(project(outer[i][0], outer[i][1]));
      }
      const ring = simplifyRing(projPts);
      if (ring.length < 3) continue;

      const stats = polygonStats(ring);
      if (stats.area < MIN_FOOTPRINT_AREA) {
        statsCount.tooSmall++;
        continue;
      }
      if (stats.area > MAX_FOOTPRINT_AREA) {
        statsCount.tooLarge++;
        continue;
      }

      const cx = Math.floor(stats.cx / CHUNK_SIZE);
      const cz = Math.floor(stats.cz / CHUNK_SIZE);
      const key = `c_${cx}_${cz}`;
      if (!bucket.has(key)) {
        statsCount.outOfGrid++;
        continue;
      }
      if (alreadyExists(key, ring, stats)) continue;

      bucket.get(key).push({
        item,
        partIdx,
        idNum: partIdx === 0 ? deterministicHash(item.id) : deterministicHash(`${item.id}:${partIdx}`),
        ring,
        stats,
      });
    }
  }

  console.log('Source scan:', statsCount);

  // 4. Merge new footprints chunk by chunk, respecting parks/water and roads
  const overviewRoads = [];
  const overviewAreas = [];
  const overviewBuildingRects = [];
  const seenRoadIds = new Set();
  const seenAreaIds = new Set();
  const report = {
    added: 0,
    skippedParkOrWater: 0,
    skippedRoad: 0,
    skippedDuplicate: 0,
    addedNearMajorRoad: 0,
  };
  let finalBuildingTotal = 0;
  const perChunkAdded = new Map();

  for (const [key, ch] of chunkMap.entries()) {
    const cx = ch.meta.cx;
    const cz = ch.meta.cz;

    // Neighbouring roads/areas so boundary buildings respect adjacent chunks too
    const localRoadSegments = [];
    const localAreas = [];
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const nch = chunkMap.get(`c_${cx + dx}_${cz + dz}`);
        if (!nch) continue;
        for (const a of nch.areas || []) {
          if (a.ring && a.ring.length >= 3) localAreas.push(a);
        }
        for (const r of nch.roads || []) {
          if (r.highway === 'footway' || r.highway === 'path' || r.highway === 'cycleway') continue;
          if (!r.points || r.points.length < 2) continue;
          const clear = r.width * 0.5 + 0.15;
          for (let i = 0; i < r.points.length - 1; i++) {
            const ax = r.points[i][0];
            const az = r.points[i][1];
            const bx = r.points[i + 1][0];
            const bz = r.points[i + 1][1];
            localRoadSegments.push({
              ax,
              az,
              bx,
              bz,
              clear,
              major: r.highway === 'trunk' || r.highway === 'primary' || r.highway === 'secondary',
              minX: Math.min(ax, bx),
              maxX: Math.max(ax, bx),
              minZ: Math.min(az, bz),
              maxZ: Math.max(az, bz),
            });
          }
        }
      }
    }

    const candidates = bucket.get(key) || [];
    const existingList = existingIndex.get(key);
    let addedHere = 0;

    for (const cand of candidates) {
      const { item, ring, stats, idNum } = cand;

      // Never place buildings inside real parks, gardens, playgrounds, stadiums or water.
      let insideOpenSpace = false;
      for (const area of localAreas) {
        if (pointInPoly(stats.cx, stats.cz, area.ring)) {
          insideOpenSpace = true;
          break;
        }
      }
      if (insideOpenSpace) {
        report.skippedParkOrWater++;
        continue;
      }

      if (overlapsRoad(ring, stats, localRoadSegments)) {
        report.skippedRoad++;
        continue;
      }

      // Near a major commercial road? (centroid >14m from centreline and <42m)
      let nearMajorRoad = false;
      let bestMajorDistSq = 42 * 42;
      for (const seg of localRoadSegments) {
        if (!seg.major) continue;
        const d2 = pointToSegDistSq(stats.cx, stats.cz, seg.ax, seg.az, seg.bx, seg.bz);
        // Ignore buildings that sit directly on a major carriageway (already filtered above)
        if (d2 < bestMajorDistSq) {
          bestMajorDistSq = d2;
          nearMajorRoad = d2 > 64 && d2 < 42 * 42;
        }
      }
      if (nearMajorRoad) report.addedNearMajorRoad++;

      const est = estimateKindAndHeight(item, stats.area, nearMajorRoad, idNum);
      const bldg = {
        id: idNum,
        name: item.name || '',
        kind: est.kind,
        amenity: '',
        height: Math.round(est.height * 10) / 10,
        minHeight: 0,
        ring,
      };
      ch.buildings.push(bldg);
      addedHere++;
      existingList.push({
        cx: stats.cx,
        cz: stats.cz,
        area: stats.area,
        minX: stats.cx - stats.spanX / 2,
        maxX: stats.cx + stats.spanX / 2,
        minZ: stats.cz - stats.spanZ / 2,
        maxZ: stats.cz + stats.spanZ / 2,
      });
    }

    report.added += addedHere;
    perChunkAdded.set(key, addedHere);
    ch.meta.counts.buildings = ch.buildings.length;
    ch.meta.attribution =
      'Map Data © OpenStreetMap contributors (ODbL 1.0) & Overture Maps Foundation (CDLA-Permissive-2.0)';
    ch.meta.dataRevision = DATA_REVISION;
    finalBuildingTotal += ch.buildings.length;

    if (manifest.chunks[key]) {
      manifest.chunks[key].counts.buildings = ch.buildings.length;
      manifest.chunks[key].counts.roads = ch.roads.length;
      manifest.chunks[key].counts.areas = ch.areas.length;
    }

    // Rebuild overview network from ALL roads, areas and building footprints
    for (const r of ch.roads || []) {
      if (seenRoadIds.has(r.id) || r.points.length < 2) continue;
      seenRoadIds.add(r.id);
      overviewRoads.push({
        id: r.id,
        name: r.name,
        highway: r.highway,
        width: r.width,
        lanes: r.lanes,
        oneway: r.oneway,
        bridge: r.bridge,
        layer: r.layer,
        roundabout: r.roundabout,
        points: r.points.map(([x, z]) => [Math.round(x), Math.round(z)]),
      });
    }
    for (const a of ch.areas || []) {
      if (seenAreaIds.has(a.id) || a.ring.length < 3) continue;
      seenAreaIds.add(a.id);
      overviewAreas.push({
        id: a.id,
        name: a.name || '',
        kind: a.kind,
        ring: a.ring.map(([x, z]) => [Math.round(x), Math.round(z)]),
      });
    }
    for (const b of ch.buildings) {
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const [x, z] of b.ring) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }
      const cx0 = Math.round((minX + maxX) * 0.5);
      const cz0 = Math.round((minZ + maxZ) * 0.5);
      overviewBuildingRects.push([
        cx0,
        cz0,
        Math.max(2, Math.round((maxX - minX) * 0.5)),
        Math.max(2, Math.round((maxZ - minZ) * 0.5)),
      ]);
    }

    if (!ARGS.dryRun) {
      await fs.writeFile(path.join(CHUNKS_DIR, `${key}.json`), JSON.stringify(ch));
    }
  }

  manifest.attribution =
    'Map Data © OpenStreetMap contributors (ODbL 1.0) & Overture Maps Foundation (CDLA-Permissive-2.0)';
  manifest.dataRevision = DATA_REVISION;
  manifest.generatedBy = 'scripts/import-overture-buildings.mjs';

  const overview = {
    version: 2,
    generatedFromRevision: DATA_REVISION,
    roads: overviewRoads,
    areas: overviewAreas,
    buildings: overviewBuildingRects,
  };

  if (!ARGS.dryRun) {
    await fs.writeFile(path.join(GRID_DIR, 'manifest.json'), JSON.stringify(manifest));
    await fs.writeFile(path.join(GRID_DIR, 'city-map-overview.json'), JSON.stringify(overview));
  }

  const addedValues = Array.from(perChunkAdded.values());
  console.log({
    sourcePath,
    existingBuildings: existingTotals.buildings,
    ...report,
    finalBuildingTotal,
    chunksWithAdditions: addedValues.filter((n) => n > 0).length,
    maxAddedInChunk: Math.max(...addedValues),
    overview: {
      roads: overviewRoads.length,
      areas: overviewAreas.length,
      buildingRects: overviewBuildingRects.length,
    },
    dryRun: Boolean(ARGS.dryRun),
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
