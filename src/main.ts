import './style.css';
import { loadOutfit, saveOutfit, normalizeOutfit, type OutfitColors } from './player/OutfitConfig';
import { installWardrobe } from './ui/Wardrobe';
import { VehicleAssets } from './vehicles/VehicleAssets';
import * as THREE from 'three';
import { PhysicsWorld } from './physics/PhysicsWorld';
import { MapLoader } from './world/MapLoader';
import { CityBuilder } from './world/CityBuilder';
import { ChunkStreamer } from './world/ChunkStreamer';
import { PlayerController } from './player/PlayerController';
import { VehicleManager } from './vehicles/VehicleManager';
import { AtmosphereSystem } from './environment/AtmosphereSystem';
import { TrafficSystem } from './simulation/TrafficSystem';
import { PedestrianManager } from './simulation/PedestrianManager';
import { MinimapAndNav } from './ui/MinimapAndNav';
import { InteractiveMap } from './ui/InteractiveMap';
import { MissionSystem } from './missions/MissionSystem';
import { HUD } from './ui/HUD';
import { SoundEngine } from './audio/SoundEngine';
import { WeatherSystem } from './environment/WeatherSystem';
import { ShopSystem } from './world/ShopSystem';
import { SaveSystem, type RajkotSaveData } from './state/SaveSystem';
import {
  QUALITY_PRESETS,
  loadSavedExtraOptions,
  loadSavedQuality,
  loadSavedSensitivity,
  loadSavedDensity,
  saveDensity,
  saveExtraOptions,
  saveQuality,
  saveSensitivity,
  type GraphicsExtraOptions,
  type GraphicsQuality,
  type SimulationDensity,
} from './graphics/GraphicsConfig';
import { PostProcessingPipeline } from './graphics/PostProcessingPipeline';

