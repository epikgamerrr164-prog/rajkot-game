# Vehicle art: import contract

**Current fleet:** `manifest.json` references 14 local GLB models. See
[ATTRIBUTION.md](ATTRIBUTION.md) for their Mint CC0 source ledger and preparation
pipeline. Browser validation on 2026-12-16 reported all 14 models loaded.
These are AI-generated textured meshes with opaque windows, not detailed
vehicle interiors; closed-cabin first-person cameras use a windshield-brow view.

The preparation checklist below describes the original hatchback import
contract and desired authoring quality, rather than claiming every current
model meets every interior-detail requirement.

## Obtain a source asset

Use an original commissioned model, or download a model whose specific asset
page explicitly grants redistribution in a game (prefer CC0 or CC-BY 4.0).
A listing marked “free” is not a redistribution license. Save the original
license and asset-page URL beside the GLB. Branded manufacturer badges are
unnecessary: a generic four-door compact hatchback is suitable.

The following is the exact runtime import contract. A random downloaded GLB
will need preparation in Blender; it is not automatically retargeted.

## Prepare hatchback in Blender

1. Import the source GLB/glTF/FBX. Set units to meters. Orient the car along
   Blender **-Y**, roof **+Z** (export becomes glTF **+Z forward, +Y up**).
   Use real proportions: approximately 4.0 m long and 1.8 m wide.
2. The glTF chassis origin is 0.70 m above the tire contact plane. Body
   geometry must fit the existing 4.16 × 1.84 m collision envelope, with
   chassis collision center at `(0, 0.26, 0)`. Keep body heights between
   approximately -0.3 and 1.3 m relative to that origin.
3. Make these **direct scene children**, with no parent armature or wrapper:
   - `Body_LOD0`: detailed body, interior, glazing, lamps, plate and trim.
   - `Body_LOD1`: reduced body, under ~8,000 triangles, same coordinates.
   - `Wheel_FL`, `Wheel_FR`, `Wheel_RL`, `Wheel_RR`: separate wheel assemblies.
   - `Seat_Driver`: empty at the **seated pelvis**, not cushion surface.
   - `Camera_Driver`: empty at the interior eye position.
   - Optional `SteeringWheel`: pivoted steering mesh, can be inside Body_LOD0.
4. Wheel assembly origins, **in exported glTF coordinates**, must be:

   | Name | X | Y | Z |
   |---|---:|---:|---:|
   | Wheel_FL | -0.86 | -0.34 | 1.34 |
   | Wheel_FR | 0.86 | -0.34 | 1.34 |
   | Wheel_RL | -0.86 | -0.34 | -1.34 |
   | Wheel_RR | 0.86 | -0.34 | -1.34 |

   Radius 0.36 m; axle along X. Apply rotation and scale to wheel geometry,
   preserving centered origins. Convert glTF `(x,y,z)` to Blender `(x,-z,y)`
   when placing objects. Wheels must not be baked into the body LODs.
5. Use glTF metallic/roughness PBR materials. Required **material names**:
   `Headlamp`, `BrakeLamp`, `ReverseLamp`, `Indicator_L`, `Indicator_R`.
   Set their emissive colors to white/red/white/amber/amber respectively.
   Both body LODs should reuse these materials. The game clones only these
   animated materials; all other materials, textures and geometry are shared.
6. Recommended `Seat_Driver` exported position `(-0.35, 0.47, -0.26)`;
   `Camera_Driver` `(-0.35, 1.1, -0.19)`. Adjust the actual interior around
   these positions. Validate occupant head clearance and hands in browser.
   Door-entry choreography and hand IK are not supplied by this importer.
7. Include detailed tires/tread, rims, headlights, transparent windows,
   dashboard, seats and a baked fictional Gujarat plate (e.g.
   `GJ 03 RK 0421`, marked fictional). Do not include real plates/logos.
   Paint roughness ~0.25, rubber ~0.85, glass ~0.08; use tinted alpha-blended
   glazing rather than expensive transmission for traffic.
8. Target 30–60k triangles for LOD0, <=8k LOD1, <=12 material draws near.
   Use 1k/2k textures; atlas trim and interior where possible. Bake the LOD
   meshes in Blender; **the runtime does not decimate geometry**.
9. Export binary glTF with selected objects, materials and +Y Up. Verify
   in a glTF viewer that the required objects are direct scene children.
   Copy to `public/models/vehicles/hatchback.glb`.

## Compression (optional, after uncompressed asset passes validation)

The loader supports KTX2/Basis, Draco and Meshopt with local decoders.
Using the glTF Transform CLI (`@gltf-transform/cli`), for example:

```powershell
npx @gltf-transform/cli uastc source.glb textured.glb --level 2
npx @gltf-transform/cli draco textured.glb public/models/vehicles/hatchback.glb
```

UASTC compression requires the KTX tools installed as documented by glTF
Transform. Do not run flatten/join/prune operations that remove named wheel
or seat nodes. The current repository includes decoders, **not compressed
vehicle textures**, because the vehicle art is still missing.

## Register and test

Replace `manifest.json` with (fill in real provenance, not these placeholders):

```json
{
  "hatchback": {
    "url": "/models/vehicles/hatchback.glb",
    "author": "ACTUAL AUTHOR",
    "source": "ACTUAL ASSET PAGE URL",
    "license": "CC-BY-4.0; see hatchback-LICENSE.txt"
  },
  "trafficEnabled": false
}
```

Reload the game and inspect
`window.__RAJKOT_GAME__.getVehicleAssetStatus()`. It must say `Loaded`.
Missing nodes, invalid pivots, dimensions or provenance reject the model
without removing the existing car. Test F entry/exit, WASD, Space, E horn,
V cockpit, wheel zoom, comma/period indicators and slash hazards. Check
`getVehicleDiagnostics()` for wheel motion, brake and grip values.
Test both LOD distances, headlamps at night, indicators and brake/reverse
lights. Measure performance with the real model before accepting it.

Only after the hatchback passes driving, collision, interior and visual
review should `trafficEnabled` become `true`. Traffic instances then reuse
its geometry/textures and existing traffic pool.

## Subsequent fleet (not yet imported or implemented)

| Requested inspiration | Generic equivalent to source | Additional work |
|---|---|---|
| Swift / i20 | Compact / premium hatchback | Separate art and profiles |
| Scorpio | Ladder-frame SUV | Mass, collider, axle and cabin calibration |
| Thar | Short off-road SUV | Travel, wheelbase and rollover tuning |
| Fortuner | Large SUV | Long-wheelbase collider and heavier brakes |
| Activa | Step-through scooter | Two-wheel rig, seated riding pose |
| Royal Enfield Classic | Classic road motorcycle | Spoked wheels and profile |
| KTM Duke | Naked street motorcycle | Lean, gearing and riding pose |
| Indian auto | Three-wheel taxi | Three-wheel rig and cabin |
| City bus | Right-hand-drive urban bus | Long chassis, entry and diesel audio |
| Tata truck | Generic commercial truck | Axle count, load/mass and cabin |
| Police patrol | Generic patrol SUV | Livery, siren and emergency lights |
| Ambulance | Generic medical van | High-roof van chassis, siren/interior |

Do not register these as hatchbacks: the current validated importer supports
only the four-wheel hatchback contract. Fleet expansion requires new
collider/suspension/seat profiles and licensed art, not scaling the hatchback.
