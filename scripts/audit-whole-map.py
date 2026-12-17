"""Whole-map audit: per-chunk building/road density and landmark coverage."""
import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
GRID = ROOT / 'public/data/rajkot-grid/chunks'
rows = []
for p in sorted(GRID.glob('c_*_*.json')):
    d = json.loads(p.read_text(encoding='utf-8'))
    b = d['buildings']
    roads = d['roads']
    named_b = sum(1 for x in b if x.get('name'))
    named_r = sum(1 for r in roads if r.get('name'))
    road_km = sum(math.dist(r['points'][i], r['points'][i + 1])
                  for r in roads for i in range(len(r['points']) - 1)) / 1000
    small = sum(1 for x in b if abs((x['ring'][0][0] - x['ring'][1][0]) *
                                    (x['ring'][1][1] - x['ring'][2][1])) < 9)
    rows.append((p.stem, len(b), len(roads), round(road_km, 1), named_b, named_r, small))

rows.sort(key=lambda r: r[1])
print('SPARSEST 12 CHUNKS (chunk, buildings, roads, road_km, named_buildings, named_roads, tiny):')
for r in rows[:12]:
    print('  {:10} {:>6} {:>5} {:>7} {:>4} {:>4} {:>4}'.format(*r))
print('\nDENSEST 8 CHUNKS:')
for r in rows[-8:]:
    print('  {:10} {:>6} {:>5} {:>7} {:>4} {:>4} {:>4}'.format(*r))
print('\nTOTALS: chunks={} buildings={} roads={} road_km={} named_buildings={} named_roads={}'.format(
    len(rows), sum(r[1] for r in rows), sum(r[2] for r in rows),
    round(sum(r[3] for r in rows), 1), sum(r[4] for r in rows), sum(r[5] for r in rows)))
zero_road = [r[0] for r in rows if r[2] == 0]
print('Chunks with no roads:', zero_road)
