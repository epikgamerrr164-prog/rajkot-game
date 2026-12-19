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
import { createVehicleSurfaceSampler } from './vehicles/VehicleSurfaces';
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
import { ServiceStations, type ServiceKind } from './world/ServiceStations';
import { Economy } from './economy/Economy';
import { VehicleServices } from './economy/VehicleServices';
import { JobSystem } from './jobs/JobSystem';
import { Smartphone, type PhoneTab, type PhoneViewData } from './ui/Smartphone';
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
import {
  GANDHIGRAM_HOME,
  GandhigramHome,
  type HomeInteractionKind,
  type HomeInteractionPrompt,
} from './world/GandhigramHome';
import { registerRestrictedCompoundZone } from './world/InfrastructureBuilder';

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
  const cityBuilder = new CityBuilder(scene, physics, mapLoader);
  await cityBuilder.loadGeographicTerrain();
  const playerHome = new GandhigramHome(scene, physics);
  registerRestrictedCompoundZone((x, z) => playerHome.isInsideCompound(x, z));
  const sound = new SoundEngine();
  const atmosphere = new AtmosphereSystem(scene, renderer, sunLight, hemiLight);
  const weather = new WeatherSystem(scene, sound);
  const traffic = new TrafficSystem(scene, physics, mapLoader, sound);
  traffic.setFenceColliders(cityBuilder.fenceColliders);
  const pedestrians = new PedestrianManager(scene, mapLoader, sound);
  pedestrians.setFenceColliders(cityBuilder.fenceColliders);
  const shops = new ShopSystem(scene);
  const stations = new ServiceStations(scene);
  const economy = new Economy();
  const vehicleServices = new VehicleServices();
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
  let jobs!: JobSystem;
  let phone!: Smartphone;
  let pendingVehicleTune = false;
  let phoneRefreshTimer = 0;
  let streamerReady = false;
  let leaveHomeObjectiveActive = false;
  let wakeUpTimer = 0;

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
      vehicles.setCameraShake(gameSettings.controls.cameraShake);
      vehicles.setDrivingPreferences(gameSettings.controls.speedBasedFov, gameSettings.controls.steeringSensitivity);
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
            engineOn: av.engineOn,
            headlightsOn: av.headlightsOn,
          }
        : null,
      parkedVehicles: vehicles.getPlayerVehiclePoses(),
      homeState: playerHome.getState(),
      timeHours: atmosphere.timeHours,
      weather: weather.current,
      rupees: economy.balance,
      economy: economy.snapshot(),
      jobs: jobs.snapshot(),
      vehicleServices: vehicleServices.snapshot(),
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
    economy.restore(data.economy ?? { rupees: data.rupees ?? 1250 });
    vehicleServices.restore(data.vehicleServices);
    jobs.restore(data.jobs);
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
    playerHome.applyState(data.homeState);
    leaveHomeObjectiveActive = false;
    const needs10km =
      data.expanded10km ||
      Math.abs(data.player.x) > 950 ||
      Math.abs(data.player.z) > 950;
    if (needs10km) {
      await enable10kmExpansion(data.player.x, data.player.z);
    }
    cityBuilder.syncPhysicsProximity(data.player.x, data.player.z, true);
    playerHome.update(0.016, new THREE.Vector3(data.player.x, data.player.y, data.player.z), atmosphere.nightFactor);

    if (data.parkedVehicles) {
      for (const [vid, pose] of Object.entries(data.parkedVehicles)) {
        if (vid !== data.vehicleId) {
          vehicles.repositionVehicle(vid, pose.x, pose.y, pose.z, pose.yaw);
        }
      }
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
        vehicles.applyVehicleRuntimeState(restored.id, data.vehiclePos);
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
    const focusAfterLoad = getFocusPos();
    if (data.waypoint) {
      nav.setDestination({ name: data.waypoint.label, x: data.waypoint.x, z: data.waypoint.z }, focusAfterLoad.x, focusAfterLoad.z);
    }
    jobs.resumeNavigation(focusAfterLoad.x, focusAfterLoad.z);
    hud.setMissions(buildMissionEntries());
    setGameMode('playing');
    if (!silent) hud.showToast(`Loaded save (${data.locationName || 'Rajkot'})`);
  }


  function parkPersonalVehiclesAtHome(): void {
    const carPose = playerHome.getCarParkingPose();
    const bikePose = playerHome.getBikeParkingPose();
    vehicles.repositionVehicle('car-hatch', carPose.x, carPose.y, carPose.z, carPose.yaw);
    vehicles.repositionVehicle('bike-sport', bikePose.x, bikePose.y, bikePose.z, bikePose.yaw);
  }

  function recoverPersonalVehicles(): void {
    const active = vehicles.getActiveVehicle();
    const carPose = playerHome.getCarParkingPose();
    const bikePose = playerHome.getBikeParkingPose();
    if (!active || active.id !== 'car-hatch') {
      vehicles.repositionVehicle('car-hatch', carPose.x, carPose.y, carPose.z, carPose.yaw);
    }
    if (!active || active.id !== 'bike-sport') {
      vehicles.repositionVehicle('bike-sport', bikePose.x, bikePose.y, bikePose.z, bikePose.yaw);
    }
    const f = getFocusPos();
    interactiveMap?.syncState(f.x, f.z, vehicles.getVehicles(), nav?.getDestination?.() ?? null, nav?.getRoute?.() ?? []);
    hud?.showToast('Personal car & motorcycle recovered to Gandhigram Home');
  }

  async function navigateHome(): Promise<void> {
    const p = getFocusPos();
    await enable10kmExpansion(GANDHIGRAM_HOME.x, GANDHIGRAM_HOME.z);
    nav.setDestination(
      { name: 'Shanti Nivas (Home)', x: GANDHIGRAM_HOME.roadEntryX, z: GANDHIGRAM_HOME.roadEntryZ },
      p.x,
      p.z
    );
    interactiveMap?.focusOn(GANDHIGRAM_HOME.x, GANDHIGRAM_HOME.z);
    interactiveMap?.syncState(p.x, p.z, vehicles.getVehicles(), nav.getDestination(), nav.getRoute());
    hud?.showToast('GPS Route set to Shanti Nivas (Gandhigram Home)');
  }

  async function fastTravelHome(): Promise<void> {
    if (missions?.state?.active) {
      hud?.showToast('Complete or cancel your active mission before fast-traveling home');
      return;
    }
    if (vehicles.getActiveVehicle()) {
      vehicles.tryToggleVehicle(player.getPosition());
    }
    const arrival = playerHome.localToWorld(1.6, 0.25, -5.8);
    await enable10kmExpansion(GANDHIGRAM_HOME.x, GANDHIGRAM_HOME.z);
    player.setActive(true);
    player.restorePose(arrival.x, arrival.y, arrival.z, GANDHIGRAM_HOME.yaw);
    cityBuilder.syncPhysicsProximity(arrival.x, arrival.z, true);
    playerHome.update(0.016, arrival, atmosphere.nightFactor);
    nav.setDestination(null, arrival.x, arrival.z);
    interactiveMap?.syncState(arrival.x, arrival.z, vehicles.getVehicles(), null, []);
    hud?.closeAllModals();
    setGameMode('playing');
    hud?.showToast('Arrived at Shanti Nivas · Gandhigram');
  }

  function phoneVehicleId(): string {
    return vehicles.getActiveVehicle()?.id ?? 'car-hatch';
  }

  function serviceCost(kind: ServiceKind): number {
    const id = phoneVehicleId();
    if (kind === 'repair') return vehicleServices.repairCost(id);
    return vehicleServices.cleanCost(id);
  }

  function buildPhoneData(focus: THREE.Vector3): PhoneViewData {
    const id = phoneVehicleId();
    const active = vehicles.getActiveVehicle();
    const vehicle = {
      id,
      label: active?.label ?? (id === 'bike-sport' ? 'Street Naked 390' : 'Rajkot Compact (Hatch)'),
      condition: vehicleServices.get(id).condition,
      cleanliness: vehicleServices.get(id).cleanliness,
      tuned: economy.getItemCount('engine-tune-installed') > 0,
    };
    const route = nav.getRoute();
    let routeLength = 0;
    for (let i = 1; i < route.length; i += 1) {
      routeLength += Math.hypot(route[i][0] - route[i - 1][0], route[i][1] - route[i - 1][1]);
    }
    const station = stations.getNearby(focus.x, focus.z);
    return {
      time: atmosphere.getFormattedTime(),
      rupees: economy.balance,
      level: economy.level,
      xp: economy.experience,
      achievements: economy.getAchievements(),
      transactions: economy.getTransactions(),
      inventory: economy.getInventory(),
      offers: jobs.getOffers(),
      activeJob: jobs.getActiveJob(),
      stats: jobs.getStats(),
      messages: jobs.getMessages(),
      destination: nav.getDestination(),
      routeLength,
      vehicle,
      atHome: playerHome.isInsideCompound(focus.x, focus.z, 0),
      nearService: station?.kind ?? null,
      serviceCost: station ? serviceCost(station.kind) : 0,
    };
  }

  function openPhone(tab?: PhoneTab): void {
    if (!phone) return;
    const focus = getFocusPos();
    phone.show(buildPhoneData(focus), tab);
    hud.openSection('phone', false);
    syncInputLock();
  }

  function consumeInventoryItem(id: string): void {
    const item = shops.getShops().flatMap((s) => s.items).find((i) => i.id === id);
    if (!item || (item.effect !== 'food' && item.effect !== 'drink')) {
      hud.showToast(`${id} is stored in your bag`);
      return;
    }
    if (!economy.consumeItem(id)) {
      hud.showToast(`No ${item.name} left in your bag`);
      return;
    }
    player.setVitals(
      Math.min(100, player.getHealth() + (item.nutrition ?? 0)),
      Math.min(100, player.getStamina() + (item.stamina ?? 0))
    );
    sound.playShopChime();
    hud.showToast(`Ate ${item.name} · Health ${player.getHealth()} · Stamina ${player.getStamina()}`);
    if (phone?.isVisible()) openPhone('wallet');
  }

  function useService(kind: ServiceKind): void {
    const focus = getFocusPos();
    const station = stations.getNearby(focus.x, focus.z);
    if (!station || station.kind !== kind) {
      hud.showToast(`No ${kind} station nearby — drive to a marked service point`);
      return;
    }
    const active = vehicles.getActiveVehicle();
    if (!active) {
      hud.showToast('Enter your personal vehicle before using this service');
      return;
    }
    const cost = serviceCost(kind);
    if (cost <= 0) {
      hud.showToast(kind === 'repair' ? 'Vehicle is in perfect condition' : 'Vehicle is already clean');
      return;
    }
    if (!economy.debit(cost, 'service', `${station.name} · ${kind}`)) {
      hud.showToast(`Need ₹${cost} for this service`);
      return;
    }
    if (kind === 'repair') vehicleServices.repair(active.id);
    else vehicleServices.clean(active.id);
    sound.playShopChime();
    hud.showToast(`Paid ₹${cost} at ${station.name} · ${kind === 'repair' ? 'Condition restored' : 'Vehicle washed'}`);
    if (phone?.isVisible()) openPhone('vehicle');
  }

  function useNearbyService(): void {
    const focus = getFocusPos();
    const station = stations.getNearby(focus.x, focus.z);
    if (!station) {
      hud.showToast('No service station nearby — look for the blue repair or teal wash marker');
      return;
    }
    useService(station.kind);
  }

  function sleepAtHome(): void {
    const focus = getFocusPos();
    if (!playerHome.isInsideCompound(focus.x, focus.z, 0)) {
      hud.showToast('Sleep is only available at Shanti Nivas');
      return;
    }
    atmosphere.setTimeHours((atmosphere.timeHours + 8) % 24);
    player.setVitals(100, 100);
    wakeUpTimer = 1.1;
    hud.showToast('Slept at home · Health and stamina fully restored');
    openPhone('home');
  }

  async function startNewGameAtHome(): Promise<void> {
    setGameMode('loading');
    hud.setLoadingProgress(0.82, 'Preparing Shanti Nivas · Gandhigram...');
    discovery.reset();
    economy.reset();
    vehicleServices.reset();
    jobs.restore(null);
    interactiveMap?.setDiscoveredIds([]);
    hud?.setDiscoveredLandmarks([]);
    if (vehicles.getActiveVehicle()) {
      vehicles.tryToggleVehicle(player.getPosition());
    }
    await enable10kmExpansion(GANDHIGRAM_HOME.x, GANDHIGRAM_HOME.z);
    atmosphere.setTimeHours(8.0);
    weather.setWeather('clear');
    missions.cancelMission(GANDHIGRAM_HOME.x, GANDHIGRAM_HOME.z);
    nav.setDestination(null, GANDHIGRAM_HOME.x, GANDHIGRAM_HOME.z);

    playerHome.resetForNewGame();
    const bedPose = playerHome.getBedroomSpawnPose();
    cityBuilder.syncPhysicsProximity(bedPose.x, bedPose.z, true);
    playerHome.update(0.016, new THREE.Vector3(bedPose.x, bedPose.y, bedPose.z), atmosphere.nightFactor);

    player.setActive(true);
    player.restorePose(bedPose.x, bedPose.y, bedPose.z, bedPose.yaw);
    player.setVitals(100, 100);
    parkPersonalVehiclesAtHome();

    wakeUpTimer = 1.6;
    leaveHomeObjectiveActive = true;
    hud.setMissions(buildMissionEntries());
    setGameMode('playing');
    hud.showToast('8:00 AM · Welcome home! ₹5,000 in your wallet · Press [P] for jobs.');
    hud.showToast('New jobs available in the smartphone · Food, Taxi & Courier.');
  }

  /** Free Roam now begins at the player's home instead of Race Course. */
  async function startFreeRoamAtHome(): Promise<void> {
    setGameMode('loading');
    hud.setLoadingProgress(0.82, 'Preparing Shanti Nivas · Gandhigram...');
    economy.reset();
    vehicleServices.reset();
    jobs.restore(null);
    if (vehicles.getActiveVehicle()) {
      vehicles.tryToggleVehicle(player.getPosition());
    }
    await enable10kmExpansion(GANDHIGRAM_HOME.x, GANDHIGRAM_HOME.z);
    const arrival = playerHome.localToWorld(1.6, 0.25, -5.8);
    player.setActive(true);
    player.restorePose(arrival.x, arrival.y, arrival.z, GANDHIGRAM_HOME.yaw);
    player.setVitals(100, 100);
    parkPersonalVehiclesAtHome();
    cityBuilder.syncPhysicsProximity(arrival.x, arrival.z, true);
    playerHome.update(0.016, arrival, atmosphere.nightFactor);
    nav?.setDestination(null, arrival.x, arrival.z);
    hud.closeAllModals();
    setGameMode('playing');
    hud.showToast('Free Roam · Starting at Shanti Nivas, Gandhigram · Press M for Map, F near vehicles');
  }

  function handleHomeInteraction(prompt: HomeInteractionPrompt): void {
    const res = playerHome.interact(prompt.kind);
    sound.playShopChime();
    if (prompt.kind === 'bed') {
      atmosphere.setTimeHours((atmosphere.timeHours + 8) % 24);
      player.setVitals(100, 100);
      wakeUpTimer = 1.1;
      hud.showToast(res.message);
    } else if (prompt.kind === 'wardrobe') {
      hud.openSection('character', false);
      hud.showToast('Select and customize your character outfit');
    } else if (prompt.kind === 'save') {
      hud.openSavesModal('save', false);
    } else {
      hud.showToast(res.message);
    }
  }

  hud = new HUD(uiRoot, gameSettings, loadOutfit(), {
    onNewGame: () => {
      void startNewGameAtHome();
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
      void startFreeRoamAtHome();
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
    onNavigateHome: () => {
      void navigateHome();
    },
    onFastTravelHome: () => {
      void fastTravelHome();
    },
    onRecoverVehicles: () => {
      recoverPersonalVehicles();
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
      if (!economy.debit(item.price, 'shop', item.name)) {
        hud.showToast(`Need ₹${item.price} — earn money from jobs and missions`);
        return false;
      }
      economy.addItem(item.id, 1);
      sound.playShopChime();
      if (item.effect === 'sprint_boost') {
        player.setSprintBoost(true);
        hud.showToast(`Bought ${item.name}! Sprint Speed boosted +20%`);
      } else if (item.effect === 'vehicle_tune') {
        const tuned = vehicles.tuneActiveVehicle();
        economy.addItem('engine-tune-installed', 1);
        if (tuned) {
          hud.showToast(`Tuned ${tuned}! +18% Engine Power & +20 km/h Top Speed`);
        } else {
          pendingVehicleTune = true;
          hud.showToast(`Bought ${item.name}! Applied automatically on entering a vehicle`);
        }
      } else if (item.effect === 'food' || item.effect === 'drink') {
        player.setVitals(
          Math.min(100, player.getHealth() + (item.nutrition ?? 0)),
          Math.min(100, player.getStamina() + (item.stamina ?? 0))
        );
        hud.showToast(`Bought ${item.name} · Eat from Wallet in your smartphone to restore health`);
      } else {
        hud.showToast(`Bought ${item.name} for ₹${item.price} · Stored in your smartphone bag`);
      }
      return true;
    },
    onOpenPhone: () => {
      openPhone();
    },
    onPhoneVisibility: (open) => {
      if (!open && phone?.isVisible()) phone.hide();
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

  phone = new Smartphone(hud.getPhoneMount(), {
    onAcceptJob: (id) => {
      const p = getFocusPos();
      jobs.accept(id, p.x, p.z);
      openPhone('jobs');
    },
    onCancelJob: () => {
      const p = getFocusPos();
      jobs.cancel(p.x, p.z);
      openPhone('jobs');
    },
    onRefreshJobs: () => {
      jobs.refresh(true);
      hud.showToast('New job offers generated from Rajkot roads');
      openPhone('jobs');
    },
    onOpenMap: () => {
      const p = getFocusPos();
      hud.openSection('map', false);
      interactiveMap.open(p.x, p.z, vehicles.getVehicles(), nav.getDestination(), nav.getRoute());
    },
    onNavigateHome: () => {
      phone.hide();
      hud.closeAllModals(false);
      void navigateHome();
    },
    onFastTravelHome: () => {
      phone.hide();
      hud.closeAllModals(false);
      void fastTravelHome();
    },
    onRecoverVehicles: () => recoverPersonalVehicles(),
    onSleep: () => sleepAtHome(),
    onSaveAtHome: () => {
      if (!playerHome.isInsideCompound(getFocusPos().x, getFocusPos().z, 0)) {
        hud.showToast('Return to Shanti Nivas to save at home');
        return;
      }
      saveToSlot('slot1', false);
    },
    onUseItem: (id) => consumeInventoryItem(id),
    onRepair: () => useService('repair'),
    onClean: () => useService('clean'),
    onTune: () => {
      if (!economy.debit(250, 'service', 'Engine tune-up')) {
        hud.showToast('Need ₹250 for an engine tune-up');
        return;
      }
      economy.addItem('engine-tune-installed', 1);
      const tuned = vehicles.tuneActiveVehicle();
      if (tuned) hud.showToast(`Engine tuned on ${tuned} · +18% power`);
      else {
        pendingVehicleTune = true;
        hud.showToast('Tune-up paid · applied when you next enter a vehicle');
      }
      openPhone('vehicle');
    },
    onClose: () => {
      phone.hide();
      hud.closeAllModals(false);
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
  vehicles.setServices(vehicleServices);
  const drivingSurfaceSampler = createVehicleSurfaceSampler(mapLoader, weather);
  vehicles.setSurfaceSampler(drivingSurfaceSampler);
  const vehicleAssets = new VehicleAssets(renderer);

  const fwdX = Math.sin(spawnRoad.heading);
  const fwdZ = Math.cos(spawnRoad.heading);
  const sideX = Math.cos(spawnRoad.heading);
  const sideZ = -Math.sin(spawnRoad.heading);

  // Explicit player-drivable roster: ONLY two designated vehicles (one realistic hatchback & one realistic motorcycle).
  // Diverse city cars, SUVs, buses, trucks, auto-rickshaws, scooters & emergency vehicles remain active in TrafficSystem.
  vehicles.spawnCar(
    'car-hatch',
    'Rajkot Compact (Hatch)',
    spawnRoad.x + fwdX * 5.0 + sideX * 1.4,
    spawnRoad.z + fwdZ * 5.0 + sideZ * 1.4,
    spawnRoad.heading,
    0xf8fafc,
    false,
    true
  );
  vehicles.spawnMotorcycle(
    'bike-sport',
    'Street Naked 390',
    spawnRoad.x - fwdX * 5.5 + sideX * 1.2,
    spawnRoad.z - fwdZ * 5.5 + sideZ * 1.2,
    spawnRoad.heading,
    0xdc2626,
    true
  );

  applyGameSettings(gameSettings);

  // 4. HUD, Minimap, Interactive Map, GPS, Shops, Save/Load & Missions
  shops.initNearRoads(mapLoader, spawnRoad.x, spawnRoad.z);
  stations.init(mapLoader);
  pedestrians.initCityActivity(shops.getShops());
  traffic.setActivityAnchors(pedestrians.getBusStops(), pedestrians.getVendorSpots());
  pedestrians.setDensityMultiplier(densityToScale(gameSettings.graphics.pedestrianDensity));
  traffic.setDensityMultiplier(densityToScale(gameSettings.graphics.trafficDensity));

  nav = new MinimapAndNav(hud.getMinimapCanvas(), mapLoader, scene);
  jobs = new JobSystem(scene, mapLoader, economy, nav, {
    toast: (msg) => hud.showToast(msg),
    notify: (title, body) => hud.showNotification(title, body),
    chime: () => sound.playShopChime(),
  });
  jobs.setShops(shops.getShops());
  jobs.restore(null);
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
    (amt, missionId) => {
      economy.credit(amt, 'mission', `Mission · ${missionId}`, `mission:${missionId}`);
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
        hud.closeSubModal();
      } else if (e.code === kb.phone && hud.getActiveSection() === 'phone' && !e.repeat) {
        e.preventDefault();
        phone.hide();
        hud.closeAllModals(false);
        syncInputLock();
      }
      return;
    }

    if (e.code === 'KeyG' && !e.repeat) {
      const p = getFocusPos();
      const gateWorld = playerHome.localToWorld(-6.5, 0.9, -13.0);
      if (Math.hypot(p.x - gateWorld.x, p.z - gateWorld.z) < 12.5) {
        const res = playerHome.interact('gate');
        sound.playShopChime();
        hud.showToast(res.message);
        return;
      }
    }

    if (e.code === kb.interact && !e.repeat) {
      const pPos = player.getPosition();
      const activeV = vehicles.getActiveVehicle();
      const homeNear = activeV ? null : playerHome.getNearbyInteraction(pPos);
      if (homeNear && homeNear.distance <= 3.0) {
        handleHomeInteraction(homeNear);
        return;
      }
      const result = vehicles.tryToggleVehicle(pPos);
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
      } else if (homeNear) {
        handleHomeInteraction(homeNear);
      } else {
        hud.showToast(`Walk closer to a car, motorcycle, or home feature and press ${gameSettings.controls.bindings.interact.replace('Key', '')}`);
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
    } else if (e.code === kb.phone && !e.repeat) {
      openPhone();
    } else if (e.code === kb.service && !e.repeat) {
      useNearbyService();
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
      if (vehicles.getActiveVehicle()) {
        const mode = vehicles.cycleCameraMode();
        const labels: Record<string, string> = {
          third: 'Chase', near: 'Near Chase', far: 'Far Chase', first: 'Interior', hood: 'Hood',
        };
        hud.showToast(`Camera: ${labels[mode] ?? mode}`);
      } else {
        const mode = player.toggleCameraMode();
        vehicles.setCameraMode(mode);
        hud.showToast(`Camera: ${mode === 'first' ? 'First-Person' : 'Third-Person'}`);
      }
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
      for (const v of vehicles.getDrivableVehicles()) {
        if (Math.hypot(v.chassisBody.position.x - pPos.x, v.chassisBody.position.z - pPos.z) < 5.5) {
          nearVehicle = true;
          break;
        }
      }
    }
    const nearShop = !activeV && Boolean(shops.getNearbyShop(pPos.x, pPos.z));
    const nearHome = !activeV && !nearShop && Boolean(playerHome.getNearbyInteraction(pPos));
    const nearNpc = !activeV && !nearShop && !nearHome && Boolean(pedestrians.getInteractableNear(pPos));
    mobileControls.setContext({
      nearVehicle,
      nearShop,
      nearNpc,
      nearHome,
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
        if (action === 'phone') {
          openPhone();
          syncInputLock();
          syncMobileContext();
          return;
        }
        let mappedAction = action;
        if (action === 'interact-world') {
          const pPos = player.getPosition();
          const homeNear = !vehicles.getActiveVehicle() ? playerHome.getNearbyInteraction(pPos) : null;
          if (homeNear) {
            handleHomeInteraction(homeNear);
            syncInputLock();
            syncMobileContext();
            return;
          }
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
    getVehicleRuntime: (id?: string) => vehicles.getVehicleRuntimeState(id),
    probeDrivingSurface: (x: number, z: number) => drivingSurfaceSampler(x, z),
    setEngineDebug: (on: boolean) => {
      const v = vehicles.getActiveVehicle();
      if (!v) return false;
      v.engineOn = Boolean(on);
      return true;
    },
    setHeadlightsDebug: (on: boolean | null) => {
      const v = vehicles.getActiveVehicle();
      if (!v) return false;
      v.headlightsOn = on;
      return true;
    },
    applyCollisionDamageDebug: (impact: number) => {
      const v = vehicles.getActiveVehicle();
      if (!v) return null;
      const before = vehicleServices.get(v.id).condition;
      vehicleServices.applyImpact(v.id, impact, v.kind === 'car');
      return { before, after: vehicleServices.get(v.id).condition };
    },
    setCameraShakeDebug: (amount: number) => vehicles.setCameraShake(amount),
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
    getCameraMode: () => vehicles.getActiveVehicle() ? vehicles.getCameraMode() : player.getCameraMode(),
    toggleCameraMode: () => {
      if (vehicles.getActiveVehicle()) return vehicles.cycleCameraMode();
      const m = player.toggleCameraMode();
      vehicles.setCameraMode(m);
      return m;
    },
    getVehiclesList: () =>
      vehicles.getDrivableVehicles().map((v) => ({
        id: v.id,
        label: v.label,
        assetKey: v.assetKey ?? v.asset?.key ?? null,
        imported: Boolean(v.asset),
        kind: v.kind,
        playerDrivable: v.playerDrivable,
        x: v.meshGroup.position.x,
        z: v.meshGroup.position.z,
      })),
    getTrafficSnapshot: () => traffic.getTrafficSnapshot(),
    getParkedTrafficCount: () => traffic.getParkedCount(),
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
    getWallet: () => ({
      rupees: economy.balance,
      items: Object.keys(economy.getInventory()),
      transactions: economy.getTransactions(),
      sprintBoosted: player.isSprintBoosted(),
    }),
    getEconomyDebug: () => ({
      balance: economy.balance,
      level: economy.level,
      xp: economy.experience,
      inventory: economy.getInventory(),
      achievements: economy.getAchievements(),
      completions: economy.getCompletions(),
      transactions: economy.getTransactions(),
    }),
    getJobsDebug: () => ({
      offers: jobs.getOffers(),
      active: jobs.getActiveJob(),
      stats: jobs.getStats(),
      messages: jobs.getMessages(),
    }),
    getServiceStationsDebug: () => stations.getStations().map((s) => ({ id: s.id, kind: s.kind, name: s.name, x: s.x, z: s.z })),
    getShopsDebug: () => shops.getShops().map((s) => ({ id: s.id, name: s.name, category: s.category, x: s.x, z: s.z, items: s.items.map((i) => ({ id: i.id, name: i.name, price: i.price, effect: i.effect })) })),
    openSmartphone: (tab?: PhoneTab) => openPhone(tab),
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
    teleportPlayer: (x: number, z: number, yaw = 0, y = 1.4) => {
      const activeV = vehicles.getActiveVehicle();
      if (activeV) return false;
      player.restorePose(x, y, z, yaw);
      cityBuilder.syncPhysicsProximity(x, z, true);
      playerHome.update(0.016, new THREE.Vector3(x, y, z), atmosphere.nightFactor);
      syncMobileContext();
      return true;
    },
    /** Debug-only helpers used for automated job/economy validation. */
    enterPersonalVehicleDebug: (id: string) => {
      const active = vehicles.getActiveVehicle();
      if (active?.id === id) return true;
      const v = vehicles.getVehicles().find((item) => item.id === id);
      if (!v) return false;
      const entered = vehicles.enterVehicleById(
        id,
        v.chassisBody.position.x,
        v.chassisBody.position.y,
        v.chassisBody.position.z,
        0
      );
      if (!entered) return false;
      player.setActive(false);
      player.enterVehicleSeat(entered, true);
      return true;
    },
    teleportActiveVehicleDebug: (x: number, z: number) => {
      const active = vehicles.getActiveVehicle();
      if (!active) return false;
      vehicles.repositionVehicle(active.id, x, 1.2, z, 0);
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
      if (kind === 'new') {
        void startNewGameAtHome();
        return;
      }
      void startFreeRoamAtHome();
    },
    getHomeState: () => {
      const f = getFocusPos();
      return {
        coords: GANDHIGRAM_HOME,
        state: playerHome.getState(),
        leaveHomeObjectiveActive,
        insideCompound: playerHome.isInsideCompound(f.x, f.z, 0),
        nearbyInteraction: !vehicles.getActiveVehicle() ? playerHome.getNearbyInteraction(player.getPosition()) : null,
        parkedVehicles: vehicles.getPlayerVehiclePoses(),
        drivableVehicleCount: vehicles.getDrivableVehicles().length,
      };
    },
    interactHome: (kind?: HomeInteractionKind) => {
      if (kind) {
        const prompt: HomeInteractionPrompt = { kind, label: kind, keyHint: 'E', distance: 0 };
        handleHomeInteraction(prompt);
        return true;
      }
      const near = playerHome.getNearbyInteraction(player.getPosition());
      if (!near) return false;
      handleHomeInteraction(near);
      return true;
    },
    navigateHome: () => navigateHome(),
    fastTravelHome: () => fastTravelHome(),
    recoverPersonalVehicles: () => {
      recoverPersonalVehicles();
      return vehicles.getPlayerVehiclePoses();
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
      player.updateInVehicle(dt, vehicles.getCameraMode() === 'first');
      if (wakeUpTimer > 0) {
        wakeUpTimer = Math.max(0, wakeUpTimer - dt);
        const t = wakeUpTimer / 1.6;
        camera.position.y -= t * t * 0.55;
      }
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
    playerHome.update(dt, focusPos, nightFactor);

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
      stations.update(dt);
      missions.update(dt, focusPos.x, focusPos.z);
      jobs.update(dt, focusPos.x, focusPos.z, vehicles.getActiveVehicle()?.id ?? null);
      if (activeV) {
        vehicleServices.wear(activeV.id, (vehicles.getSpeedKmh() / 3.6) * dt);
      }
      if (leaveHomeObjectiveActive && playerHome.hasLeftCompoundGate(focusPos.x, focusPos.z)) {
        leaveHomeObjectiveActive = false;
        hud.showToast('Left Shanti Nivas! Drive your personal car or bike across Rajkot.');
      }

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

      phoneRefreshTimer += dt;
      if (phoneRefreshTimer >= 1 && phone?.isVisible()) {
        phoneRefreshTimer = 0;
        phone.refresh(buildPhoneData(focusPos));
      }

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
        if (activeV) {
          const gateWorld = playerHome.localToWorld(-6.5, 0.9, -13.0);
          if (Math.hypot(focusPos.x - gateWorld.x, focusPos.z - gateWorld.z) < 10.5) {
            prompt = playerHome.getState().gateOpen
              ? '[G] Close Home Gate'
              : '[G] Open Home Gate';
          }
        } else {
          const pPos = player.getPosition();
          const homeNear = playerHome.getNearbyInteraction(pPos);
          const shopNear = shops.getNearbyShop(focusPos.x, focusPos.z);
          if (homeNear && homeNear.distance <= 3.0) {
            prompt = `[${gameSettings.controls.bindings.interact.replace('Key', '')}] ${homeNear.label}`;
          } else if (shopNear) {
            prompt = `[${gameSettings.controls.bindings.shop.replace('Key', '')}] Browse ${shopNear.name}`;
          } else {
            const npcNear = pedestrians.getInteractableNear(pPos);
            if (npcNear) {
              prompt = `[${gameSettings.controls.bindings.talk.replace('Key', '')}] Talk to ${npcNear.name} (${npcNear.roleLabel})`;
            } else {
              let foundVeh = false;
              for (const v of vehicles.getDrivableVehicles()) {
                const d = Math.hypot(v.chassisBody.position.x - pPos.x, v.chassisBody.position.z - pPos.z);
                if (d < 5.2) {
                  prompt = `[${gameSettings.controls.bindings.interact.replace('Key', '')}] Drive ${v.label}`;
                  foundVeh = true;
                  break;
                }
              }
              if (!foundVeh && homeNear) {
                prompt = `[${gameSettings.controls.bindings.interact.replace('Key', '')}] ${homeNear.label}`;
              }
            }
          }
        }
        const stationNear = stations.getNearby(focusPos.x, focusPos.z);
        if (!prompt && stationNear) {
          const verb = stationNear.kind === 'repair' ? 'Repair' : 'Wash';
          prompt = `[${gameSettings.controls.bindings.service.replace('Key', '')}] ${verb} at ${stationNear.name}`;
        }
        const jobPrompt = jobs.getPrompt(focusPos.x, focusPos.z);
        if (!prompt && jobPrompt) prompt = jobPrompt;
      }

      const activeM = missions.state.active;
      const activeJobForHud = jobs.getActiveJob();
      const hasObj = Boolean(activeM || activeJobForHud || dest || leaveHomeObjectiveActive);
      const objTitle = activeM
        ? `MISSION · ${activeM.title}`
        : activeJobForHud
          ? `JOB · ${activeJobForHud.offer.type.toUpperCase()}`
          : dest
            ? 'GPS WAYPOINT'
            : 'SHANTI NIVAS · HOME';
      const objDetail = activeJobForHud
        ? `${activeJobForHud.stage === 'pickup' ? 'Pickup' : 'Deliver'} · ${activeJobForHud.stage === 'pickup' ? activeJobForHud.offer.pickup.name : activeJobForHud.offer.dropoff.name}${navDist !== null ? ` (${navDist} m)` : ''}`
        : dest
          ? `${dest.name}${navDist !== null ? ` (${navDist} m)` : ''}`
          : activeM
            ? activeM.description
            : leaveHomeObjectiveActive
              ? 'Leave Home (walk downstairs & exit gate)'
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
        rupees: economy.balance,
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
        headlightsOn: tel.headlightsOn ?? nightFactor > 0.35,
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
