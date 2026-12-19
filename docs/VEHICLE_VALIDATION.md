# Driving update

Pre-change checkpoint: `cc273da`. The two personal vehicles still use the
existing fixed-step Cannon world and raycast suspension. Traffic retains its
own controller. The car now drives its front axle and the bike its rear wheel.
Opposite-direction input brakes before applying drive torque. The service
system persists collision damage and a workshop can restore it. Fuel
consumption, fuel save fields, and paid refueling have been removed; older
saves can still be loaded regardless of the old fuel value.

- `I` ignition, `L` headlights, `,`/`.` indicators, `/` or `Z` hazards,
  `V` camera, `H` horn, and `Space` handbrake (default bindings).
- The vehicle dashboard adds RPM, engine and tire condition, and lamp/indicator
  status. The phone shows unlimited fuel. Touch controls retain separate pedals
  and steering pointers, with sensitivity and layout settings.
- Synthesis is generated in the existing Web Audio engine from oscillators and
  noise. No external sound recordings were added.

## Production preview checks

- Loaded saved car and bike with both old fuel fields set to zero. From rest,
  a 1.4-second keyboard input reached approximately 13 km/h in the car and
  23 km/h on the bike in two different test locations. In separate spot
  checks, applying opposite input showed braking before reverse and lowered
  indicated speeds from 13 to 5 km/h and 23 to 15 km/h. These samples
  are gameplay checks, not comparable stopping-distance measurements.
- Debug-injected damage survived a save/load. At the garage, the normal
  service key charged ₹70 and restored the test car to 100% condition.
  Refueling was absent and repair and wash markers were still registered.
- At the same garage road point, the surface probe changed from dry asphalt
  (1.00 grip multiplier) to wet asphalt (0.72) after rain accumulated.
- The car cycled through chase, near, far, interior and hood. The bike cycled
  through chase, near, far and rider view. The preview reported exactly two
  personal vehicles, both in their original home parking bays on Free Roam
  start. One driving sample counted 60 NPC traffic vehicles.
- Desktop Chromium with Mobile Low selected reported about 70–73 FPS in the
  short driving samples. A High sample at the garage shortly after teleport
  was 8 FPS. Neither is a target-device benchmark.
- `npm run typecheck` and `npm run build` passed; Vite reported its main-chunk
  size warning.

[Home baseline](vehicle-baseline-home.jpg) ·
[Bike dashboard](vehicle-bike-dashboard.jpg) ·
[Car at the garage](vehicle-car-garage.jpg)

## Still unverified

The browser tests used debug positioning and injected damage. Driven checks
over humps, bridges, underbridges, the full Gandhigram and Race Course routes,
repeatable wet/dry stopping distances, physical multitouch, and target-device
frame rates remain outstanding. Surface classification uses mapped road
widths and area polygons as approximations. Vehicle models do not have
articulated doors or dedicated hand/foot targets; the rider uses the existing
seated rig. Body damage is shading and component state rather than mesh
deformation. Tilt steering and recorded vehicle audio were not added.
