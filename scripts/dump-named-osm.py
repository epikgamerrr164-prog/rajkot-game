"""Dump every named OSM feature in the cached snapshot with local coords/tags."""
import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
data = json.loads((ROOT / 'data-sources/osm-current.json').read_text(encoding='utf-8'))
LAT0, LON0 = 22.296, 70.792
COS = math.cos(math.radians(LAT0))
nodes = {e['id']: (e['lat'], e['lon']) for e in data['elements']
         if e['type'] == 'node' and 'lat' in e}


def project(lat, lon):
    return (lon - LON0) * 111320 * COS, -(lat - LAT0) * 110730


def centre(e):
    if e['type'] == 'node':
        return e.get('lat'), e.get('lon')
    c = e.get('center')
    if c:
        return c['lat'], c['lon']
    pts = [nodes[n] for n in e.get('nodes', []) if n in nodes]
    if not pts:
        return None
    return sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)


rows = []
for e in data['elements']:
    tags = e.get('tags', {})
    name = tags.get('name', '')
    if not name:
        continue
    c = centre(e)
    if not c or c[0] is None:
        continue
    x, z = project(*c)
    if not (-5000 <= x <= 5000 and -5000 <= z <= 5000):
        continue
    chunk = 'c_{}_{}'.format(int(math.floor(x / 1000)), int(math.floor(z / 1000)))
    key = [k for k in ('amenity', 'building', 'historic', 'tourism', 'leisure',
                       'religion', 'shop', 'highway', 'public_transport', 'railway')
           if k in tags]
    desc = ' '.join('{}={}'.format(k, tags[k]) for k in key)
    rows.append((chunk, round(x), round(z), name, e['type'], e['id'], desc))

out = ROOT / 'docs/geography/osm-named-features.json'
out.write_text(json.dumps([
    {'chunk': r[0], 'x': r[1], 'z': r[2], 'name': r[3], 'type': r[4],
     'id': r[5], 'tags': r[6]} for r in sorted(rows)
], indent=1, ensure_ascii=False), encoding='utf-8')
for r in sorted(rows):
    print('{:<9} {:>6} {:>6}  {:<48} {:<5} {:<12} {}'.format(*r))
print('TOTAL', len(rows))
