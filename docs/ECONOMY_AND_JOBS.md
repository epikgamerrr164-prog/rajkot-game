# Economy and jobs — implementation notes

Current driving builds use unlimited fuel. Refueling results in this document
describe the original economy build; repair and wash services are still active.

## Implemented

- **Wallet** (`src/economy/Economy.ts`) — rupees, signed transaction history
  (last 80), reward keys that cannot be spent twice, inventory counts, XP,
  level (250 XP per level), job counts and achievements. New games start at
  **₹5,000**. `rupees`, `economy`, `jobs` and `vehicleServices` are saved in
  every save slot; older saves without those fields still load.
- **Three jobs** (`src/jobs/JobSystem.ts`) — Food Delivery, Taxi Fare and
  Courier Parcel. Offers are generated from licensed OSM POIs (restaurants,
  hotels, banks, hospitals, civic places, existing shops), each snapped to a
  real road through `MapLoader.findNearestRoadInfo`. Tier 2 unlocks at level 2
  and Tier 3 at level 4. Tier 3 courier jobs and Tier 3 food jobs have time
  limits. Taxi strictly requires the personal car `car-hatch`; Tier 3 food
  requires `bike-sport`.
- **Job flow** — accept in the smartphone, GPS to pickup, proximity pickup,
  GPS to drop-off, proximity completion, payment + XP + message + achievement.
  Taxi adds a satisfaction bonus (up to 20%) based on delivery time. Repeating
  an offer cannot pay twice because payment uses a persisted reward key.
- **Vehicle expenses** — distance-based fuel consumption in `VehicleManager`
  (no more free coasting refill; empty tank cannot accelerate). Repairs and
  washes use persistent condition/cleanliness (`VehicleServices`). Refuel,
  repair and wash markers are created at mapped fuel POIs and the mapped
  workshop (`ServiceStations`), used with `E` or from the phone.
- **Shopping** — food/drink items restore health and stamina; clothing and
  accessories are stored in the in-game bag. Consumables are used from the
  Wallet tab.
- **Smartphone** (`src/ui/Smartphone.ts`) — GPS, Jobs, Messages, Contacts,
  Wallet, Vehicle and Home tabs. Opens with `P` or the HUD/mobile phone button.
- **Home** — notifications/toasts arrive anywhere including home; sleeping
  restores vitals and advances time; saving at home preserves all new state.
- Mission rewards now pass the mission id to the economy and use the same
  duplicate-reward guard; completed missions cannot be restarted for pay.

## Validation performed (production build, in-app Chromium)

| Check | Result |
| --- | --- |
| New game balance | ₹5,000 |
| Offers generated | 3 Tier-1 offers (food, taxi, courier) from real POIs/roads |
| Food job pickup → drop-off | +₹173, XP 155, `first-delivery` achievement, transaction recorded |
| Repeat same food job | No second payment (balance unchanged) |
| Taxi without personal car | Pickup blocked with explicit message |
| Taxi with personal car | +₹123 base + ₹25 satisfaction = ₹148, `first-fare` |
| Courier pickup → drop-off | +₹158, `first-parcel` |
| Refuel at HP petrol (30% → 100%) | −₹175, transaction recorded |
| Buy Rajkot Vada Pav (₹60) | −₹60, bag item added; consuming it removed the item |
| Save to slot 1 / buy / reload | Balance and bag restored exactly (₹4,940, empty bag) |
| Typecheck + production build | Pass (83 modules) |

## Unresolved / honest limitations

- In-app Chromium reports `UnknownError: If you see this error we have a bug`
  from the WebGL/compositor layer during long sessions. No application
  exception was observed; this was present before these changes.
- Physical-device mobile performance was not measured. Desktop preview ran at
  roughly 38 FPS with ~560 draw calls in the editor browser.
- Fuel economy (0.011% per metre) and service prices are gameplay balances,
  not real-world measurements.
- Job offers are procedurally generated from licensed POIs but are not claims
  that a real business has contracted with the player.
