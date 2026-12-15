/**
 * Fetches real OpenStreetMap geographical data for Rajkot districts
 * using the official OSM v0.6 REST API (ODbL 1.0) in polite 0.004° grid tiles,
 * projects coordinates to local meters around RAJKOT_ORIGIN, and outputs
 * compact chunk JSON files under public/data/ for fast client loading.
 *
 * Usage: node scripts/fetch-osm.mjs [districtKey|all]
 */

import fs from 'node:fs/promises';
import path from 'node:path';

export const RAJKOT_ORIGIN = {
  lat: 22.299,
  lon: 70.7945,
};

const METERS_PER_DEG_LAT = 110730;
const METERS_PER_DEG_LON = 111320 * Math.cos((RAJKOT_ORIGIN.lat * Math.PI) / 180);

export function projectLatLon(lat, lon) {
  const x = Number(((lon - RAJKOT_ORIGIN.lon) * METERS_PER_DEG_LON).toFixed(2));
  // North is -Z in Three.js world space (+X = East, -Z = North, +Y = Up)
  const z = Number((-(lat - RAJKOT_ORIGIN.lat) * METERS_PER_DEG_LAT).toFixed(2));
  return [x, z];
}

// District definitions covering Rajkot landmarks
export const DISTRICTS = {
  central: {
    name: 'Central Rajkot (Race Course, Trikon Baug, Jubilee Garden)',
    // ~1.8 km (E-W) x 1.4 km (N-S)
    minLat: 22.2925,
    maxLat: 22.3055,
    minLon: 70.7855,
    maxLon: 70.8035,
    step: 0.0045,
  },
  west: {
    name: 'Kalawad Road, KKV Hall & Crystal Mall Corridor',
    minLat: 22.2805,
    maxLat: 22.2965,
    minLon: 70.766,
    maxLon: 70.788,
    step: 0.0045,
  },
  ringroad: {
    name: '150 Feet Ring Road & Atal Sarovar / New Rajkot',
    minLat: 22.2965,
    maxLat: 22.3125,
    minLon: 70.763,
    maxLon: 70.7855,
    step: 0.005,
  },
  east: {
    name: 'Aji River Bridges, Bhaktinagar & Aji Dam / Pradyuman Park',
    minLat: 22.271,
    maxLat: 22.303,
    minLon: 70.8035,
    maxLon: 70.838,
    step: 0.006,
  },
};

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
        'User-Agent': 'Rajkot3DOpenWorld/0.1 (Educational Three.js OSM Game)',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(25000),
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} for ${url}`);
    }
    return await res.json();
  } catch (err) {
    if (attempt < 3) {
      await sleep(700 * attempt);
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
    if (dx * dx + dz * dz >= 0.4) {
      out.push(cur);
    }
  }
  if (out.length > 2) {
    const first = out[0];
    const last = out[out.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 0.5) {
      out.pop();
    }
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

function buildDistrictChunk(key, config, elements) {
  const nodes = new Map();
  const ways = new Map();

  for (const el of elements) {
    if (el.type === 'node') {
      nodes.set(el.id, el);
    } else if (el.type === 'way') {
      ways.set(el.id, el);
    }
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

    // 1. Roads, bridges & flyovers
    if (tags.highway && ROAD_WIDTHS[tags.highway] !== undefined) {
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

    // Closed polygons
    const isClosed =
      way.nodes &&
      way.nodes.length >= 4 &&
      way.nodes[0] === way.nodes[way.nodes.length - 1];

    // 2. Buildings
    if (tags.building && isClosed) {
      const ring = simplifyRing(rawPts);
      if (ring.length >= 3) {
        const height = parseHeight(tags);
        const minH = tags.min_height ? parseFloat(tags.min_height) || 0 : 0;
        buildings.push({
          id: way.id,
          name: tags.name || '',
          kind: tags.building,
          amenity: tags.amenity || tags.tourism || tags.historic || '',
          height,
          minHeight: minH,
          ring,
        });
      }
      if (tags.name) {
        const [cx, cz] = centroid(ring);
        pois.push({
          id: `w-${way.id}`,
          name: tags.name,
          category: tags.tourism || tags.historic || tags.amenity || tags.shop || 'building',
          x: cx,
          z: cz,
        });
      }
      continue;
    }

    // 3. Parks, gardens, sports grounds, water bodies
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
        areas.push({
          id: way.id,
          name: tags.name || '',
          kind: areaKind,
          ring,
        });
        if (tags.name) {
          const [cx, cz] = centroid(ring);
          pois.push({
            id: `a-${way.id}`,
            name: tags.name,
            category: areaKind,
            x: cx,
            z: cz,
          });
        }
      }
    }
  }

  // Named POIs from nodes
  for (const n of nodes.values()) {
    const tags = n.tags;
    if (!tags || !tags.name) continue;
    const cat =
      tags.tourism ||
      tags.historic ||
      tags.amenity ||
      tags.place ||
      tags.public_transport ||
      tags.railway;
    if (!cat) continue;
    const [x, z] = projectLatLon(n.lat, n.lon);
    pois.push({
      id: `n-${n.id}`,
      name: tags.name,
      category: cat,
      x,
      z,
    });
  }

  // Deduplicate POIs with close name+position
  const seenPoi = new Set();
  const uniquePois = [];
  for (const p of pois) {
    const sig = `${p.name.toLowerCase()}-${Math.round(p.x / 20)}-${Math.round(p.z / 20)}`;
    if (!seenPoi.has(sig)) {
      seenPoi.add(sig);
      uniquePois.push(p);
    }
  }

  const [minX, maxZ] = projectLatLon(config.minLat, config.minLon);
  const [maxX, minZ] = projectLatLon(config.maxLat, config.maxLon);

  return {
    meta: {
      district: key,
      name: config.name,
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

async function fetchDistrict(key) {
  const cfg = DISTRICTS[key];
  if (!cfg) throw new Error(`Unknown district: ${key}`);

  console.log(`\nFetching district "${key}": ${cfg.name}`);
  const merged = new Map();
  let tileCount = 0;

  for (let lat = cfg.minLat; lat < cfg.maxLat - 1e-6; lat += cfg.step) {
    for (let lon = cfg.minLon; lon < cfg.maxLon - 1e-6; lon += cfg.step) {
      const tileMaxLat = Math.min(lat + cfg.step, cfg.maxLat);
      const tileMaxLon = Math.min(lon + cfg.step, cfg.maxLon);
      tileCount++;
      process.stdout.write(`  Tile ${tileCount} (${lat.toFixed(4)}, ${lon.toFixed(4)})... `);
      const data = await fetchTile(lon, lat, tileMaxLon, tileMaxLat);
      for (const el of data.elements || []) {
        merged.set(`${el.type}:${el.id}`, el);
      }
      console.log(`${data.elements?.length || 0} elements`);
      await sleep(220);
    }
  }

  const chunk = buildDistrictChunk(key, cfg, Array.from(merged.values()));
  const outDir = path.resolve('public/data');
  await fs.mkdir(outDir, { recursive: true });
  const outPath = path.join(outDir, `${key}.json`);
  await fs.writeFile(outPath, JSON.stringify(chunk));
  console.log(
    `Saved ${outPath} -> roads:${chunk.meta.counts.roads}, buildings:${chunk.meta.counts.buildings}, areas:${chunk.meta.counts.areas}, pois:${chunk.meta.counts.pois}`
  );
  return chunk;
}

const target = process.argv[2] || 'central';
const keys = target === 'all' ? Object.keys(DISTRICTS) : [target];

for (const k of keys) {
  await fetchDistrict(k);
}
