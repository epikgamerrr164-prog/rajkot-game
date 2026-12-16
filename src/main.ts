import './style.css';
import { MobileControls } from './mobile/MobileControls';
import { isMobileDevice, resetTouchInput, touchInput } from './mobile/MobileInput';
import { capSceneTextures } from './mobile/TextureBudget';
import { setupPWA } from './mobile/PWA';
import { loadOutfit, saveOutfit, normalizeOutfit, type OutfitColors } from './player/OutfitConfig';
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
import { InteractiveMap, type MapLayerFilters } from './ui/InteractiveMap';
import { MissionSystem } from './missions/MissionSystem';
import { HUD, type HUDMissionEntry, type PauseSection, type UIMode } from './ui/HUD';
import { SoundEngine } from './audio/SoundEngine';
import { WeatherSystem } from './environment/WeatherSystem';
import { ShopSystem } from './world/ShopSystem';
import { SaveSystem, type RajkotSaveData, type SaveSlotId } from './state/SaveSystem';
import { LandmarkDiscovery } from './state/LandmarkDiscovery';
import { OUT_OF_BOUNDS_LANDMARKS, RAJKOT_LANDMARKS } from './world/LandmarkCatalog';
import {
  QUALITY_PRESETS,
  type GraphicsExtraOptions,
  type GraphicsQuality,
  type SimulationDensity,
} from './graphics/GraphicsConfig';
import {
  loadGameSettings,
  presetToGraphicsDefaults,
  saveGameSettings,
  type DensityOption,
  type PersistedGameSettings,
} from './state/GameSettings';
import { PostProcessingPipeline } from './graphics/PostProcessingPipeline';
import { DevMapTools } from './dev/DevMapTools';

