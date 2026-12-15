/**
 * Fetches real OpenStreetMap geographical data for a 10 km x 10 km Rajkot grid
 * (100 uniform 1 km x 1 km chunks, cx: -5..4, cz: -5..4) centered on Central Rajkot.
 * Starter 2 km x 2 km core = cx: -1..0, cz: -1..0 (Race Course, Yagnik Rd, Trikon Baug, Jubilee).
 *
 * Uses official OSM v0.6 REST API (ODbL 1.0) in 500m sub-tiles, saves locally under
 * public/data/rajkot-grid/ with manifest.json and pois.json.
 *
 * Usage: node scripts/fetch-osm-grid.mjs [--starter-only]
 */

import fs from 'node:fs/promises';
import path from 'node:path';

export const RAJKOT_ORIGIN = {
  lat: 22.296,
  lon: 70.792,
};

const CHUNK_SIZE_M = 1000;
const METERS_PER_DEG_LAT = 110730;
const METERS_PER_DEG_LON = 111320 * Math.cos((RAJKOT_ORIGIN.lat * Math.PI) / 180);

export function projectLatLon(lat, lon) {
  const x = Number(((lon - RAJKOT_ORIGIN.lon) * METERS_PER_DEG_LON).toFixed(2));
  const z = Number((-(lat - RAJKOT_ORIGIN.lat) * METERS_PER_DEG_LAT).toFixed(2));
  return [x, z];
}

function unprojectXZ(x, z) {
  const lon = RAJKOT_ORIGIN.lon + x / METERS_PER_DEG_LON;
  const lat = RAJKOT_ORIGIN.lat - z / METERS_PER_DEG_LAT;
  return { lat, lon };
}

const ROAD_WIDTHS = {
  motorway: 14,
  trunk: 13,
  primary: 11,
  secondary: 9,
  tertiary: 7.5,
  residential: 5.5,
  unclassified: 5,
  service: 3.8,
  living_street: 4.5,
  pedestrian: 4,
  footway: 2.2,
  path: 2,
  cycleway: 2.4,
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchTile(minLon, minLat, maxLon, maxLat, attempt = 1) {
  const url = `https://api.openstreetmap.org/api/0.6/map.json?bbox=${minLon.toFixed(5)},${minLat.toFixed(5)},${maxLon.toFixed(5)},${maxLat.toFixed(5)}`;
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Rajkot3DOpenWorld/0.2 (Educational Three.js OSM Game)',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch (err) {
    if (attempt < 4) {
      await sleep(800 * attempt);
      return fetchTile(minLon, minLat, maxLon, maxLat, attempt + 1);
    }
    throw err;
  }
}

function parseHeight(tags) {
  if (tags.height) {
    const parsed = parseFloat(String(tags.height).replace(/[^\d.]/g, ''));
    if (Number.isFinite(parsed) && parsed > 2 && parsed < 160) return parsed;
  }
  if (tags['building:levels']) {
    const levels = parseFloat(String(tags['building:levels']));
    if (Number.isFinite(levels) && levels > 0 && levels < 50) {
      return Number((levels * 3.3 + 1.2).toFixed(1));
    }
  }
  const bType = tags.building;
  if (bType === 'apartments' || bType === 'commercial' || bType === 'office') return 14;
  if (bType === 'hospital' || bType === 'hotel' || bType === 'university') return 15;
  if (bType === 'temple' || bType === 'mosque' || bType === 'church' || bType === 'museum') return 12;
  if (bType === 'industrial' || bType === 'warehouse') return 8;
  if (bType === 'house' || bType === 'residential') return 6.5;
  if (bType === 'hut' || bType === 'shed' || bType === 'kiosk') return 3.6;
  return 7.5;
}

function simplifyRing(pts) {
  if (pts.length <= 3) return pts;
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const prev = out[out.length - 1];
    const cur = pts[i];
    const dx = cur[0] - prev[0];
    const dz = cur[1] - prev[1];
    if (dx * dx + dz * dz >= 0.4) out.push(cur);
  }
  if (out.length > 2) {
    const first = out[0];
    const last = out[out.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 0.5) out.pop();
  }
  return out;
}

function centroid(pts) {
  let sx = 0;
  let sz = 0;
  for (const [x, z] of pts) {
    sx += x;
    sz += z;
  }
  return [Number((sx / pts.length).toFixed(2)), Number((sz / pts.length).toFixed(2))];
}

function inChunk(x, z, cx, cz) {
  const minX = cx * CHUNK_SIZE_M;
  const maxX = (cx + 1) * CHUNK_SIZE_M;
  const minZ = cz * CHUNK_SIZE_M;
  const maxZ = (cz + 1) * CHUNK_SIZE_M;
  return x >= minX && x < maxX && z >= minZ && z < maxZ;
}

