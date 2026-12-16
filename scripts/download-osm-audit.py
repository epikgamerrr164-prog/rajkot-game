"""Fetch tagged features and full relation/node geometry in one bounded Overpass query."""
import datetime
import hashlib
import json
from pathlib import Path
import urllib.parse
import urllib.request

out = Path(__file__).resolve().parents[1] / "data-sources"
bbox = "22.250845118757336,70.74345503558816,22.341154881242662,70.84054496441185"
query = f"""[out:json][timeout:180][bbox:{bbox}];
(way[building];relation[building];way["building:part"];relation["building:part"];
 way[highway];way[railway];way[barrier];relation[type=multipolygon][natural=water];);
out body;>;out skel qt;"""
errors = []
for endpoint in ["https://overpass.private.coffee/api/interpreter", "https://overpass-api.de/api/interpreter"]:
    try:
        req = urllib.request.Request(endpoint, data=urllib.parse.urlencode({"data":query}).encode(),
                                     headers={"User-Agent":"RajkotGeographicAudit/1.0"})
        with urllib.request.urlopen(req, timeout=240) as res:
            data = res.read()
        parsed = json.loads(data)
        if "remark" in parsed:
            raise RuntimeError(parsed["remark"])
        (out / "osm-current.json").write_bytes(data)
        (out / "osm-current.metadata.json").write_text(json.dumps({
            "endpoint":endpoint, "query":query, "downloadedAt":datetime.datetime.now(datetime.timezone.utc).isoformat(),
            "osm3s":parsed.get("osm3s"), "sha256":hashlib.sha256(data).hexdigest(),
            "license":"ODbL-1.0", "attribution":"© OpenStreetMap contributors"},indent=2))
        print(f"Saved {len(parsed['elements'])} OSM elements; {len(data)} bytes")
        break
    except Exception as e:
        errors.append(str(e))
else:
    raise RuntimeError("; ".join(errors))
