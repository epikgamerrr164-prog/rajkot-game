"""Inventory source-derived POIs that are not yet major landmarks."""
import json
from pathlib import Path

pois = json.loads((Path(__file__).resolve().parents[1] / 'public/data/rajkot-grid/pois.json').read_text(encoding='utf-8'))
skip = {'hospital', 'clinic', 'dentist', 'doctors', 'blood_bank', 'bank', 'atm',
        'fuel', 'car_wash', 'travel_agency', 'guest_house', 'hotel', 'restaurant',
        'fast_food', 'food_court', 'cafe'}
for p in sorted(pois, key=lambda p: (p['category'], p['name'].lower())):
    if p['category'] in skip:
        continue
    print('{:<20} {:<60} ({:>6},{:>6})'.format(
        p['category'], p['name'][:60], round(p['x']), round(p['z'])))