async function initGame(): Promise<void> {
  const app = document.getElementById('app')!;

  let activeQuality = loadSavedQuality();
  let preset = QUALITY_PRESETS[activeQuality];
  let extraOptions = loadSavedExtraOptions();
  const initialSens = loadSavedSensitivity();
  let densityOpts = loadSavedDensity();

  // 1. Renderer
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.shadowMap.enabled = preset.shadowsEnabled;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  app.appendChild(renderer.domElement);

  // 2. Scene, Camera & Lighting
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xb6def7);
  scene.fog = new THREE.FogExp2(0xb6def7, 0.00072);

  const camera = new THREE.PerspectiveCamera(
    60,
    window.innerWidth / window.innerHeight,
    0.25,
    7500
  );

  const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x7c7264, 0.95);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xfff3d1, 2.4);
  sunLight.castShadow = true;
  sunLight.shadow.bias = -0.00045;
  sunLight.shadow.normalBias = 0.03;
  scene.add(sunLight);
  scene.add(sunLight.target);

  // 3. Core Systems
  const physics = new PhysicsWorld();
  const mapLoader = new MapLoader();
  const cityBuilder = new CityBuilder(scene, physics);
  const sound = new SoundEngine();
  const atmosphere = new AtmosphereSystem(scene, renderer, sunLight, hemiLight);
  const weather = new WeatherSystem(scene, sound);
  const traffic = new TrafficSystem(scene, physics, mapLoader, sound);
  const pedestrians = new PedestrianManager(scene, mapLoader, sound);
  const shops = new ShopSystem(scene);
  const saveSystem = new SaveSystem();
  const postPipeline = new PostProcessingPipeline(renderer, scene, camera);

  let interactiveMap!: InteractiveMap;
  let hud!: HUD;

  const streamer = new ChunkStreamer(mapLoader, cityBuilder, () => {
    traffic.refreshRoadNodes();
    if (hud?.isMapOpen()) {
      const p = getFocusPos();
      interactiveMap.syncState(
        p.x,
        p.z,
        vehicles.getVehicles(),
        nav.getDestination(),
        nav.getRoute()
      );
    }
  });

  // Boot with geographically accurate 2 km x 2 km Rajkot core (Race Course, Yagnik Rd, Kalawad Rd East)
  await streamer.initStarter2x2();

  // Spawn third-person player on Race Course Ring Road inside the 2x2 km core
  const spawnRoad = mapLoader.findNearestRoadInfo(-30, -370, true);
  const player = new PlayerController(
    scene,
    physics,
    renderer.domElement,
    sound,
    spawnRoad.x,
    spawnRoad.z,
    loadOutfit()
  );
  player.setSensitivity(initialSens);
  player.snapBehind(spawnRoad.heading + Math.PI);
  cityBuilder.syncPhysicsProximity(spawnRoad.x, spawnRoad.z, true);

  // Drivable cars, motorcycles & auto-rickshaws parked cleanly along Race Course Ring Road & Jubilee/Shastri
  const vehicles = new VehicleManager(scene, physics, renderer.domElement, sound);
  const vehicleAssets = new VehicleAssets(renderer);
  vehicles.setSensitivity(initialSens);

  const fwdX = Math.sin(spawnRoad.heading);
  const fwdZ = Math.cos(spawnRoad.heading);
  const sideX = Math.cos(spawnRoad.heading);
  const sideZ = -Math.sin(spawnRoad.heading);

  const yagnikSpot = mapLoader.findNearestRoadInfo(240, 220, true);
  const shastriSpot = mapLoader.findNearestRoadInfo(730, 120, true);

  vehicles.spawnCar(
    'car-hatch',
    'Rajkot Compact (legacy model)',
    spawnRoad.x + fwdX * 5.0 + sideX * 1.4,
    spawnRoad.z + fwdZ * 5.0 + sideZ * 1.4,
    spawnRoad.heading,
    0xf8fafc
  );
  vehicles.spawnMotorcycle(
    'bike-sport',
    'Rajkot 350cc Street',
    spawnRoad.x - fwdX * 5.5 + sideX * 1.2,
    spawnRoad.z - fwdZ * 5.5 + sideZ * 1.2,
    spawnRoad.heading,
    0xdc2626
  );
  vehicles.spawnAutoRickshaw(
    'auto-racecourse',
    'Rajkot Auto-Rickshaw',
    spawnRoad.x + fwdX * 11.5 - sideX * 1.4,
    spawnRoad.z + fwdZ * 11.5 - sideZ * 1.4,
    spawnRoad.heading
  );
  vehicles.spawnCar(
    'car-cab',
    'Rajkot Kaali-Peeli Cab',
    yagnikSpot.x,
    yagnikSpot.z,
    yagnikSpot.heading,
    0xfacc15,
    true
  );
  vehicles.spawnMotorcycle(
    'bike-commuter',
    'City Commuter 150',
    shastriSpot.x,
    shastriSpot.z,
    shastriSpot.heading,
    0x0284c7
  );
  vehicles.spawnAutoRickshaw(
    'auto-yagnik',
    'Yagnik Rd Auto-Rickshaw',
    yagnikSpot.x + 6,
    yagnikSpot.z - 4,
    yagnikSpot.heading
  );

  // Extended realistic Indian fleet placed along Race Course Ring Road, Yagnik Rd & Shastri Maidan
  const placeAlong = (distAhead: number, lateral: number) => ({
    x: spawnRoad.x + fwdX * distAhead + sideX * lateral,
    z: spawnRoad.z + fwdZ * distAhead + sideZ * lateral,
  });
  vehicles.spawnFleetVehicle({
    id: 'hatch-sport', label: 'Sport Hot-Hatch (Red)', assetKey: 'hatchback_sport', kind: 'car', audioProfile: 'sport',
    ...placeAlong(20, 1.5), yaw: spawnRoad.heading, mass: 1140, halfExtents: [0.95, 0.42, 2.01], chassisOffsetY: 0.24,
    wheelRadius: 0.33, suspensionStiffness: 52, suspensionRestLength: 0.29, maxSuspensionTravel: 0.22,
    gripFront: 4.1, gripRear: 3.7, maxSteer: 0.56, engineForce: 5100, brakeForce: 96, topSpeedKmh: 168,
    wheels: [[-0.80, -0.10, 1.15], [0.80, -0.10, 1.15], [-0.82, -0.10, -1.08], [0.82, -0.10, -1.08]],
  });
  vehicles.spawnFleetVehicle({
    id: 'scooter-activa', label: 'City Commuter Scooter', assetKey: 'scooter', kind: 'motorcycle', audioProfile: 'scooter',
    ...placeAlong(-12, 1.6), yaw: spawnRoad.heading, mass: 112, halfExtents: [0.36, 0.44, 0.92], chassisOffsetY: 0.20,
    wheelRadius: 0.22, suspensionStiffness: 42, suspensionRestLength: 0.22, maxSuspensionTravel: 0.16,
    gripFront: 3.6, gripRear: 3.4, maxSteer: 0.52, engineForce: 820, brakeForce: 28, topSpeedKmh: 84, chaseDistance: 4.8,
    wheels: [[0, -0.12, 0.68], [0, -0.12, -0.60]],
  });
  vehicles.spawnFleetVehicle({
    id: 'bike-cruiser-rc', label: 'Classic Cruiser 350', assetKey: 'bike_cruiser', kind: 'motorcycle', audioProfile: 'motorcycle',
    ...placeAlong(-27, 1.6), yaw: spawnRoad.heading, mass: 195, halfExtents: [0.38, 0.48, 1.04], chassisOffsetY: 0.22,
    wheelRadius: 0.31, suspensionStiffness: 44, suspensionRestLength: 0.26, maxSuspensionTravel: 0.18,
    gripFront: 3.7, gripRear: 3.5, maxSteer: 0.50, engineForce: 1450, brakeForce: 40, topSpeedKmh: 128, chaseDistance: 5.2,
    wheels: [[0, -0.10, 0.74], [0, -0.10, -0.77]],
  });
  vehicles.spawnFleetVehicle({
    id: 'suv-scorpio', label: 'Rajkot Black SUV', assetKey: 'suv_scorpio', kind: 'car', audioProfile: 'suv',
    ...placeAlong(29, -1.6), yaw: spawnRoad.heading, mass: 1850, halfExtents: [0.98, 0.56, 2.24], chassisOffsetY: 0.30,
    wheelRadius: 0.40, suspensionStiffness: 44, suspensionRestLength: 0.38, maxSuspensionTravel: 0.30,
    gripFront: 3.5, gripRear: 3.3, maxSteer: 0.50, engineForce: 6400, brakeForce: 110, topSpeedKmh: 152, chaseDistance: 8.6,
    wheels: [[-0.80, -0.12, 1.40], [0.80, -0.12, 1.40], [-0.80, -0.12, -1.27], [0.80, -0.12, -1.27]],
  });
  vehicles.spawnFleetVehicle({
    id: 'suv-4x4', label: 'Off-Road 4x4 Jeep', assetKey: 'suv_4x4', kind: 'car', audioProfile: 'suv',
    ...placeAlong(-20, -1.5), yaw: spawnRoad.heading, mass: 1710, halfExtents: [0.94, 0.56, 1.98], chassisOffsetY: 0.30,
    wheelRadius: 0.41, suspensionStiffness: 40, suspensionRestLength: 0.40, maxSuspensionTravel: 0.34,
    gripFront: 3.6, gripRear: 3.5, maxSteer: 0.54, engineForce: 6000, brakeForce: 102, topSpeedKmh: 138, chaseDistance: 8.2,
    wheels: [[-0.78, -0.10, 1.20], [0.78, -0.10, 1.20], [-0.78, -0.10, -1.11], [0.78, -0.10, -1.11]],
  });
  vehicles.spawnFleetVehicle({
    id: 'suv-fortuner', label: 'White Executive SUV', assetKey: 'suv_fortuner', kind: 'car', audioProfile: 'suv',
    ...placeAlong(38, 1.6), yaw: spawnRoad.heading, mass: 2050, halfExtents: [0.98, 0.54, 2.34], chassisOffsetY: 0.28,
    wheelRadius: 0.39, suspensionStiffness: 46, suspensionRestLength: 0.36, maxSuspensionTravel: 0.28,
    gripFront: 3.6, gripRear: 3.4, maxSteer: 0.50, engineForce: 7200, brakeForce: 118, topSpeedKmh: 162, chaseDistance: 8.8,
    wheels: [[-0.79, -0.12, 1.48], [0.79, -0.12, 1.48], [-0.79, -0.12, -1.31], [0.79, -0.12, -1.31]],
  });
  vehicles.spawnFleetVehicle({
    id: 'police-patrol', label: 'Gujarat Police Patrol (U: Siren)', assetKey: 'police', kind: 'car', audioProfile: 'suv',
    ...placeAlong(48, -1.6), yaw: spawnRoad.heading, mass: 1820, halfExtents: [0.96, 0.56, 2.20], chassisOffsetY: 0.30,
    wheelRadius: 0.39, suspensionStiffness: 48, suspensionRestLength: 0.36, maxSuspensionTravel: 0.28,
    gripFront: 3.8, gripRear: 3.5, maxSteer: 0.53, engineForce: 6800, brakeForce: 115, topSpeedKmh: 165, chaseDistance: 8.6,
    isEmergency: true,
    wheels: [[-0.80, -0.12, 1.30], [0.80, -0.12, 1.30], [-0.80, -0.12, -1.36], [0.80, -0.12, -1.36]],
  });
  vehicles.spawnFleetVehicle({
    id: 'ambulance-108', label: '108 Emergency Ambulance (U: Siren)', assetKey: 'ambulance', kind: 'car', audioProfile: 'suv',
    ...placeAlong(59, 1.6), yaw: spawnRoad.heading, mass: 2450, halfExtents: [1.02, 0.72, 2.55], chassisOffsetY: 0.38,
    wheelRadius: 0.40, suspensionStiffness: 50, suspensionRestLength: 0.38, maxSuspensionTravel: 0.28,
    gripFront: 3.3, gripRear: 3.2, maxSteer: 0.48, engineForce: 7400, brakeForce: 122, topSpeedKmh: 132, chaseDistance: 9.6,
    isEmergency: true,
    wheels: [[-0.82, -0.16, 1.72], [0.82, -0.16, 1.72], [-0.82, -0.16, -1.41], [0.82, -0.16, -1.41]],
  });
  vehicles.spawnFleetVehicle({
    id: 'sedan-classic-rc', label: 'Classic Rajkot Sedan', assetKey: 'sedan_classic', kind: 'car', audioProfile: 'car',
    ...placeAlong(66, -1.6), yaw: spawnRoad.heading, mass: 1280, halfExtents: [0.90, 0.44, 2.12], chassisOffsetY: 0.24,
    wheelRadius: 0.34, suspensionStiffness: 42, suspensionRestLength: 0.30, maxSuspensionTravel: 0.24,
    gripFront: 3.4, gripRear: 3.1, maxSteer: 0.50, engineForce: 4100, brakeForce: 84, topSpeedKmh: 126, chaseDistance: 7.8,
    wheels: [[-0.78, -0.10, 1.43], [0.78, -0.10, 1.43], [-0.78, -0.10, -1.13], [0.78, -0.10, -1.13]],
  });
  vehicles.spawnFleetVehicle({
    id: 'city-bus', label: 'Gujarat ST City Bus', assetKey: 'bus', kind: 'car', audioProfile: 'bus',
    ...placeAlong(78, 1.5), yaw: spawnRoad.heading, mass: 6800, halfExtents: [1.22, 0.92, 3.65], chassisOffsetY: 0.56,
    wheelRadius: 0.50, suspensionStiffness: 58, suspensionRestLength: 0.42, maxSuspensionTravel: 0.28,
    gripFront: 3.0, gripRear: 3.1, maxSteer: 0.44, engineForce: 15500, brakeForce: 260, topSpeedKmh: 88, chaseDistance: 12.2,
    wheels: [[-0.82, -0.18, 2.06], [0.82, -0.18, 2.06], [-0.80, -0.18, -1.72], [0.80, -0.18, -1.72]],
  });
  vehicles.spawnFleetVehicle({
    id: 'cargo-truck', label: 'Indian Cargo Truck', assetKey: 'truck', kind: 'car', audioProfile: 'truck',
    ...placeAlong(-38, 1.5), yaw: spawnRoad.heading, mass: 5900, halfExtents: [1.18, 0.94, 3.15], chassisOffsetY: 0.58,
    wheelRadius: 0.49, suspensionStiffness: 56, suspensionRestLength: 0.42, maxSuspensionTravel: 0.28,
    gripFront: 2.9, gripRear: 3.1, maxSteer: 0.45, engineForce: 13800, brakeForce: 240, topSpeedKmh: 82, chaseDistance: 11.4,
    wheels: [[-0.88, -0.18, 1.77], [0.88, -0.18, 1.77], [-0.88, -0.18, -1.88], [0.88, -0.18, -1.88]],
  });

  function applyGraphicsQuality(q: GraphicsQuality): void {
    activeQuality = q;
    preset = QUALITY_PRESETS[q];
    saveQuality(q);

    const maxAniso = Math.min(preset.anisotropy, renderer.capabilities.getMaxAnisotropy());
    cityBuilder.setAnisotropy(maxAniso);

    sunLight.castShadow = preset.shadowsEnabled;
    if (
      sunLight.shadow.mapSize.width !== preset.shadowMapSize ||
      sunLight.shadow.mapSize.height !== preset.shadowMapSize
    ) {
      sunLight.shadow.mapSize.set(preset.shadowMapSize, preset.shadowMapSize);
      if (sunLight.shadow.map) {
        sunLight.shadow.map.dispose();
        sunLight.shadow.map = null;
      }
    }
    const r = preset.shadowRange;
    sunLight.shadow.camera.left = -r;
    sunLight.shadow.camera.right = r;
    sunLight.shadow.camera.top = r;
    sunLight.shadow.camera.bottom = -r;
    sunLight.shadow.camera.near = 10;
    sunLight.shadow.camera.far = r * 3.8;
    sunLight.shadow.camera.updateProjectionMatrix();

    atmosphere.setQualityOptions(preset.useClouds, preset.useEnvReflections, preset.fogDensityScale);
    cityBuilder.setNightLampBudget(preset.nightLampCount);
    traffic.setTargetCounts(preset.trafficCount, preset.pedestrianCount);
    const mixerBudget = q === 'LOW' ? 8 : q === 'MEDIUM' ? 12 : q === 'HIGH' ? 16 : 22;
    pedestrians.setLimits(preset.pedestrianCount + 14, mixerBudget);
    postPipeline.configure(preset, extraOptions);
  }

  applyGraphicsQuality(activeQuality);

  // 4. HUD, Minimap, Interactive Map, GPS, Shops, Save/Load & Missions
  let nav!: MinimapAndNav;
  let missions!: MissionSystem;
  let rupees = 500;
  let pendingVehicleTune = false;
  const inventory = new Set<string>();

  shops.initNearRoads(mapLoader, spawnRoad.x, spawnRoad.z);
  pedestrians.initCityActivity(shops.getShops());
  traffic.setActivityAnchors(pedestrians.getBusStops(), pedestrians.getVendorSpots());
  pedestrians.setDensityMultiplier(densityOpts.pedestrian);
  traffic.setDensityMultiplier(densityOpts.traffic);

  function syncWalletHud(): void {
    hud.setWalletAndInventory(rupees, Array.from(inventory));
  }

  function buildSavePayload(): RajkotSaveData {
    const pPos = player.getPosition();
    const av = vehicles.getActiveVehicle();
    return {
      version: 1,
      savedAt: new Date().toLocaleTimeString(),
      rupees,
      inventory: Array.from(inventory),
      sprintBoost: player.isSprintBoosted(),
      timeHours: atmosphere.timeHours,
      weather: weather.current,
      expanded10km: streamer.expandedMode,
      activeVehicleId: av?.id ?? null,
      playerPos: {
        x: pPos.x,
        y: pPos.y,
        z: pPos.z,
        yaw: player.getCameraYaw(),
      },
      vehiclePos: av
        ? {
            id: av.id,
            x: av.chassisBody.position.x,
            y: av.chassisBody.position.y,
            z: av.chassisBody.position.z,
            yaw: new THREE.Euler().setFromQuaternion(av.meshGroup.quaternion, 'YXZ').y,
          }
        : null,
      completedMissions: Array.from(missions.state.completedIds),
      navTarget: nav.getDestination(),
    };
  }

  function saveProgress(silent = false): boolean {
    const ok = saveSystem.save(buildSavePayload());
    if (ok) {
      hud.setSaveStatus(`Saved ${new Date().toLocaleTimeString()}`);
      if (!silent) hud.showToast('Game Saved! (F9 to Load anytime)');
    }
    return ok;
  }

  async function loadProgress(data: RajkotSaveData, silent = false): Promise<void> {
    rupees = data.rupees ?? 500;
    inventory.clear();
    for (const id of data.inventory ?? []) inventory.add(id);
    player.setSprintBoost(Boolean(data.sprintBoost));
    atmosphere.setTimeHours(data.timeHours ?? 9.5);
    weather.setWeather(data.weather ?? 'clear');
    missions.setCompletedIds(data.completedMissions ?? []);
    if (data.expanded10km && !streamer.expandedMode) {
      await enable10kmExpansion(data.playerPos.x, data.playerPos.z);
    }
    if (data.activeVehicleId && data.vehiclePos) {
      const restoredV = vehicles.enterVehicleById(
        data.vehiclePos.id,
        data.vehiclePos.x,
        data.vehiclePos.y,
        data.vehiclePos.z,
        data.vehiclePos.yaw
      );
      if (restoredV) {
        player.setActive(false);
        player.enterVehicleSeat(restoredV, true);
      }
    } else {
      if (vehicles.getActiveVehicle()) {
        vehicles.tryToggleVehicle(player.getPosition());
      }
      player.setActive(true);
      player.restorePose(data.playerPos.x, data.playerPos.y, data.playerPos.z, data.playerPos.yaw);
    }
    if (data.navTarget) {
      const p = getFocusPos();
      nav.setDestination(data.navTarget, p.x, p.z);
    }
    syncWalletHud();
    hud.updateMissions(missions.getMissions(), missions.state);
    hud.setSaveStatus(`Loaded (${data.savedAt})`);
    if (!silent) hud.showToast(`Loaded Save from ${data.savedAt}`);
  }

  function getFocusPos(): THREE.Vector3 {
    const activeV = vehicles.getActiveVehicle();
    if (activeV) return activeV.meshGroup.position;
    return player.getPosition();
  }

  async function enable10kmExpansion(targetX?: number, targetZ?: number): Promise<void> {
    const p = getFocusPos();
    if (!streamer.expandedMode) {
      streamer.enableFull10kmStreaming(p.x, p.z);
      hud.setExpandButtonState('10×10 km Streaming ✓', true);
      hud.showToast('10×10 km Rajkot Map Streaming Enabled (Cached Locally)');
    }
    if (targetX !== undefined && targetZ !== undefined) {
      await streamer.preloadAreaRadius(targetX, targetZ, 1);
    }
  }

  hud = new HUD(
    app,
    {
      onStartMission: (id) => {
        const start = () => {
          const p = getFocusPos();
          missions.startMission(id, p.x, p.z);
          hud.updateMissions(missions.getMissions(), missions.state);
        };
        if (id === 'grand-rajkot' && !streamer.expandedMode) {
          void enable10kmExpansion().then(start);
        } else {
          start();
        }
      },
      onCancelMission: () => {
        const p = getFocusPos();
        missions.cancelMission(p.x, p.z);
        hud.updateMissions(missions.getMissions(), missions.state);
      },
      onSelectNavTarget: (target) => {
        void (async () => {
          const p = getFocusPos();
          if (Math.abs(target.x) > 1000 || Math.abs(target.z) > 1000) {
            await enable10kmExpansion(target.x, target.z);
          }
          nav.setDestination({ name: target.name, x: target.x, z: target.z }, p.x, p.z);
          interactiveMap.focusOn(target.x, target.z);
          interactiveMap.syncState(
            p.x,
            p.z,
            vehicles.getVehicles(),
            nav.getDestination(),
            nav.getRoute()
          );
          hud.showToast(`GPS Route set to ${target.name}`);
        })();
      },
      onClearNav: () => {
        const p = getFocusPos();
        nav.setDestination(null, p.x, p.z);
        interactiveMap.syncState(p.x, p.z, vehicles.getVehicles(), null, []);
      },
      onCycleTime: () => {
        const label = atmosphere.cyclePreset();
        hud.showToast(`Time set to ${label}`);
      },
      onCycleWeather: () => {
        const res = weather.cycleWeather();
        hud.showToast(`Weather: ${res.label}`);
      },
      onToggleExpandWorld: () => {
        void enable10kmExpansion();
      },
      onChangeQuality: (q) => {
        applyGraphicsQuality(q);
        hud.showToast(`Graphics Quality: ${q}`);
      },
      onChangeExtraGraphics: (opts: GraphicsExtraOptions) => {
        extraOptions = opts;
        saveExtraOptions(opts);
        postPipeline.configure(preset, extraOptions);
        hud.showToast(
          `PostFX: Adaptive ${opts.adaptiveRes ? 'ON' : 'OFF'} · Motion Blur ${
            opts.motionBlur ? 'ON' : 'OFF'
          } · DOF ${opts.depthOfField ? 'ON' : 'OFF'}`
        );
      },
      onChangeSensitivity: (s) => {
        saveSensitivity(s);
        player.setSensitivity(s);
        vehicles.setSensitivity(s);
      },
      onChangeDensity: (d: SimulationDensity) => {
        densityOpts = d;
        saveDensity(d);
        pedestrians.setDensityMultiplier(d.pedestrian);
        traffic.setDensityMultiplier(d.traffic);
      },
      onChangeAudioVolumes: (v) => {
        sound.setVolumes(v);
      },
      onTalkNpc: () => {
        if (vehicles.getActiveVehicle()) return;
        const reply = pedestrians.greetNearbyNpc(player.getPosition(), atmosphere.timeHours, weather.rainIntensity);
        if (reply) {
          hud.showToast(`${reply.npcName}: "${reply.line}"`);
        } else {
          hud.showToast('Walk near a pedestrian, vendor, or shopkeeper and press Q to talk');
        }
      },
      onMapOpened: () => {
        const p = getFocusPos();
        interactiveMap.open(p.x, p.z, vehicles.getVehicles(), nav.getDestination(), nav.getRoute());
      },
      onToggleCamera: () => {
        const mode = player.toggleCameraMode();
        vehicles.setCameraMode(mode);
        hud.showToast(`Camera: ${mode === 'first' ? 'First-Person' : 'Third-Person'}`);
      },
      onToggleMute: () => {
        const muted = sound.toggleMute();
        hud.showToast(muted ? 'Audio Muted' : 'Audio Enabled');
      },
      onBuyShopItem: (_shop, item) => {
        if (rupees < item.price) {
          hud.showToast(`Need ₹${item.price} — complete missions to earn Rupees!`);
          return false;
        }
        rupees -= item.price;
        inventory.add(item.id);
        sound.playShopChime();
        if (item.effect === 'sprint_boost') {
          player.setSprintBoost(true);
          hud.showToast(`Bought ${item.name}! Sprint Speed boosted +20%`);
        } else if (item.effect === 'vehicle_tune') {
          const tuned = vehicles.tuneActiveVehicle();
          if (tuned) {
            hud.showToast(`Tuned ${tuned}! +18% Engine Power & +20 km/h Top Speed`);
          } else {
            pendingVehicleTune = true;
            hud.showToast(`Bought ${item.name}! Applied automatically when you enter a vehicle`);
          }
        } else {
          hud.showToast(`Bought ${item.name} for ₹${item.price}`);
        }
        syncWalletHud();
        return true;
      },
      onSaveGame: () => {
        saveProgress(false);
      },
      onLoadGame: () => {
        const saved = saveSystem.load();
        if (!saved) {
          hud.showToast('No saved game found yet (press F5 to Save)');
          return;
        }
        void loadProgress(saved, false);
      },
      onClearSave: () => {
        saveSystem.clear();
        hud.setSaveStatus('Cleared');
        hud.showToast('Saved progress cleared');
      },
    },
    activeQuality,
    initialSens,
    extraOptions,
    densityOpts,
    sound.getVolumes()
  );

  function setOutfit(change: Partial<OutfitColors>) {
    const outfit = normalizeOutfit({ ...player.getOutfit(), ...change });
    player.applyOutfit(outfit);
    return saveOutfit(outfit);
  }
  installWardrobe(() => player.getOutfit()!, setOutfit);

  nav = new MinimapAndNav(hud.getMinimapCanvas(), mapLoader, scene);
  interactiveMap = new InteractiveMap(
    hud.getInteractiveMapCanvas(),
    hud.getMapHoverEl(),
    mapLoader,
    (target) => {
      void (async () => {
        const p = getFocusPos();
        if (Math.abs(target.x) > 1000 || Math.abs(target.z) > 1000) {
          await enable10kmExpansion(target.x, target.z);
        }
        nav.setDestination(target, p.x, p.z);
        interactiveMap.syncState(
          p.x,
          p.z,
          vehicles.getVehicles(),
          nav.getDestination(),
          nav.getRoute()
        );
        hud.showToast(`GPS Route set to ${target.name}`);
      })();
    }
  );

  document.getElementById('btn-map-center')!.addEventListener('click', () => {
    const p = getFocusPos();
    interactiveMap.focusOn(p.x, p.z, 0.34);
  });
  document.getElementById('btn-map-zoom-in')!.addEventListener('click', () => interactiveMap.zoomBy(1.3));
  document.getElementById('btn-map-zoom-out')!.addEventListener('click', () => interactiveMap.zoomBy(0.75));

  missions = new MissionSystem(
    scene,
    nav,
    (msg) => hud.showToast(msg),
    (amt) => {
      rupees += amt;
      sound.playShopChime();
      syncWalletHud();
    }
  );
  missions.initFromPois(mapLoader.getPois());
  hud.setPois(mapLoader.getPois());
  const shopList = shops.getShops();
  const shopPins = shopList.map((s) => ({ name: s.name, x: s.x, z: s.z }));
  nav.setShops(shopPins);
  interactiveMap.setShops(shopPins);
  hud.setShops(shopList);
  syncWalletHud();
  hud.updateMissions(missions.getMissions(), missions.state);

  const existingSave = saveSystem.load();
  if (existingSave) {
    await loadProgress(existingSave, true);
    hud.showToast(`Welcome back! Loaded save (${existingSave.savedAt}) · ₹${rupees}`);
  } else {
    hud.showToast('Living Rajkot Ready · Traffic Lights, Weather (O), Shops (B), Save (F5)');
  }

  window.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement) return;
    if (e.code === 'KeyF' && !e.repeat) {
      const result = vehicles.tryToggleVehicle(player.getPosition());
      if (result.action === 'entered' && result.vehicle) {
        player.setActive(false);
        player.enterVehicleSeat(result.vehicle);
        if (pendingVehicleTune) {
          pendingVehicleTune = false;
          vehicles.tuneActiveVehicle();
          hud.showToast(`Driving ${result.vehicle.label} (Turbo Tuned!)`);
        } else {
          hud.showToast(
            result.vehicle.isEmergency
              ? `Driving ${result.vehicle.label} (WASD · Space Brake · E Horn · U Siren)`
              : `Driving ${result.vehicle.label} (WASD · Space Brake · E Horn · ,/. Indicators)`
          );
        }
      } else if (result.action === 'exited' && result.exitPos) {
        const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(result.vehicle!.meshGroup.quaternion);
        const { x, y, z } = result.exitPos;
        player.exitVehicleTo(x, y, z, Math.atan2(-fwd.x, -fwd.z));
      } else {
        hud.showToast('Walk closer to a car, motorcycle, or auto and press F');
      }
    } else if (e.code === 'KeyE') {
      if (!vehicles.honkActive()) {
        sound.playHorn('car', 0.5);
      }
      const p = getFocusPos();
      pedestrians.notifyPlayerHorn(p.x, p.z);
    } else if (e.code === 'KeyR') {
      vehicles.flipActiveVehicle();
    } else if (e.code === 'KeyT') {
      const label = atmosphere.cyclePreset();
      hud.showToast(`Time set to ${label}`);
    } else if (e.code === 'KeyO') {
      const res = weather.cycleWeather();
      hud.showToast(`Weather: ${res.label}`);
    } else if (e.code === 'KeyV') {
      const mode = player.toggleCameraMode();
      vehicles.setCameraMode(mode);
      hud.showToast(`Camera: ${mode === 'first' ? 'First-Person' : 'Third-Person'}`);
    } else if (e.code === 'KeyN') {
      const muted = sound.toggleMute();
      hud.showToast(muted ? 'Audio Muted' : 'Audio Enabled');
    } else if (e.code === 'F5') {
      e.preventDefault();
      saveProgress(false);
    } else if (e.code === 'F9') {
      e.preventDefault();
      const saved = saveSystem.load();
      if (saved) void loadProgress(saved, false);
      else hud.showToast('No saved game found');
    }
  });

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    postPipeline.setSize(window.innerWidth, window.innerHeight);
    if (hud.isMapOpen()) {
      interactiveMap.resizeCanvas();
      interactiveMap.render();
    }
  });

  // Performance telemetry (exposed through the debug handle for local verification)
  const perfStats = {
    frameMs: 0,
    physicsMs: 0,
    renderMs: 0,
    streamMs: 0,
  };
  renderer.info.autoReset = false;

  // Expose debug handle for automated runtime verification
  // Load all 14 CC0 GLB vehicle models asynchronously and populate AI traffic + parked cars
  void vehicles.loadFleetAssets(vehicleAssets).then(() => traffic.loadFleetTraffic(vehicleAssets));
  (window as unknown as Record<string, unknown>).__RAJKOT_GAME__ = {
    getVehicleAssetStatus: () => vehicleAssets.status,
    getVehicleTelemetry: () => vehicles.getTelemetry(),
    getVehicleDiagnostics: () => vehicles.getVehicles().map(v => ({
      id: v.id, imported: Boolean(v.asset), indicator: v.indicator ?? 0,
      steering: v.steerState, throttle: v.throttleState,
      wheels: v.vehicle.wheelInfos.map(w => ({
        rotation: w.rotation, steering: w.steering, suspension: w.suspensionLength,
        grip: w.frictionSlip, brake: w.brake, engineForce: w.engineForce, contact: w.raycastResult.hasHit,
      })),
    })),
    getPerfStats: () => ({
      fps: currentFps,
      frameMs: Number(perfStats.frameMs.toFixed(2)),
      physicsMs: Number(perfStats.physicsMs.toFixed(2)),
      streamMs: Number(perfStats.streamMs.toFixed(2)),
      renderMs: Number(perfStats.renderMs.toFixed(2)),
      drawCalls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      lines: renderer.info.render.lines,
      points: renderer.info.render.points,
      geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures,
      renderedBuildings: cityBuilder.getRenderedBuildingCount(),
      physicsBodies: physics.world.bodies.length,
      attachedColliders: cityBuilder.getPhysicsDebugStats().attachedColliders,
      builtChunks: streamer.getBuiltChunkCount(),
    }),
    getMapStats: () => mapLoader.getMapDebugStats(),
    getSceneRoots: () => {
      return scene.children.map((child) => {
        let visibleMeshes = 0;
        let visibleTris = 0;
        child.traverseVisible((o) => {
          const m = o as THREE.Mesh;
          if (m.isMesh) {
            visibleMeshes++;
            const geo = m.geometry;
            const idx = geo.getIndex();
            const pos = geo.getAttribute('position');
            let c = idx ? idx.count : pos ? pos.count : 0;
            if ((m as unknown as { isInstancedMesh?: boolean }).isInstancedMesh) {
              c *= (m as unknown as { count: number }).count;
            }
            visibleTris += c / 3;
          }
        });
        return {
          name: child.name || '(unnamed)',
          type: child.type,
          children: child.children.length,
          visible: child.visible,
          visibleMeshes,
          visibleTris: Math.round(visibleTris),
        };
      });
    },
    getSceneBreakdown: (topName?: string) => {
      const out: Record<string, { meshes: number; tris: number; instanced: number; visible: boolean }> = {};
      scene.traverseVisible((obj) => {
        const mesh = obj as THREE.Mesh;
        const isLine = (obj as unknown as { isLine?: boolean }).isLine;
        if (!mesh.isMesh && !isLine) return;
        let top: THREE.Object3D = obj;
        while (top.parent && top.parent !== scene) top = top.parent;
        const key = top.name || top.type;
        if (topName && key !== topName) return;
        const geo = mesh.geometry as THREE.BufferGeometry | undefined;
        let tris = 0;
        if (geo) {
          const idx = geo.getIndex();
          const pos = geo.getAttribute('position');
          const count = idx ? idx.count : pos ? pos.count : 0;
          tris = count / 3;
        }
        let subKey = key;
        if (topName) {
          // resolve sub-group chain under the chunk group
          const chain: string[] = [];
          let cur: THREE.Object3D = obj;
          while (cur && cur !== top) {
            if (cur.name) chain.unshift(cur.name);
            cur = cur.parent!;
          }
          const matName =
            (mesh as THREE.Mesh).material && !Array.isArray((mesh as THREE.Mesh).material)
              ? ((mesh as THREE.Mesh).material as THREE.Material).type
              : 'multi';
          subKey = `${chain.join('/') || 'root'}:${(mesh as unknown as { isInstancedMesh?: boolean }).isInstancedMesh ? 'inst' : isLine ? 'line' : 'mesh'}:${matName}`;
        }
        const isInst = Boolean((mesh as unknown as { isInstancedMesh?: boolean }).isInstancedMesh);
        if (isInst) tris *= (mesh as unknown as { count: number }).count;
        const rec = out[subKey] || (out[subKey] = { meshes: 0, tris: 0, instanced: 0, visible: true });
        rec.meshes++;
        rec.tris += Math.round(tris);
        if (isInst) rec.instanced++;
      });
      return out;
    },
    getChunkDetailDebug: (chunkKey: string, groupName?: string) => {
      const root = scene.getObjectByName(`chunk-${chunkKey}`);
      if (!root) return null;
      const target = groupName ? scene.getObjectByName(`${groupName}-${chunkKey}`) ?? root : root;
      const out: { type: string; tris: number; count: number; color: string; map: boolean }[] = [];
      target.traverseVisible((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh) return;
        const geo = mesh.geometry;
        const idx = geo.getIndex();
        const pos = geo.getAttribute('position');
        const c = idx ? idx.count : pos ? pos.count : 0;
        const count = (mesh as unknown as { count?: number }).count ?? 1;
        const mat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial;
        out.push({
          type: (mesh as unknown as { isInstancedMesh?: boolean }).isInstancedMesh ? 'inst' : 'mesh',
          tris: Math.round((c / 3) * count),
          count,
          color: mat && mat.color ? `#${mat.color.getHexString()}` : '',
          map: Boolean(mat && mat.map),
        });
      });
      return out.sort((a, b) => b.tris - a.tris);
    },
    findRoute: (x1: number, z1: number, x2: number, z2: number) => {
      const t0 = performance.now();
      const route = mapLoader.findRoute(x1, z1, x2, z2);
      let dist = 0;
      for (let i = 1; i < route.length; i++) {
        dist += Math.hypot(route[i][0] - route[i - 1][0], route[i][1] - route[i - 1][1]);
      }
      return {
        points: route.length,
        distMeters: Math.round(dist),
        ms: Number((performance.now() - t0).toFixed(1)),
        first: route[0],
        last: route[route.length - 1],
      };
    },
    getRoadsInBounds: (minX: number, maxX: number, minZ: number, maxZ: number) =>
      mapLoader.getRoadsInBounds(minX, maxX, minZ, maxZ).length,
    getBuildingsInBounds: (minX: number, maxX: number, minZ: number, maxZ: number) =>
      mapLoader.getBuildingsInBounds(minX, maxX, minZ, maxZ).length,
    getCharacterState: () => player.getCharacterDebugInfo(),
    getOutfit: () => player.getOutfit(),
    setOutfit,
    getPlayerPos: () => player.getPosition(),
    getCameraPos: () => camera.position.clone(),
    getStance: () => player.getStance(),
    isCrouched: () => player.isCrouched(),
    getCameraMode: () => player.getCameraMode(),
    toggleCameraMode: () => {
      const m = player.toggleCameraMode();
      vehicles.setCameraMode(m);
      return m;
    },
    getVehiclesList: () =>
      vehicles.getVehicles().map((v) => ({
        id: v.id,
        label: v.label,
        assetKey: v.assetKey ?? v.asset?.key ?? null,
        imported: Boolean(v.asset),
        kind: v.kind,
        x: v.meshGroup.position.x,
        z: v.meshGroup.position.z,
      })),
    getActiveVehicle: () => vehicles.getActiveVehicle()?.id ?? null,
    getActiveVehicleState: () => {
      const av = vehicles.getActiveVehicle();
      if (!av) return null;
      const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(av.meshGroup.quaternion);
      return {
        id: av.id,
        x: av.meshGroup.position.x,
        z: av.meshGroup.position.z,
        fx: fwd.x,
        fz: fwd.z,
        speedKmh: vehicles.getSpeedKmh(),
      };
    },
    getQuality: () => activeQuality,
    setQuality: (q: GraphicsQuality) => applyGraphicsQuality(q),
    getRenderScale: () => postPipeline.getRenderScale(),
    setExtraGraphicsOptions: (opts: Partial<GraphicsExtraOptions>) => {
      extraOptions = { ...extraOptions, ...opts };
      postPipeline.configure(preset, extraOptions);
    },
    getLoadedDistricts: () => mapLoader.getLoadedChunks().map((c) => c.meta.district),
    getChunkStats: () => ({
      built: streamer.getBuiltChunkCount(),
      total: streamer.getTotalAvailableChunks(),
      expanded: streamer.expandedMode,
    }),
    expandFullRajkot: () => enable10kmExpansion(),
    getWeather: () => ({
      current: weather.current,
      label: weather.getLabel(),
      rainIntensity: weather.rainIntensity,
      wetness: weather.wetness,
    }),
    cycleWeather: () => weather.cycleWeather(),
    setTimeHours: (h: number) => atmosphere.setTimeHours(h),
    getTrafficSignalsNearby: (radius = 350) => {
      const p = getFocusPos();
      return traffic.getSignalsNear(p.x, p.z, radius);
    },
    getNearbyTrafficCount: () => traffic.getNearbyCount(),
    getPedestrianStats: () => ({
      active: pedestrians.getActiveCount(),
      riggedActive: pedestrians.getRiggedActiveCount(),
      busStops: pedestrians.getBusStops().length,
      vendorSpots: pedestrians.getVendorSpots().length,
      density: pedestrians.getDensityMultiplier(),
      trafficDensity: traffic.getDensityMultiplier(),
    }),
    getActivityAnchors: () => ({
      busStops: pedestrians.getBusStops(),
      vendors: pedestrians.getVendorSpots(),
      workers: pedestrians.getConstructionZones(),
    }),
    greetNearbyNpc: () => {
      if (vehicles.getActiveVehicle()) return null;
      return pedestrians.greetNearbyNpc(player.getPosition(), atmosphere.timeHours, weather.rainIntensity);
    },
    getShopStates: () =>
      shops.getShops().map((s) => ({
        id: s.id,
        name: s.name,
        openHour: s.openHour,
        closeHour: s.closeHour,
        isOpenNow: Boolean(s.isOpenNow),
      })),
    getAudioVolumes: () => sound.getVolumes(),
    setAudioVolumes: (v: Partial<ReturnType<typeof sound.getVolumes>>) => sound.setVolumes(v),
    setDensity: (d: Partial<SimulationDensity>) => {
      if (d.pedestrian !== undefined) pedestrians.setDensityMultiplier(d.pedestrian);
      if (d.traffic !== undefined) traffic.setDensityMultiplier(d.traffic);
    },
    getShops: () =>
      shops.getShops().map((s) => ({
        id: s.id,
        name: s.name,
        x: s.ringMesh.position.x,
        z: s.ringMesh.position.z,
      })),
    getWallet: () => ({ rupees, items: Array.from(inventory), sprintBoosted: player.isSprintBoosted() }),
    raycastScreen: (ndcX: number, ndcY: number) => {
      const rc = new THREE.Raycaster();
      rc.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
      const hits = rc.intersectObjects(scene.children, true).slice(0, 4);
      return hits.map((h) => {
        const chain: string[] = [];
        let cur: THREE.Object3D | null = h.object;
        while (cur && cur !== scene) {
          chain.unshift(cur.name || cur.type);
          cur = cur.parent;
        }
        const mesh = h.object as THREE.Mesh;
        const mat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial;
        mesh.geometry.computeBoundingBox();
        const bb = mesh.geometry.boundingBox!;
        const size = bb.getSize(new THREE.Vector3());
        return {
          dist: Number(h.distance.toFixed(1)),
          chain: chain.join(' > '),
          instanceId: h.instanceId ?? null,
          point: h.point ? [Number(h.point.x.toFixed(1)), Number(h.point.y.toFixed(1)), Number(h.point.z.toFixed(1))] : null,
          mat: mat ? { color: mat.color ? `#${mat.color.getHexString()}` : '', map: Boolean(mat.map), type: mat.type } : null,
          geoSize: [Number(size.x.toFixed(2)), Number(size.y.toFixed(2)), Number(size.z.toFixed(2))],
          geoType: mesh.geometry.type,
        };
      });
    },
    teleportPlayer: (x: number, z: number, yaw = 0) => {
      const activeV = vehicles.getActiveVehicle();
      if (activeV) return false;
      player.restorePose(x, 1.4, z, yaw);
      cityBuilder.syncPhysicsProximity(x, z, true);
      return true;
    },
    teleportToRoad: (x: number, z: number, yaw?: number) => {
      if (vehicles.getActiveVehicle()) return false;
      const road = mapLoader.findNearestRoadInfo(x, z, true);
      player.restorePose(road.x, 0.6, road.z, yaw ?? road.heading + Math.PI);
      cityBuilder.syncPhysicsProximity(road.x, road.z, true);
      return { x: road.x, z: road.z, name: road.name };
    },
    saveGame: () => saveProgress(false),
    loadGame: async () => {
      const d = saveSystem.load();
      if (!d) return false;
      await loadProgress(d, false);
      return true;
    },
  };

  let lastTime = performance.now();
  let hudTimer = 0;
  let autosaveTimer = 0;
  let frameCount = 0;
  let fpsTimer = 0;
  let currentFps = 60;
  let lastMissionSig = '';
  const camRightVec = new THREE.Vector3();

  function animate(now: number): void {
    requestAnimationFrame(animate);
    const rawFrameMs = Math.max(0, now - lastTime);
    const dt = Math.min(rawFrameMs / 1000, 0.05);
    lastTime = now;
    perfStats.frameMs = perfStats.frameMs * 0.92 + Math.min(rawFrameMs, 250) * 0.08;
    renderer.info.reset();

    const physicsStart = performance.now();
    physics.step(dt);
    perfStats.physicsMs = perfStats.physicsMs * 0.9 + (performance.now() - physicsStart) * 0.1;
    const focusPos = getFocusPos();
    weather.update(dt, focusPos.x, focusPos.z, atmosphere.nightFactor);
    const nightFactor = atmosphere.update(
      dt,
      focusPos.x,
      focusPos.z,
      weather.cloudCover,
      weather.rainIntensity,
      weather.lightningFlash
    );
    cityBuilder.setNightFactor(nightFactor, focusPos.x, focusPos.z);
    cityBuilder.setWeatherWetness(weather.wetness);

    player.update(dt, camera);
    vehicles.update(dt, camera, nightFactor);
    player.updateInVehicle(dt);
    const activeV = vehicles.getActiveVehicle();
    const curSpeedKmh = activeV ? vehicles.getSpeedKmh() : 0;
    postPipeline.updateAdaptiveAndMotion(dt, curSpeedKmh, nightFactor);

    camRightVec.set(1, 0, 0).applyQuaternion(camera.quaternion);
    const vehObstacles = traffic.getVehicleObstacles();
    if (activeV) {
      const avVel = activeV.chassisBody.velocity;
      vehObstacles.push({
        x: activeV.meshGroup.position.x,
        z: activeV.meshGroup.position.z,
        vx: avVel.x,
        vz: avVel.z,
        speed: curSpeedKmh / 3.6,
        radius: 2.6,
      });
    }
    pedestrians.update(
      dt,
      focusPos,
      camera.position,
      camRightVec,
      atmosphere.timeHours,
      weather.rainIntensity,
      vehObstacles,
      traffic
    );
    traffic.setExternalPedestrians(pedestrians.getPedestriansSnapshot());
    traffic.update(dt, focusPos, nightFactor, atmosphere.timeHours, camRightVec);
    shops.update(dt, atmosphere.timeHours);
    missions.update(dt, focusPos.x, focusPos.z);
    sound.updateAmbience(
      dt,
      weather.rainIntensity,
      nightFactor,
      traffic.getNearbyCount(),
      pedestrians.getActiveCount(),
      curSpeedKmh
    );

    autosaveTimer += dt;
    if (autosaveTimer >= 30) {
      autosaveTimer = 0;
      saveProgress(true);
    }

    // Auto-enable 10x10 km chunk streaming when player drives near the 2x2 km core boundary
    if (!streamer.expandedMode && (Math.abs(focusPos.x) > 850 || Math.abs(focusPos.z) > 850)) {
      void enable10kmExpansion();
    }

    // Stream nearby 1 km x 1 km chunks & update 3-tier LOD
    const streamStart = performance.now();
    streamer.update(dt, focusPos.x, focusPos.z, preset.districtViewDistance);
    perfStats.streamMs = perfStats.streamMs * 0.9 + (performance.now() - streamStart) * 0.1;

    let headingRad = player.getCameraYaw();
    if (activeV) {
      const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(activeV.meshGroup.quaternion);
      headingRad = Math.atan2(-fwd.x, -fwd.z);
    }

    const activeWp = missions.getActiveWaypoint();
    nav.update(dt, focusPos.x, focusPos.z, headingRad, vehicles.getVehicles(), activeWp);
    if (hud.isMapOpen()) {
      interactiveMap.resizeCanvas();
    }

    frameCount++;
    fpsTimer += Math.min(rawFrameMs / 1000, 1);
    if (fpsTimer >= 0.5) {
      currentFps = Math.round(frameCount / fpsTimer);
      frameCount = 0;
      fpsTimer = 0;
    }

    hudTimer += dt;
    if (hudTimer >= 0.16) {
      hudTimer = 0;
      const roadInfo = mapLoader.findNearestRoadInfo(focusPos.x, focusPos.z);
      const tel = activeV ? vehicles.getTelemetry() : null;
      const speedKmh = activeV
        ? tel!.speedKmh
        : Math.round(Math.hypot(player.body.velocity.x, player.body.velocity.z) * 3.6);

      const dest = nav.getDestination();
      const navDist = dest ? Math.hypot(dest.x - focusPos.x, dest.z - focusPos.z) : null;

      const cx = Math.floor(focusPos.x / 1000);
      const cz = Math.floor(focusPos.z / 1000);
      const sectorLabel = `Sector (${cx}, ${cz}) · ${streamer.getBuiltChunkCount()}/${streamer.getTotalAvailableChunks()} km² streamed`;

      hud.setNearbyShop(activeV ? null : shops.getNearbyShop(focusPos.x, focusPos.z));
      hud.setNearbyNpc(activeV ? null : pedestrians.getInteractableNear(player.getPosition()));

      hud.updateFrame({
        street: roadInfo.name,
        district: sectorLabel,
        timeStr: atmosphere.getFormattedTime(),
        weatherLabel: weather.getLabel(),
        nightFactor,
        fps: currentFps,
        quality: activeQuality,
        speedKmh,
        vehicleLabel: activeV ? activeV.label : 'On Foot',
        gearOrStance: activeV ? `Gear ${tel!.gearLabel}` : player.getStance(),
        rpmNorm: activeV ? tel!.rpmNorm : Math.min(1, speedKmh / 45),
        isBraking: activeV ? tel!.isBraking : false,
        cameraMode: player.getCameraMode(),
        muted: sound.isMuted(),
        navDistMeters: navDist,
        navName: dest?.name ?? null,
      });

      const missionSig = `${missions.state.active?.id ?? 'none'}-${missions.state.waypointIndex}-${
        missions.state.active ? Math.ceil(missions.state.timeRemaining) : 0
      }-${missions.state.completedIds.size}`;
      if (missionSig !== lastMissionSig) {
        lastMissionSig = missionSig;
        hud.updateMissions(missions.getMissions(), missions.state);
      }
    }

    const renderStart = performance.now();
    postPipeline.render();
    perfStats.renderMs = perfStats.renderMs * 0.9 + (performance.now() - renderStart) * 0.1;
  }

  requestAnimationFrame(animate);
}

initGame().catch((err) => {
  console.error('Failed to initialize Rajkot 3D Open World:', err);
});
