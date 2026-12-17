"""Check raw chunk buildings/roads around candidate landmark coordinates."""
import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
GRID = ROOT / 'public/data/rajkot-grid/chunks'

SITES = [
    ('Kaba Gandhi No Delo', 1335, -112),
    ('GSRTC Central Bus Station', 1049, 548),
    ('Rajkot New Bus Station', 790, 74),
    ('PDU Medical College', 690, -987),
    ('Atmiya University', -2468, 1576),
    ('KKV Hall', -2007, 1079),
    ('Akshardham', -2103, 1682),
    ('Shastri Maidan', 777, 143),
    ('Galaxy Cinema', 3, -381),
    ('Nehru Udyan', -122, -756),
    ('Chandramoleshwar Temple', -2615, 804),
    ('Qutbi Masjid', 2024, -617),
    ('Bhagatsinh Garden', -3515, 1040),
    ('Jilla Panchayat', 19, -216),
]

cache = {}


def chunk_key(x, z):
    return 'c_{}_{}'.format(int(math.floor(x / 1000)), int(math.floor(z / 1000)))


def load(key):
    if key not in cache:
        p = GRID / (key + '.json')
        cache[key] = json.loads(p.read_text(encoding='utf-8')) if p.exists() else None
    return cache[key]


def bbox(b):
    xs = [p[0] for p in b['ring']]
    zs = [p[1] for p in b['ring']]
    return min(xs), max(xs), min(zs), max(zs)


for name, x, z in SITES:
    key = chunk_key(x, z)
    data = load(key)
    print('\n== {} @ ({},{}) chunk {} =='.format(name, x, z, key))
    if not data:
        print('  MISSING CHUNK')
        continue
    near = []
    for b in data['buildings']:
        minx, maxx, minz, maxz = bbox(b)
        if minx - 30 <= x <= maxx + 30 and minz - 30 <= z <= maxz + 30:
            cx = max(minx, min(x, maxx))
            cz = max(minz, min(z, maxz))
            d = math.hypot(x - cx, z - cz)
            near.append((d, b['id'], b.get('name', ''), b.get('kind', ''),
                         round(maxx - minx, 1), round(maxz - minz, 1),
                         round(b.get('height', 0), 1)))
    for n in sorted(near)[:8]:
        print('  building d={:<6} id={:<15} {:<28} {:<10} {:.0f}x{:.0f} h={}'.format(*n))
    roads = []
    for r in data['roads']:
        for i in range(len(r['points']) - 1):
            ax, az = r['points'][i]
            bx, bz = r['points'][i + 1]
            dx, dz = bx - ax, bz - az
            l2 = dx * dx + dz * dz
            if l2 < 1:
                continue
            t = max(0, min(1, ((x - ax) * dx + (z - az) * dz) / l2))
            d = math.hypot(x - (ax + dx * t), z - (az + dz * t))
            if d < 30:
                roads.append((d, r.get('name', ''), r.get('id'), r.get('width', 0)))
    for r in sorted(roads)[:6]:
        print('  road    d={:<6} {:<30} id={:<12} w={}'.format(*r))