async function initGame(): Promise<void> {
  const app = document.getElementById('app')!;
  const mobileDevice = isMobileDevice();
  document.body.classList.toggle('mobile-device', mobileDevice);
  setupPWA();
  let mobileControls: MobileControls | undefined;
  let contextLost = false;
  const uiRoot = document.createElement('div');
  uiRoot.id = 'ui-root';

  let gameSettings: PersistedGameSettings = loadGameSettings();
  let activeQuality: GraphicsQuality = gameSettings.graphics.preset;
  let preset = { ...QUALITY_PRESETS[activeQuality] };
  let extraOptions: GraphicsExtraOptions = {
    adaptiveRes: gameSettings.graphics.adaptiveRes,
    motionBlur: false,
    depthOfField: false,
  };

  // 1. Renderer
  const renderer = new THREE.WebGLRenderer({
    antialias: !mobileDevice,
    powerPreference: 'high-performance',
  });
  renderer.shadowMap.enabled = preset.shadowsEnabled;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  app.appendChild(renderer.domElement);
  app.appendChild(uiRoot);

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
  await cityBuilder.loadGeographicTerrain();
  const sound = new SoundEngine();
  const atmosphere = new AtmosphereSystem(scene, renderer, sunLight, hemiLight);
  const weather = new WeatherSystem(scene, sound);
  const traffic = new TrafficSystem(scene, physics, mapLoader, sound);
  const pedestrians = new PedestrianManager(scene, mapLoader, sound);
  pedestrians.setFenceColliders(cityBuilder.fenceColliders);
  const shops = new ShopSystem(scene);
  const discovery = new LandmarkDiscovery();
  const postPipeline = new PostProcessingPipeline(renderer, scene, camera);
  sound.setVolumes(gameSettings.audio);

  let uiMode: UIMode = 'loading';
  let nav!: MinimapAndNav;
  let interactiveMap!: InteractiveMap;
  let missions!: MissionSystem;
  let player!: PlayerController;
  let vehicles!: VehicleManager;
  let hud!: HUD;
  let devMapTools!: DevMapTools;
  let rupeeCount = 1250;
  let pendingVehicleTune = false;
  let streamerReady = false;
  const inventory = new Set<string>();

  function getFocusPos(): THREE.Vector3 {
    const activeV = vehicles?.getActiveVehicle?.();
    if (activeV) return activeV.meshGroup.position;
    return player ? player.getPosition() : new THREE.Vector3(-30, 0, -370);
  }

  function densityToScale(d: DensityOption): number {
    return d === 'low' ? 0.5 : d === 'high' ? 1.45 : 1.0;
  }

  function buildMissionEntries(): HUDMissionEntry[] {
    if (!missions) return [];
    return missions.getMissions().map((m) => ({
      id: m.id,
      title: m.title,
      description: m.description,
      rewardRupees: m.rewardRupees ?? 250,
      waypointsCount: m.waypoints.length,
      currentStage: missions.state.active?.id === m.id ? missions.state.waypointIndex : 0,
      completed: missions.state.completedIds.has(m.id),
      active: missions.state.active?.id === m.id,
    }));
  }

  function syncInputLock(): void {
    const unlocked =
      uiMode === 'playing' &&
      hud.getActiveSection() === 'none' &&
      !devMapTools?.isOpen() &&
      !mobileControls?.isCustomizing();
    player?.setInputEnabled(unlocked);
    vehicles?.setInputEnabled(unlocked);
    mobileControls?.setState(unlocked && !contextLost, Boolean(vehicles?.getActiveVehicle()));
    sound.setMenuMusicPlaying(uiMode === 'menu' || uiMode === 'paused');
  }

  function setGameMode(nextMode: UIMode): void {
    uiMode = nextMode;
    hud.setMode(nextMode);
    syncInputLock();
    if (nextMode === 'playing' && streamerReady) {
      player.setActive(!vehicles.getActiveVehicle());
    }
  }

  function setOutfit(change: Partial<OutfitColors>): boolean {
    const outfit = normalizeOutfit({ ...player.getOutfit(), ...change });
    player.applyOutfit(outfit);
    hud.setOutfit(outfit);
    return saveOutfit(outfit);
  }

  function applyGameSettings(next: PersistedGameSettings): void {
    gameSettings = JSON.parse(JSON.stringify(next)) as PersistedGameSettings;
    saveGameSettings(gameSettings);

    activeQuality = mobileDevice && gameSettings.mobile.batterySaver ? 'MOBILE_LOW' : gameSettings.graphics.preset;
    const base = QUALITY_PRESETS[activeQuality];
    const shMap: Record<PersistedGameSettings['graphics']['shadowQuality'], { enabled: boolean; size: number }> = {
      off: { enabled: false, size: 512 },
      low: { enabled: true, size: 1024 },
      medium: { enabled: true, size: 2048 },
      high: { enabled: true, size: 3072 },
    };
    const anisoMap: Record<PersistedGameSettings['graphics']['textureQuality'], number> = {
      low: 1,
      medium: 2,
      high: 4,
      ultra: 8,
    };
    const sh = shMap[gameSettings.graphics.shadowQuality];
    preset = {
      ...base,
      shadowsEnabled: sh.enabled,
      shadowMapSize: sh.size,
      anisotropy: anisoMap[gameSettings.graphics.textureQuality],
      msaaSamples: gameSettings.graphics.antiAliasing ? Math.max(2, base.msaaSamples || 4) : 0,
      districtViewDistance: gameSettings.graphics.renderDistance,
      useEnvReflections: gameSettings.graphics.reflections,
      useAO: gameSettings.graphics.ambientOcclusion,
    };
    if (activeQuality.startsWith('MOBILE_')) {
      preset.shadowsEnabled = base.shadowsEnabled && sh.enabled;
      preset.shadowMapSize = Math.min(base.shadowMapSize, sh.size);
      preset.msaaSamples = 0;
      preset.useAO = false;
      preset.useEnvReflections = false;
    }
    camera.far = activeQuality.startsWith('MOBILE_') ? preset.districtViewDistance : 7500;
    camera.updateProjectionMatrix();
    streamer?.setMobileBudget(mobileDevice || activeQuality.startsWith('MOBILE_'));
    mobileControls?.configure(gameSettings.mobile);
    extraOptions = {
      adaptiveRes: gameSettings.graphics.adaptiveRes,
      motionBlur: false,
      depthOfField: false,
    };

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
    const mobilePreset = activeQuality.startsWith('MOBILE_');
    const mixerBudget = mobilePreset ? 3 : activeQuality === 'LOW' ? 8 : activeQuality === 'MEDIUM' ? 12 : activeQuality === 'HIGH' ? 16 : 22;
    pedestrians.setLimits(preset.pedestrianCount + (mobilePreset ? 0 : 14), mixerBudget);
    pedestrians.setDensityMultiplier(densityToScale(gameSettings.graphics.pedestrianDensity));
    traffic.setDensityMultiplier(densityToScale(gameSettings.graphics.trafficDensity));

    postPipeline.setManualRenderScale(gameSettings.graphics.adaptiveRes ? null : gameSettings.graphics.renderScale);
    postPipeline.configure(preset, extraOptions);
    postPipeline.setTargetFps(mobileDevice ? (gameSettings.mobile.batterySaver ? 30 : gameSettings.mobile.fpsLimit) : 60);
    if (mobileDevice) capSceneTextures(scene, activeQuality === 'MOBILE_HIGH' ? 512 : 256);

    sound.setVolumes(gameSettings.audio);
    if (player) {
      player.setSensitivity(gameSettings.controls.mouseSensitivity);
      player.setInvertMouseY(gameSettings.controls.invertMouseY);
      player.setControllerEnabled(gameSettings.controls.controllerEnabled);
      player.setKeyBindings(gameSettings.controls.bindings);
    }
    if (vehicles) {
      vehicles.setSensitivity(gameSettings.controls.cameraSensitivity);
      vehicles.setInvertMouseY(gameSettings.controls.invertMouseY);
      vehicles.setControllerEnabled(gameSettings.controls.controllerEnabled);
      vehicles.setKeyBindings(gameSettings.controls.bindings);
    }
    hud?.setSettings(gameSettings);
  }

  function applyGraphicsQuality(q: GraphicsQuality): void {
    gameSettings.graphics = presetToGraphicsDefaults(q);
    applyGameSettings(gameSettings);
  }

  async function enable10kmExpansion(targetX?: number, targetZ?: number): Promise<void> {
    const p = getFocusPos();
    if (!streamer.expandedMode) {
      streamer.enableFull10kmStreaming(p.x, p.z);
      hud.setMapExpanded(true);
      hud.showToast('10×10 km Rajkot Map Streaming Enabled (Cached Locally)');
    }
    if (targetX !== undefined && targetZ !== undefined) {
      await streamer.preloadAreaRadius(targetX, targetZ, 1);
    }
  }

  function buildSavePayload(slotId: SaveSlotId): RajkotSaveData {
    const pPos = player.getPosition();
    const av = vehicles.getActiveVehicle();
    const focus = getFocusPos();
    const road = mapLoader.findNearestRoadInfo(focus.x, focus.z);
    const dest = nav.getDestination();
    return {
      version: 2,
      slotId,
      savedAt: new Date().toISOString(),
      locationName: road.name || 'Race Course Ring Rd',
      player: {
        x: pPos.x,
        y: pPos.y,
        z: pPos.z,
        yaw: player.getCameraYaw(),
      },
      health: player.getHealth(),
      stamina: player.getStamina(),
      vehicleId: av?.id ?? null,
      vehiclePos: av
        ? {
            x: av.chassisBody.position.x,
            y: av.chassisBody.position.y,
            z: av.chassisBody.position.z,
            yaw: new THREE.Euler().setFromQuaternion(av.meshGroup.quaternion, 'YXZ').y,
          }
        : null,
      vehicleFuel: av ? vehicles.getActiveFuel() : 100,
      timeHours: atmosphere.timeHours,
      weather: weather.current,
      rupees: rupeeCount,
      completedMissions: Array.from(missions.state.completedIds),
      discoveredLandmarks: discovery.getDiscoveredIds(),
      activeMissionId: missions.state.active?.id ?? null,
      activeMissionStage: missions.state.waypointIndex,
      waypoint: dest ? { x: dest.x, z: dest.z, label: dest.name } : null,
      expanded10km: streamer.expandedMode,
      outfit: player.getOutfit() ?? undefined,
    };
  }

  function saveToSlot(slotId: SaveSlotId, silent = false): boolean {
    if (!streamerReady) return false;
    const ok = SaveSystem.saveToSlot(slotId, buildSavePayload(slotId));
    if (ok) {
      hud.setSaveSlots(SaveSystem.getAllSlots());
      if (!silent) hud.showToast(`Saved progress to ${slotId === 'autosave' ? 'Autosave' : slotId.toUpperCase()}`);
    }
    return ok;
  }

  async function loadFromData(data: RajkotSaveData, silent = false): Promise<void> {
    rupeeCount = data.rupees ?? 1250;
    atmosphere.setTimeHours(data.timeHours ?? 10.5);
    weather.setWeather(data.weather ?? 'clear');
    missions.setCompletedIds(data.completedMissions ?? []);
    if (Array.isArray(data.discoveredLandmarks)) {
      discovery.setDiscoveredIds(data.discoveredLandmarks);
      interactiveMap?.setDiscoveredIds(data.discoveredLandmarks);
      hud?.setDiscoveredLandmarks(data.discoveredLandmarks);
    }
    if (data.outfit) {
      setOutfit(data.outfit);
    }
    player.setVitals(data.health ?? 100, data.stamina ?? 100);
    if (data.expanded10km && !streamer.expandedMode) {
      await enable10kmExpansion(data.player.x, data.player.z);
    }
    if (data.vehicleId && data.vehiclePos) {
      const restored = vehicles.enterVehicleById(
        data.vehicleId,
        data.vehiclePos.x,
        data.vehiclePos.y,
        data.vehiclePos.z,
        data.vehiclePos.yaw
      );
      if (restored) {
        if (typeof data.vehicleFuel === 'number') vehicles.setActiveFuel(data.vehicleFuel);
        player.setActive(false);
        player.enterVehicleSeat(restored, true);
      }
    } else {
      if (vehicles.getActiveVehicle()) {
        vehicles.tryToggleVehicle(player.getPosition());
      }
      player.setActive(true);
      player.restorePose(data.player.x, data.player.y, data.player.z, data.player.yaw);
    }
    if (data.waypoint) {
      const f = getFocusPos();
      nav.setDestination({ name: data.waypoint.label, x: data.waypoint.x, z: data.waypoint.z }, f.x, f.z);
    }
    hud.setMissions(buildMissionEntries());
    setGameMode('playing');
    if (!silent) hud.showToast(`Loaded save (${data.locationName || 'Rajkot'})`);
  }

  let resetSpawn!: () => void;

  hud = new HUD(uiRoot, gameSettings, loadOutfit(), {
    onNewGame: () => {
      discovery.reset();
      interactiveMap?.setDiscoveredIds([]);
      hud?.setDiscoveredLandmarks([]);
      resetSpawn?.();
      setGameMode('playing');
      hud.showToast('New Game started · Explore Rajkot');
    },
    onContinueGame: () => {
      const latest = SaveSystem.getLatestSave();
      if (latest) {
        void loadFromData(latest.data, false);
      } else {
        setGameMode('playing');
      }
    },
    onFreeRoam: () => {
      resetSpawn?.();
      setGameMode('playing');
      hud.showToast('Free Roam active · Press M for Map, F near vehicles');
    },
    onResumeGame: () => {
      setGameMode('playing');
    },
    onReturnToMainMenu: () => {
      saveToSlot('autosave', true);
      setGameMode('menu');
    },
    onRequestPause: () => {
      setGameMode('paused');
    },
    onSettingsChanged: (next) => {
      applyGameSettings(next);
    },
    onPresetSelected: (q) => {
      applyGraphicsQuality(q);
      hud.showToast(`Graphics Preset: ${q}`);
    },
    onToggleFullscreen: () => {
      if (!document.fullscreenElement) {
        void document.documentElement.requestFullscreen?.().catch(() => {
          hud.showToast('Fullscreen permission unavailable in this browser context');
        });
      } else {
        void document.exitFullscreen?.().catch(() => {});
      }
    },
    onSetWeather: (w) => {
      if (w === 'auto') {
        hud.showToast('Dynamic weather cycle active');
      } else {
        weather.setWeather(w);
        hud.showToast(`Weather set to ${weather.getLabel()}`);
      }
    },
    onSetTimeHours: (hours) => {
      atmosphere.setTimeHours(hours);
    },
    onExpandMap: () => {
      void enable10kmExpansion();
    },
    onFocusLandmark: (poi) => {
      void (async () => {
        const p = getFocusPos();
        if (Math.abs(poi.x) > 1000 || Math.abs(poi.z) > 1000) {
          await enable10kmExpansion(poi.x, poi.z);
        }
        nav.setDestination({ name: poi.name, x: poi.x, z: poi.z }, p.x, p.z);
        interactiveMap.focusOn(poi.x, poi.z);
        interactiveMap.syncState(p.x, p.z, vehicles.getVehicles(), nav.getDestination(), nav.getRoute());
        hud.showToast(`GPS Route set to ${poi.name}`);
      })();
    },
    onClearWaypoint: () => {
      const p = getFocusPos();
      nav.setDestination(null, p.x, p.z);
      interactiveMap.syncState(p.x, p.z, vehicles.getVehicles(), null, []);
      hud.showToast('Waypoint cleared');
    },
    onMapFiltersChanged: (filters: MapLayerFilters) => {
      interactiveMap.setFilters(filters);
    },
    onMapZoom: (factor) => {
      interactiveMap.zoomBy(factor);
    },
    onMapCenterPlayer: () => {
      const p = getFocusPos();
      interactiveMap.focusOn(p.x, p.z, 0.34);
    },
    onStartMission: (id) => {
      const start = () => {
        const p = getFocusPos();
        missions.startMission(id, p.x, p.z);
        hud.setMissions(buildMissionEntries());
        setGameMode('playing');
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
      hud.setMissions(buildMissionEntries());
    },
    onOutfitChange: (o) => {
      player?.applyOutfit(o);
    },
    onOutfitSave: (o) => {
      setOutfit(o);
      hud.setSaveSlots(SaveSystem.getAllSlots());
    },
    onSaveSlot: (slotId) => {
      saveToSlot(slotId, false);
    },
    onLoadSlot: (slotId) => {
      const data = SaveSystem.loadFromSlot(slotId);
      if (!data) {
        hud.showToast('Empty save slot');
        return;
      }
      void loadFromData(data, false);
    },
    onDeleteSlot: (slotId) => {
      SaveSystem.deleteSlot(slotId);
      hud.setSaveSlots(SaveSystem.getAllSlots());
      hud.showToast('Save slot deleted');
    },
    onBuyShopItem: (_shop, item) => {
      if (rupeeCount < item.price) {
        hud.showToast(`Need ₹${item.price} — complete missions to earn Rupees!`);
        return false;
      }
      rupeeCount -= item.price;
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
          hud.showToast(`Bought ${item.name}! Applied automatically on entering a vehicle`);
        }
      } else {
        hud.showToast(`Bought ${item.name} for ₹${item.price}`);
      }
      return true;
    },
    onModalStateChanged: () => {
      if (uiMode === 'playing' || uiMode === 'paused') {
        const p = getFocusPos();
        if (hud.getActiveSection() === 'map') {
          interactiveMap?.open(p.x, p.z, vehicles.getVehicles(), nav.getDestination(), nav.getRoute());
        }
      }
      syncInputLock();
    },
    onCustomizeMobileHud: () => {
      const mc = ensureMobileControls();
      setGameMode('playing');
      mc.openCustomizer(Boolean(vehicles.getActiveVehicle()));
      syncInputLock();
    },
  });

  const streamer = new ChunkStreamer(mapLoader, cityBuilder, () => {
    if (mobileDevice) capSceneTextures(scene, activeQuality === 'MOBILE_HIGH' ? 512 : 256);
    traffic.refreshRoadNodes();
    if (hud?.getActiveSection() === 'map') {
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
  streamer.setMobileBudget(mobileDevice);

  // Boot with geographically accurate 2 km x 2 km Rajkot core (real chunk/model loading progress)
  await streamer.initStarter2x2((frac, detail) => {
    hud.setLoadingProgress(frac, detail);
  });

  hud.setLoadingProgress(0.84, 'Spawning Rajkot vehicles, citizen AI & street shops...');

  // Spawn third-person player on Race Course Ring Road inside the 2x2 km core
  const spawnRoad = mapLoader.findNearestRoadInfo(-30, -370, true);
  player = new PlayerController(
    scene,
    physics,
    renderer.domElement,
    sound,
    spawnRoad.x,
    spawnRoad.z,
    loadOutfit()
  );
  player.snapBehind(spawnRoad.heading + Math.PI);
  cityBuilder.syncPhysicsProximity(spawnRoad.x, spawnRoad.z, true);

  // Drivable cars, motorcycles & auto-rickshaws parked cleanly along Race Course Ring Road & Jubilee/Shastri
  vehicles = new VehicleManager(scene, physics, renderer.domElement, sound);
  const vehicleAssets = new VehicleAssets(renderer);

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

  applyGameSettings(gameSettings);

  // 4. HUD, Minimap, Interactive Map, GPS, Shops, Save/Load & Missions
  shops.initNearRoads(mapLoader, spawnRoad.x, spawnRoad.z);
  pedestrians.initCityActivity(shops.getShops());
  traffic.setActivityAnchors(pedestrians.getBusStops(), pedestrians.getVendorSpots());
  pedestrians.setDensityMultiplier(densityToScale(gameSettings.graphics.pedestrianDensity));
  traffic.setDensityMultiplier(densityToScale(gameSettings.graphics.trafficDensity));

  resetSpawn = () => {
    if (vehicles.getActiveVehicle()) {
      vehicles.tryToggleVehicle(player.getPosition());
    }
    player.setActive(true);
    player.restorePose(spawnRoad.x, 0.12, spawnRoad.z, spawnRoad.heading + Math.PI);
    player.setVitals(100, 100);
    cityBuilder.syncPhysicsProximity(spawnRoad.x, spawnRoad.z, true);
  };

  nav = new MinimapAndNav(hud.getMinimapCanvas(), mapLoader, scene);
  devMapTools = new DevMapTools({
    mapLoader,
    cityBuilder,
    streamer,
    getPlayerPose: () => {
      const p = getFocusPos();
      return { x: p.x, y: p.y, z: p.z, yaw: 0 };
    },
    teleportPlayer: (x, z, yaw = 0) => {
      player.restorePose(x, 1.4, z, yaw);
      cityBuilder.syncPhysicsProximity(x, z, true);
    },
    onVisibilityChange: () => syncInputLock(),
    onReloadComplete: (rebuilt) => {
      traffic.refreshRoadNodes();
      hud.showToast(`Manual corrections reloaded (${rebuilt} active chunks rebuilt)`);
    },
  });
  interactiveMap = new InteractiveMap(
    hud.getMapCanvas(),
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

  missions = new MissionSystem(
    scene,
    nav,
    (msg) => hud.showToast(msg),
    (amt) => {
      rupeeCount += amt;
      sound.playShopChime();
    }
  );
  missions.initFromPois(mapLoader.getPois());
  hud.setPois(mapLoader.getPois());
  const initialDiscovered = discovery.getDiscoveredIds();
  interactiveMap.setDiscoveredIds(initialDiscovered);
  hud.setDiscoveredLandmarks(initialDiscovered);
  const shopList = shops.getShops();
  const shopPins = shopList.map((s) => ({ name: s.name, x: s.x, z: s.z }));
  nav.setShops(shopPins);
  interactiveMap.setShops(shopPins);
  hud.setMissions(buildMissionEntries());
  hud.setSaveSlots(SaveSystem.getAllSlots());

  window.addEventListener('keydown', (e) => {
    if (
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLTextAreaElement ||
      e.target instanceof HTMLSelectElement
    ) {
      if (e.code === 'Escape') {
        (e.target as HTMLElement).blur();
      } else {
        return;
      }
    }

    const kb = gameSettings.controls.bindings;

    if (e.code === 'Escape' && !e.repeat) {
      e.preventDefault();
      if (devMapTools?.isOpen()) {
        devMapTools.hide();
        return;
      }
      hud.handleEscape();
      return;
    }

    if (e.code === 'F4' && !e.repeat) {
      e.preventDefault();
      if (uiMode === 'playing' || uiMode === 'paused') {
        devMapTools?.toggle();
      }
      return;
    }

    if ((e.code === kb.debug || e.code === 'F3') && !e.repeat) {
      e.preventDefault();
      hud.toggleDebugOverlay();
      return;
    }

    if (devMapTools?.isOpen() || uiMode !== 'playing' || hud.getActiveSection() !== 'none') {
      if (e.code === kb.map && hud.getActiveSection() === 'map' && !e.repeat) {
        e.preventDefault();
        // ESC-equivalent close: returns to pause menu when opened from pause, otherwise to gameplay/menu.
        hud.closeSubModal();
      }
      return;
    }

    if (e.code === kb.interact && !e.repeat) {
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
              ? `Driving ${result.vehicle.label} (${gameSettings.controls.bindings.horn.replace('Key', '')} Horn · U Siren)`
              : `Driving ${result.vehicle.label} (${gameSettings.controls.bindings.interact.replace('Key', '')} Exit · Space Brake)`
          );
        }
      } else if (result.action === 'exited' && result.exitPos) {
        const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(result.vehicle!.meshGroup.quaternion);
        const { x, y, z } = result.exitPos;
        player.exitVehicleTo(x, y, z, Math.atan2(-fwd.x, -fwd.z));
      } else {
        hud.showToast(`Walk closer to a car, motorcycle, or auto and press ${gameSettings.controls.bindings.interact.replace('Key', '')}`);
      }
    } else if (e.code === kb.shop && !e.repeat) {
      const nearShop = vehicles.getActiveVehicle() ? null : shops.getNearbyShop(player.getPosition().x, player.getPosition().z);
      if (nearShop) {
        hud.openShopModal(nearShop);
      }
    } else if (e.code === kb.talk && !e.repeat) {
      if (!vehicles.getActiveVehicle()) {
        const reply = pedestrians.greetNearbyNpc(player.getPosition(), atmosphere.timeHours, weather.rainIntensity);
        if (reply) {
          hud.showDialogue(reply.npcName, reply.line);
        } else {
          hud.showToast('Walk near a citizen, vendor, or shopkeeper to greet them');
        }
      }
    } else if (e.code === kb.horn && !e.repeat) {
      if (!vehicles.honkActive()) {
        sound.playHorn('car', 0.5);
      }
      const p = getFocusPos();
      pedestrians.notifyPlayerHorn(p.x, p.z);
    } else if (e.code === kb.map && !e.repeat) {
      hud.openSection('map', false);
    } else if (e.code === kb.missions && !e.repeat) {
      hud.openSection('missions', false);
    } else if (e.code === kb.wardrobe && !e.repeat) {
      hud.openSection('character', false);
    } else if (e.code === 'KeyR' && !e.repeat) {
      vehicles.flipActiveVehicle();
    } else if (e.code === 'KeyT' && !e.repeat) {
      const label = atmosphere.cyclePreset();
      hud.showToast(`Time set to ${label}`);
    } else if (e.code === 'KeyO' && !e.repeat) {
      const res = weather.cycleWeather();
      hud.showToast(`Weather: ${res.label}`);
    } else if (e.code === kb.camera && !e.repeat) {
      const mode = player.toggleCameraMode();
      vehicles.setCameraMode(mode);
      hud.showToast(`Camera: ${mode === 'first' ? 'First-Person' : 'Third-Person'}`);
    } else if (e.code === 'KeyN' && !e.repeat) {
      const muted = sound.toggleMute();
      hud.showToast(muted ? 'Audio Muted' : 'Audio Enabled');
    } else if (e.code === 'F5') {
      e.preventDefault();
      saveToSlot('slot1', false);
    } else if (e.code === 'F9') {
      e.preventDefault();
      const latest = SaveSystem.getLatestSave();
      if (latest) void loadFromData(latest.data, false);
      else hud.showToast('No saved game found');
    }
  });

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    postPipeline.setSize(window.innerWidth, window.innerHeight);
    if (hud.getActiveSection() === 'map') {
      interactiveMap.resizeCanvas();
      interactiveMap.render();
    }
  });

  function syncMobileContext(): void {
    if (!mobileControls || !player || !vehicles) return;
    const activeV = vehicles.getActiveVehicle();
    const pPos = player.getPosition();
    let nearVehicle = false;
    if (!activeV) {
      for (const v of vehicles.getVehicles()) {
        if (Math.hypot(v.chassisBody.position.x - pPos.x, v.chassisBody.position.z - pPos.z) < 5.5) {
          nearVehicle = true;
          break;
        }
      }
    }
    const nearShop = !activeV && Boolean(shops.getNearbyShop(pPos.x, pPos.z));
    const nearNpc = !activeV && !nearShop && Boolean(pedestrians.getInteractableNear(pPos));
    mobileControls.setContext({
      nearVehicle,
      nearShop,
      nearNpc,
      hasSiren: Boolean(activeV?.isEmergency),
      sirenOn: Boolean(activeV?.isEmergency && activeV?.sirenOn),
      crouched: player.isCrouched(),
      sprinting: touchInput.sprint,
    });
  }

  function ensureMobileControls(): MobileControls {
    if (mobileControls) return mobileControls;
    mobileControls = new MobileControls(
      gameSettings.mobile,
      (action) => {
        if (action === 'siren') {
          window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyU', bubbles: true, cancelable: true }));
          window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyU', bubbles: true }));
          return;
        }
        let mappedAction = action;
        if (action === 'interact-world') {
          const pPos = player.getPosition();
          mappedAction = shops.getNearbyShop(pPos.x, pPos.z) ? 'shop' : 'talk';
        }
        const code =
          mappedAction === 'pause'
            ? 'Escape'
            : gameSettings.controls.bindings[mappedAction as keyof typeof gameSettings.controls.bindings];
        if (!code) return;
        window.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true }));
        window.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true }));
        syncInputLock();
        syncMobileContext();
      },
      (dx, dy) => {
        if (vehicles.getActiveVehicle()) vehicles.orbitBy(dx, dy);
        else player.orbitBy(dx, dy);
      },
      (nextMobile) => {
        gameSettings.mobile = nextMobile;
        applyGameSettings(gameSettings);
        hud.showToast('Mobile HUD layout saved');
      },
      (open) => {
        if (!open && !mobileDevice) {
          mobileControls?.setState(false, false);
        }
        syncInputLock();
      }
    );
    return mobileControls;
  }

  if (mobileDevice) {
    ensureMobileControls();
  }
  const recovery = document.createElement('div');
  recovery.id = 'context-recovery';
  recovery.hidden = true;
  recovery.innerHTML = '<div><h2>Graphics paused</h2><p>Waiting for the graphics context to recover. Your saved games are preserved.</p><button onclick="location.reload()">Reload game</button></div>';
  document.body.appendChild(recovery);
  renderer.domElement.addEventListener('webglcontextlost', e => {
    e.preventDefault();
    contextLost = true;
    resetTouchInput();
    if (uiMode === 'playing') setGameMode('paused');
    recovery.hidden = false;
    syncInputLock();
  });
  renderer.domElement.addEventListener('webglcontextrestored', () => {
    contextLost = false;
    postPipeline.configure(preset, extraOptions);
    recovery.hidden = true;
    syncInputLock();
  });
  document.addEventListener('visibilitychange', () => {
    resetTouchInput();
    if (document.hidden && uiMode === 'playing') setGameMode('paused');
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
  void vehicles.loadFleetAssets(vehicleAssets).then(() => {
    hud.setLoadingProgress(0.95, 'Finalizing AI traffic fleet...');
    return traffic.loadFleetTraffic(vehicleAssets);
  }).finally(() => {
    if (mobileDevice) capSceneTextures(scene, activeQuality === 'MOBILE_HIGH' ? 512 : 256);
    hud.setLoadingProgress(1.0, 'Ready — Entering Rajkot');
    streamerReady = true;
    setGameMode('menu');
  });
  (window as unknown as Record<string, unknown>).__RAJKOT_GAME__ = {
    getMobileState: () => ({ detected: mobileDevice, input: { ...touchInput }, contextLost,
      renderScale: postPipeline.getRenderScale(), quality: activeQuality,
      pixelRatio: renderer.getPixelRatio(), webgl2: renderer.capabilities.isWebGL2 }),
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
    probeGeographicSurfaces: (x: number, z: number) => physics.probeSurfaces(x,z),
    getGeographicChunks: () => mapLoader.getLoadedChunks().map(c => ({
      key:c.meta.district, imported:c.buildings.length,
      sourceTagged:c.buildings.filter(b=>b.sourceId).length,
      holes:c.buildings.reduce((n,b)=>n+(b.holes?.length??0),0)
    })),
    getChunkBuildSummary: () => cityBuilder.getChunkBuildSummary(),
    getRaceCourseFenceStats: () => ({
      segments: cityBuilder.fenceColliders.getSegmentCount(),
      resolve: (x: number, z: number) => cityBuilder.fenceColliders.resolvePoint(x, z, 0.65),
    }),
    openDevGisTools: (tab?: 'compare' | 'editor') => devMapTools?.show(tab ?? 'compare'),
    closeDevGisTools: () => devMapTools?.hide(),
    reloadManualCorrections: () => devMapTools?.reloadFromDisk(false),
    openMobileHudCustomizer: (driving?: boolean) => {
      const mc = ensureMobileControls();
      mc.openCustomizer(driving ?? Boolean(vehicles.getActiveVehicle()));
      syncInputLock();
      return true;
    },
    closeMobileHudCustomizer: (save = true) => {
      mobileControls?.closeCustomizer(save);
      syncInputLock();
      return true;
    },
    getMobileControlsContext: () => mobileControls?.getContext() ?? null,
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
    setDebugCamera: (px: number, py: number, pz: number, tx: number, ty: number, tz: number) => {
      debugCamPos = new THREE.Vector3(px, py, pz);
      debugCamLookAt = new THREE.Vector3(tx, ty, tz);
      return true;
    },
    clearDebugCamera: () => {
      debugCamPos = null;
      debugCamLookAt = null;
      return true;
    },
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
    getWallet: () => ({ rupees: rupeeCount, items: Array.from(inventory), sprintBoosted: player.isSprintBoosted() }),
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
      syncMobileContext();
      return true;
    },
    teleportToRoad: (x: number, z: number, yaw?: number) => {
      if (vehicles.getActiveVehicle()) return false;
      const road = mapLoader.findNearestRoadInfo(x, z, true);
      player.restorePose(road.x, 0.6, road.z, yaw ?? road.heading + Math.PI);
      cityBuilder.syncPhysicsProximity(road.x, road.z, true);
      syncMobileContext();
      return { x: road.x, z: road.z, name: road.name };
    },
    saveGame: () => saveToSlot('slot1', false),
    loadGame: async () => {
      const d = SaveSystem.getLatestSave();
      if (!d) return false;
      await loadFromData(d.data, false);
      return true;
    },
    startPlay: (kind: 'new' | 'freeroam' | 'continue' = 'freeroam') => {
      if (kind === 'continue') {
        const latest = SaveSystem.getLatestSave();
        if (latest) {
          void loadFromData(latest.data, true);
          return;
        }
      }
      resetSpawn();
      setGameMode('playing');
    },
    openMenuSection: (section: PauseSection) => {
      if (section === 'pause') {
        setGameMode('paused');
      } else {
        hud.openSection(section, uiMode === 'paused');
        syncInputLock();
      }
    },
    toggleDebugOverlay: () => hud.toggleDebugOverlay(),
    getLandmarksCatalog: () => ({
      inBounds: RAJKOT_LANDMARKS,
      outOfBounds: OUT_OF_BOUNDS_LANDMARKS,
    }),
    getDiscoveredLandmarks: () => ({
      ids: discovery.getDiscoveredIds(),
      ...discovery.getProgress(),
    }),
    getUiState: () => ({
      mode: uiMode,
      section: hud.getActiveSection(),
      debugVisible: hud.isDebugVisible(),
      settings: gameSettings,
      saveCount: SaveSystem.getAllSlots().filter((s) => s.data !== null).length,
    }),
  };

  let lastTime = performance.now();
  let hudTimer = 0;
  let autosaveTimer = 0;
  let menuOrbitAngle = 0.35;
  let frameCount = 0;
  let fpsTimer = 0;
  let currentFps = 60;
  let lastMissionSig = '';
  const camRightVec = new THREE.Vector3();
  // Automated validation / screenshot free camera (inactive unless set via debug handle)
  let debugCamPos: THREE.Vector3 | null = null;
  let debugCamLookAt: THREE.Vector3 | null = null;

  let lastDrawCalls = 0;
  let lastTriangles = 0;

  function animate(now: number): void {
    requestAnimationFrame(animate);
    if (contextLost || document.hidden) { lastTime = now; return; }
    const fpsLimit = mobileDevice ? (gameSettings.mobile.batterySaver ? 30 : gameSettings.mobile.fpsLimit) : 0;
    if (fpsLimit && now - lastTime < 1000 / fpsLimit - 1) return;
    const rawFrameMs = Math.max(0, now - lastTime);
    const dt = Math.min(rawFrameMs / 1000, 0.05);
    lastTime = now;
    perfStats.frameMs = perfStats.frameMs * 0.92 + Math.min(rawFrameMs, 250) * 0.08;
    lastDrawCalls = renderer.info.render.calls || lastDrawCalls;
    lastTriangles = renderer.info.render.triangles || lastTriangles;
    renderer.info.reset();
    sound.updateMenuMusic(dt);

    if (uiMode === 'loading' || uiMode === 'paused') {
      if (hud.getActiveSection() === 'map') {
        interactiveMap.resizeCanvas();
      }
      postPipeline.render();
      return;
    }

    const focusPos = getFocusPos();
    mobileControls?.setState(
      uiMode === 'playing' && hud.getActiveSection() === 'none' && !mobileControls.isCustomizing(),
      Boolean(vehicles.getActiveVehicle())
    );
    syncMobileContext();
    if (uiMode === 'menu') {
      menuOrbitAngle += dt * 0.14;
      const ox = spawnRoad.x + Math.cos(menuOrbitAngle) * 115;
      const oz = spawnRoad.z + Math.sin(menuOrbitAngle) * 115;
      camera.position.set(ox, 36, oz);
      camera.lookAt(spawnRoad.x, 7, spawnRoad.z);
    } else {
      const physicsStart = performance.now();
      physics.step(dt);
      perfStats.physicsMs = perfStats.physicsMs * 0.9 + (performance.now() - physicsStart) * 0.1;
      player.update(dt, camera);
      vehicles.update(dt, camera, atmosphere.nightFactor);
      player.updateInVehicle(dt);
      if (debugCamPos && debugCamLookAt) {
        camera.position.copy(debugCamPos);
        camera.lookAt(debugCamLookAt);
      }
    }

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

    const activeV = vehicles.getActiveVehicle();
    const curSpeedKmh = activeV ? vehicles.getSpeedKmh() : 0;
    postPipeline.updateAdaptiveAndMotion(Math.min(rawFrameMs / 1000, 0.25), curSpeedKmh, nightFactor);

    camRightVec.set(1, 0, 0).applyQuaternion(camera.quaternion);
    const vehObstacles = traffic.getVehicleObstacles();
    if (activeV && uiMode === 'playing') {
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

    if (uiMode === 'playing') {
      shops.update(dt, atmosphere.timeHours);
      missions.update(dt, focusPos.x, focusPos.z);

      const newlyFound = discovery.checkProximity(focusPos.x, focusPos.z);
      if (newlyFound) {
        const ids = discovery.getDiscoveredIds();
        const prog = discovery.getProgress();
        interactiveMap.setDiscoveredIds(ids);
        hud.setDiscoveredLandmarks(ids);
        hud.showDiscoveryBanner(newlyFound, prog.count, prog.total);
        sound.playShopChime();
      }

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
        saveToSlot('autosave', true);
      }

      if (!streamer.expandedMode && (Math.abs(focusPos.x) > 850 || Math.abs(focusPos.z) > 850)) {
        void enable10kmExpansion();
      }
    }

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
    if (hud.getActiveSection() === 'map') {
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
    if (hudTimer >= 0.12) {
      hudTimer = 0;
      const roadInfo = mapLoader.findNearestRoadInfo(focusPos.x, focusPos.z);
      const tel = vehicles.getTelemetry();
      const dest = nav.getDestination();
      const navDist = dest ? Math.round(Math.hypot(dest.x - focusPos.x, dest.z - focusPos.z)) : null;

      let prompt = '';
      if (uiMode === 'playing' && hud.getActiveSection() === 'none') {
        if (!activeV) {
          const shopNear = shops.getNearbyShop(focusPos.x, focusPos.z);
          if (shopNear) {
            prompt = `[${gameSettings.controls.bindings.shop.replace('Key', '')}] Browse ${shopNear.name}`;
          } else {
            const npcNear = pedestrians.getInteractableNear(player.getPosition());
            if (npcNear) {
              prompt = `[${gameSettings.controls.bindings.talk.replace('Key', '')}] Talk to ${npcNear.name} (${npcNear.roleLabel})`;
            } else {
              // Check nearest vehicle within 5.2m
              const pPos = player.getPosition();
              for (const v of vehicles.getVehicles()) {
                const d = Math.hypot(v.chassisBody.position.x - pPos.x, v.chassisBody.position.z - pPos.z);
                if (d < 5.2) {
                  prompt = `[${gameSettings.controls.bindings.interact.replace('Key', '')}] Drive ${v.label}`;
                  break;
                }
              }
            }
          }
        }
      }

      const activeM = missions.state.active;
      const hasObj = Boolean(activeM || dest);
      const objTitle = activeM ? `MISSION · ${activeM.title}` : 'GPS WAYPOINT';
      const objDetail = dest
        ? `${dest.name}${navDist !== null ? ` (${navDist} m)` : ''}`
        : activeM
          ? activeM.description
          : '';

      hud.update(hudTimer || 0.12, {
        mode: uiMode,
        fps: currentFps,
        frameMs: perfStats.frameMs,
        renderScale: postPipeline.getRenderScale(),
        drawCalls: lastDrawCalls,
        triangles: lastTriangles,
        preset: activeQuality,
        timeStr: atmosphere.getFormattedTime(),
        weatherLabel: weather.getLabel(),
        streetName: roadInfo.name || 'Race Course Ring Rd',
        locationLabel: 'Rajkot',
        rupees: rupeeCount,
        health: player.getHealth(),
        stamina: player.getStamina(),
        objectiveTitle: objTitle,
        objectiveDetail: objDetail,
        hasActiveObjective: hasObj,
        interactionPrompt: prompt,
        coords: { x: focusPos.x, y: focusPos.y, z: focusPos.z },
        builtChunks: streamer.getBuiltChunkCount(),
        totalChunks: streamer.getTotalAvailableChunks(),
        trafficCount: traffic.getNearbyCount(),
        pedestrianCount: pedestrians.getActiveCount(),
        vehicleLabel: activeV ? activeV.label : null,
        telemetry: tel,
        muted: sound.isMuted(),
        headlightsOn: nightFactor > 0.35,
        sirenOn: Boolean(activeV?.isEmergency && activeV?.sirenOn),
        hasEmergencySiren: Boolean(activeV?.isEmergency),
      });

      const missionSig = `${missions.state.active?.id ?? 'none'}-${missions.state.waypointIndex}-${
        missions.state.active ? Math.ceil(missions.state.timeRemaining) : 0
      }-${missions.state.completedIds.size}`;
      if (missionSig !== lastMissionSig) {
        lastMissionSig = missionSig;
        hud.setMissions(buildMissionEntries());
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
  const panel = document.createElement('div');
  panel.id = 'boot-error';
  panel.innerHTML = '<h2>Rajkot could not start</h2><p>Check your connection and enable WebGL 2 in a current browser. If offline, reconnect to download missing assets.</p><button onclick="location.reload()">Retry</button>';
  document.body.appendChild(panel);
});
