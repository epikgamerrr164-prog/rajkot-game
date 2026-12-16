"""Download immutable, attributable snapshots; never modifies game chunks."""
import datetime
import hashlib
import json
import math
from pathlib import Path
import subprocess
import sys
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "data-sources"
OUT.mkdir(exist_ok=True)
lon_scale = 111320 * math.cos(math.radians(22.296))
bbox = [70.792 - 5000 / lon_scale, 22.296 - 5000 / 110730,
        70.792 + 5000 / lon_scale, 22.296 + 5000 / 110730]
catalog = json.load(urllib.request.urlopen("https://stac.overturemaps.org/catalog.json"))
(OUT / "overture-catalog.json").write_text(json.dumps(catalog, indent=2))
release = catalog["latest"]
for kind in ["building", "building_part"]:
    dest = OUT / f"overture-{release}-{kind}.geojsonseq"
    subprocess.run([sys.executable, "-m", "overturemaps", "download",
                    "--bbox=" + ",".join(map(str, bbox)), "-f", "geojsonseq",
                    "--type", kind, "--release", release, "-o", str(dest)], check=True)
    metadata = {"release": release, "bbox": bbox, "downloadedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
                "sha256": hashlib.sha256(dest.read_bytes()).hexdigest(), "bytes": dest.stat().st_size,
                "catalog": "https://stac.overturemaps.org/catalog.json"}
    dest.with_suffix(".metadata.json").write_text(json.dumps(metadata, indent=2))
    print(json.dumps(metadata), flush=True)
