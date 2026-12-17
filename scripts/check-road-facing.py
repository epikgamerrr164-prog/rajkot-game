"""Compute footprint angle vs nearest-road direction for a landmark site."""
import json
import math
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
GRID = ROOT / 'public/data/rajkot-grid/chunks'

site = sys.argv[1] if len(sys.argv) > 1 else 'kaba'
SITES = {
    'kaba': ('c_1_-1', -150968414547016, 1335, -112),
    'kkv': ('c_-3_1', -147572357822825, -2007, 1079),
    'akshardham': ('c_-3_1', -71199635638921, -2103, 1682),
    'galaxy': ('c_0_-1', -29696650774377, 3, -381),
    'gsrtc': ('c_1_0', -194815993507153, 1049, 548),
    'newbus': ('c_0_0', -81238748786691, 790, 74),
    'pdu': ('c_0_-1', -174621416592262, 690, -987),
    'atmiya': ('c_-3_1', -259493312512411, -2468, 1576),
    'qutbi': ('c_2_-1', -145668525084944, 2024, -617),
}
key, building_id, tx, tz = SITES[site]
data = json.loads((GRID / (key + '.json')).read_text(encoding='utf-8'))
b = next(x for x in data['buildings'] if x['id'] == building_id)
ring = b['ring']
cx = sum(p[0] for p in ring) / len(ring)
cz = sum(p[1] for p in ring) / len(ring)

# getRingAngle: longest edge, normalized to (-pi/2, pi/2]
best_len, angle = 0, 0.0
for i in range(len(ring)):
    ax, az = ring[i]
    bx, bz = ring[(i + 1) % len(ring)]
    dx, dz = bx - ax, bz - az
    l2 = dx * dx + dz * dz
    if l2 > best_len:
        best_len, angle = l2, math.atan2(dx, dz)
while angle > math.pi / 2:
    angle -= math.pi
while angle <= -math.pi / 2:
    angle += math.pi

# nearest road segment
best_d, best_v = float('inf'), None
for r in data['roads']:
    for i in range(len(r['points']) - 1):
        ax, az = r['points'][i]
        bx, bz = r['points'][i + 1]
        dx, dz = bx - ax, bz - az
        l2 = dx * dx + dz * dz
        if l2 < 1:
            continue
        t = max(0, min(1, ((cx - ax) * dx + (cz - az) * dz) / l2))
        px, pz = ax + dx * t, az + dz * t
        d = math.hypot(cx - px, cz - pz)
        if d < best_d:
            best_d = d
            best_v = (px - cx, pz - cz, r.get('name', ''), r.get('width', 0))

vx, vz, rname, rw = best_v
# Group rotation = angle; local -Z maps to world (-sin a, -cos a).
front_x, front_z = -math.sin(angle), -math.cos(angle)
dot = front_x * vx + front_z * vz
# desired group rotation so local -Z points at road
desired = math.atan2(-vx, -vz)
# local rotation to add to the front-detail group
local = desired - angle
while local > math.pi:
    local -= 2 * math.pi
while local < -math.pi:
    local += 2 * math.pi
snapped = min([0, math.pi/2, math.pi, -math.pi/2],
              key=lambda s: abs((s - local + math.pi) % (2 * math.pi) - math.pi))
print('site={} centre=({:.1f},{:.1f}) angle={:.1f}deg'.format(site, cx, cz, math.degrees(angle)))
print('nearest road "{}" width={} distance={:.1f}m dir=({:.1f},{:.1f})'.format(rname, rw, best_d, vx, vz))
print('current front world dir=({:.2f},{:.2f}) dot with road={:.2f}'.format(front_x, front_z, dot))
print('desired group angle={:.1f}deg  local front rotation={:.1f}deg  snapped={:.1f}deg'.format(
    math.degrees(desired), math.degrees(local), math.degrees(snapped)))