function buildChunkData(cx, cz, elements) {
  const nodes = new Map();
  const ways = new Map();
  for (const el of elements) {
    if (el.type === 'node') nodes.set(el.id, el);
    else if (el.type === 'way') ways.set(el.id, el);
  }

  const roads = [];
  const buildings = [];
  const areas = [];
  const pois = [];

  for (const way of ways.values()) {
    const tags = way.tags || {};
    const rawPts = [];
    for (const nid of way.nodes || []) {
      const n = nodes.get(nid);
      if (n) rawPts.push(projectLatLon(n.lat, n.lon));
    }
    if (rawPts.length < 2) continue;

    if (tags.highway && ROAD_WIDTHS[tags.highway] !== undefined) {
      const mid = rawPts[Math.floor(rawPts.length / 2)];
      if (!inChunk(mid[0], mid[1], cx, cz)) continue;
      const isBridge = tags.bridge === 'yes' || tags.bridge === 'viaduct' || Number(tags.layer || 0) > 0;
      const layer = Number(tags.layer || (isBridge ? 1 : 0));
      const oneway = tags.oneway === 'yes' || tags.junction === 'roundabout';
      const lanes = Number(tags.lanes) || (tags.highway === 'primary' || tags.highway === 'trunk' ? 4 : 2);
      roads.push({
        id: way.id,
        name: tags.name || '',
        highway: tags.highway,
        width: ROAD_WIDTHS[tags.highway],
        lanes,
        oneway,
        bridge: isBridge,
        layer: Number.isFinite(layer) ? layer : 0,
        roundabout: tags.junction === 'roundabout',
        points: rawPts,
      });
      continue;
    }

    const isClosed =
      way.nodes && way.nodes.length >= 4 && way.nodes[0] === way.nodes[way.nodes.length - 1];

    if (tags.building && isClosed) {
      const ring = simplifyRing(rawPts);
      if (ring.length >= 3) {
        const [bx, bz] = centroid(ring);
        if (!inChunk(bx, bz, cx, cz)) continue;
        buildings.push({
          id: way.id,
          name: tags.name || '',
          kind: tags.building,
          amenity: tags.amenity || tags.tourism || tags.historic || '',
          height: parseHeight(tags),
          minHeight: tags.min_height ? parseFloat(tags.min_height) || 0 : 0,
          ring,
        });
        if (tags.name) {
          pois.push({
            id: `w-${way.id}`,
            name: tags.name,
            category: tags.tourism || tags.historic || tags.amenity || tags.shop || 'building',
            x: bx,
            z: bz,
          });
        }
      }
      continue;
    }

    const areaKind =
      tags.natural === 'water' || tags.waterway === 'riverbank' || tags.landuse === 'reservoir'
        ? 'water'
        : tags.leisure === 'park' ||
            tags.leisure === 'garden' ||
            tags.leisure === 'pitch' ||
            tags.leisure === 'stadium' ||
            tags.landuse === 'grass' ||
            tags.landuse === 'recreation_ground'
          ? 'park'
          : null;

    if (areaKind && isClosed) {
      const ring = simplifyRing(rawPts);
      if (ring.length >= 3) {
        const [ax, az] = centroid(ring);
        if (!inChunk(ax, az, cx, cz)) continue;
        areas.push({ id: way.id, name: tags.name || '', kind: areaKind, ring });
        if (tags.name) {
          pois.push({ id: `a-${way.id}`, name: tags.name, category: areaKind, x: ax, z: az });
        }
      }
    }
  }

  for (const n of nodes.values()) {
    const tags = n.tags;
    if (!tags || !tags.name) continue;
    const cat =
      tags.tourism || tags.historic || tags.amenity || tags.place || tags.public_transport || tags.railway;
    if (!cat) continue;
    const [x, z] = projectLatLon(n.lat, n.lon);
    if (!inChunk(x, z, cx, cz)) continue;
    pois.push({ id: `n-${n.id}`, name: tags.name, category: cat, x, z });
  }

  const seenPoi = new Set();
  const uniquePois = [];
  for (const p of pois) {
    const sig = `${p.name.toLowerCase()}-${Math.round(p.x / 20)}-${Math.round(p.z / 20)}`;
    if (!seenPoi.has(sig)) {
      seenPoi.add(sig);
      uniquePois.push(p);
    }
  }

  const minX = cx * CHUNK_SIZE_M;
  const maxX = (cx + 1) * CHUNK_SIZE_M;
  const minZ = cz * CHUNK_SIZE_M;
  const maxZ = (cz + 1) * CHUNK_SIZE_M;
  const key = `c_${cx}_${cz}`;

  return {
    meta: {
      district: key,
      cx,
      cz,
      name: `Rajkot Sector (${cx}, ${cz})`,
      attribution: '© OpenStreetMap contributors (ODbL 1.0)',
      origin: RAJKOT_ORIGIN,
      bounds: { minX, maxX, minZ, maxZ },
      counts: {
        roads: roads.length,
        buildings: buildings.length,
        areas: areas.length,
        pois: uniquePois.length,
      },
    },
    roads,
    buildings,
    areas,
    pois: uniquePois,
  };
}

