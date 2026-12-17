"""Find source-verified named OSM features for major Rajkot places.

Reads the cached OSM snapshot (data-sources/osm-current.json, ODbL 1.0) and
projects node/way centroids into the game's local X/Z coordinate frame.
"""
import json
import math
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
data = json.loads((ROOT / 'data-sources/osm-current.json').read_text(encoding='utf-8'))
LAT0, LON0 = 22.296, 70.792
COS = math.cos(math.radians(LAT0))


def project(lat, lon):
    return (lon - LON0) * 111320 * COS, -(lat - LAT0) * 110730


nodes = {e['id']: (e['lat'], e['lon']) for e in data['elements']
         if e['type'] == 'node' and 'lat' in e}


def centre(element):
    if element['type'] == 'node':
        return element.get('lat'), element.get('lon')
    c = element.get('center')
    if c:
        return c['lat'], c['lon']
    pts = [nodes[n] for n in element.get('nodes', []) if n in nodes]
    if not pts:
        return None
    return sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)


patterns = sys.argv[1:] or [
    'kaba gandhi', 'gandhi no delo', 'bus station', 'watson', 'jubilee',
    'kkv', 'akshardham', 'swaminarayan', 'atmiya', 'p.d.u', 'deendayal',
    'shastri', 'galaxy cinema', 'nehru ud', 'chandramoleshwar',
    'bapa sitaram', 'qutbi', 'bhagatsinh', 'reliance mall', 'railway station',
    'municipal', 'panchayat', 'commissioner', 'police head', 'jilla',
    'indoor stadium', 'cricket ground', 'sindhiya', 'ramkrishna', 'ram krushna',
]

rx = re.compile('|'.join(patterns), re.I)
results = []
for e in data['elements']:
    tags = e.get('tags', {})
    name = tags.get('name', '')
    if not name or not rx.search(name):
        continue
    c = centre(e)
    if not c or c[0] is None:
        continue
    x, z = project(*c)
    if not (-5000 <= x <= 5000 and -5000 <= z <= 5000):
        continue
    chunk = 'c_{}_{}'.format(int(math.floor(x / 1000)), int(math.floor(z / 1000)))
    keep = {k: v for k, v in tags.items()
            if k in ('name', 'name:gu', 'amenity', 'building', 'historic',
                     'tourism', 'leisure', 'religion', 'denomination',
                     'shop', 'highway', 'public_transport', 'railway',
                     'operator', 'start_date', 'description')}
    results.append((round(x, 1), round(z, 1), chunk, e['type'], e['id'], keep))

for r in sorted(results, key=lambda v: (v[2], v[0])):
    print('{:>8} {:>8}  {:<9} {:<5} {:<12} {}'.format(
        r[0], r[1], r[2], r[3], r[4], json.dumps(r[5], ensure_ascii=False)))
print('MATCHES', len(results))