async function fetchChunk(cx, cz, outChunksDir) {
  const key = `c_${cx}_${cz}`;
  const outPath = path.join(outChunksDir, `${key}.json`);
  try {
    const existing = JSON.parse(await fs.readFile(outPath, 'utf8'));
    if (existing?.meta?.district === key) {
      return existing;
    }
  } catch {
    // fetch fresh
  }

  const minX = cx * CHUNK_SIZE_M;
  const maxX = (cx + 1) * CHUNK_SIZE_M;
  const minZ = cz * CHUNK_SIZE_M;
  const maxZ = (cz + 1) * CHUNK_SIZE_M;

  // Small 40m pad ensures ways crossing boundaries have full nodes
  const pad = 40;
  const merged = new Map();

  // 2x2 sub-tiles (500m x 500m each) keep OSM v0.6 API fast & under node limits
  for (let ix = 0; ix < 2; ix++) {
    for (let iz = 0; iz < 2; iz++) {
      const sx0 = minX + ix * 500 - pad;
      const sx1 = minX + (ix + 1) * 500 + pad;
      const sz0 = minZ + iz * 500 - pad;
      const sz1 = minZ + (iz + 1) * 500 + pad;
      // Note: larger Z = smaller lat
      const nw = unprojectXZ(sx0, sz0);
      const se = unprojectXZ(sx1, sz1);
      const data = await fetchTile(nw.lon, se.lat, se.lon, nw.lat);
      for (const el of data.elements || []) {
        merged.set(`${el.type}:${el.id}`, el);
      }
      await sleep(110);
    }
  }

  const chunk = buildChunkData(cx, cz, Array.from(merged.values()));
  await fs.writeFile(outPath, JSON.stringify(chunk));
  return chunk;
}

const starterOnly = process.argv.includes('--starter-only');
const minC = starterOnly ? -1 : -5;
const maxC = starterOnly ? 0 : 4;

const rootDir = path.resolve('public/data/rajkot-grid');
const chunksDir = path.join(rootDir, 'chunks');
await fs.mkdir(chunksDir, { recursive: true });

const coords = [];
// Fetch central 2x2 first, then spiral outward
for (let cx = minC; cx <= maxC; cx++) {
  for (let cz = minC; cz <= maxC; cz++) {
    coords.push({ cx, cz, dist: Math.hypot(cx + 0.5, cz + 0.5) });
  }
}
coords.sort((a, b) => a.dist - b.dist);

const chunkIndex = {};
const allPois = [];
const seenGlobalPoi = new Set();
let done = 0;

// Polite 3-worker pool
const queue = [...coords];
async function worker() {
  while (queue.length > 0) {
    const item = queue.shift();
    if (!item) break;
    const chunk = await fetchChunk(item.cx, item.cz, chunksDir);
    done++;
    chunkIndex[chunk.meta.district] = {
      cx: item.cx,
      cz: item.cz,
      counts: chunk.meta.counts,
    };
    for (const p of chunk.pois) {
      const sig = `${p.name.toLowerCase()}-${Math.round(p.x / 25)}-${Math.round(p.z / 25)}`;
      if (!seenGlobalPoi.has(sig)) {
        seenGlobalPoi.add(sig);
        allPois.push(p);
      }
    }
    if (done % 5 === 0 || done === coords.length) {
      console.log(
        `[${done}/${coords.length}] ${chunk.meta.district} -> roads:${chunk.meta.counts.roads}, bldgs:${chunk.meta.counts.buildings}`
      );
    }
  }
}

await Promise.all([worker(), worker(), worker()]);

const manifest = {
  attribution: '© OpenStreetMap contributors (ODbL 1.0)',
  origin: RAJKOT_ORIGIN,
  chunkSize: CHUNK_SIZE_M,
  starterBounds: { minCx: -1, maxCx: 0, minCz: -1, maxCz: 0 },
  fullBounds: { minCx: minC, maxCx: maxC, minCz: minC, maxCz: maxC },
  chunks: chunkIndex,
};

await fs.writeFile(path.join(rootDir, 'manifest.json'), JSON.stringify(manifest));
await fs.writeFile(path.join(rootDir, 'pois.json'), JSON.stringify(allPois));
console.log(
  `Saved manifest & ${allPois.length} global POIs across ${coords.length} chunks in ${rootDir}`
);
