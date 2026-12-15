import * as THREE from 'three';

const SKY_VERTEX = /* glsl */ `
  varying vec3 vWorldDir;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldDir = position;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const SKY_FRAGMENT = /* glsl */ `
  uniform vec3 uTopColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uNightFactor;
  uniform float uSunsetGlow;
  uniform float uCloudCover;
  uniform float uTime;
  uniform float uShowClouds;
  varying vec3 vWorldDir;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash(i);
    float b = hash(i + vec2(1.0, 0.0));
    float c = hash(i + vec2(0.0, 1.0));
    float d = hash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise(p);
      p = p * 2.06 + vec2(13.1, 7.7);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 dir = normalize(vWorldDir);
    float h = clamp(dir.y, 0.0, 1.0);

    // Smooth Rayleigh sky gradient with natural horizon haze
    vec3 sky = mix(uHorizonColor, uTopColor, pow(h, 0.54));

    // Sunward Mie scattering & restrained sunset belt (never overpowering neon orange)
    float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
    float horizBelt = (1.0 - smoothstep(0.0, 0.48, h)) * pow(sunDot, 3.2) * uSunsetGlow;
    sky = mix(sky, vec3(0.95, 0.68, 0.48), horizBelt * 0.42);

    float sunGlow = pow(sunDot, 14.0) * (0.38 - uNightFactor * 0.28) * (1.0 - uCloudCover * 0.72);
    float sunDisc = smoothstep(0.9986, 0.9996, sunDot) * (1.0 - uNightFactor) * (1.0 - uCloudCover * 0.85);
    sky += uSunColor * (sunGlow + sunDisc * 2.2);

    // Dual-layer moving atmospheric clouds (high cirrus + sunlit cumulus)
    if (uShowClouds > 0.5 && dir.y > 0.025) {
      vec2 baseUv = dir.xz / (dir.y + 0.2);
      float lowC = fbm(baseUv * 1.25 + vec2(uTime * 0.011, uTime * 0.004));
      float hiC = fbm(baseUv * 2.4 - vec2(uTime * 0.006, -uTime * 0.008));
      float coverageBias = uCloudCover * 0.22;
      float cloudMask = smoothstep(0.50 - coverageBias, 0.78 - coverageBias * 0.5, lowC) * 0.72
                      + smoothstep(0.56 - coverageBias, 0.84, hiC) * 0.28;
      cloudMask *= smoothstep(0.025, 0.2, dir.y);

      float silverLining = pow(sunDot, 5.0) * 0.26 * (1.0 - uNightFactor);
      vec3 cloudLit = mix(vec3(0.95, 0.96, 0.99), uSunColor * 0.98, 0.24 + uSunsetGlow * 0.25);
      cloudLit = mix(cloudLit, vec3(0.45, 0.50, 0.58), uCloudCover * 0.65);
      cloudLit = mix(cloudLit, vec3(0.14, 0.19, 0.29), uNightFactor * 0.88);
      sky = mix(sky, cloudLit + silverLining * uSunColor, clamp(cloudMask * 0.78, 0.0, 0.92));
    }

    gl_FragColor = vec4(sky, 1.0);
  }
`;

export class AtmosphereSystem {
  public timeHours = 9.5;
  public cycleSpeed = 0.16; // Gentle realistic pace (~150s full day)
  public nightFactor = 0;

  private readonly scene: THREE.Scene;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly skyDome: THREE.Mesh;
  private readonly skyUniforms: {
    uTopColor: { value: THREE.Color };
    uHorizonColor: { value: THREE.Color };
    uSunDir: { value: THREE.Vector3 };
    uSunColor: { value: THREE.Color };
    uNightFactor: { value: number };
    uSunsetGlow: { value: number };
    uCloudCover: { value: number };
    uTime: { value: number };
    uShowClouds: { value: number };
  };
  private readonly stars: THREE.Points;
  private readonly starMat: THREE.PointsMaterial;
  private readonly dustPoints: THREE.Points;
  private readonly dustMat: THREE.PointsMaterial;
  private readonly dustOffsets: Float32Array;
  private readonly dustCount = 190;

  private readonly dayTop = new THREE.Color(0x276dc2);
  private readonly dayHoriz = new THREE.Color(0xbcdff5);
  private readonly overcastTop = new THREE.Color(0x4b5b6e);
  private readonly overcastHoriz = new THREE.Color(0x8e9dae);
  private readonly sunsetTop = new THREE.Color(0x364f78);
  private readonly sunsetHoriz = new THREE.Color(0xd29c82);
  private readonly nightTop = new THREE.Color(0x060b16);
  private readonly nightHoriz = new THREE.Color(0x132038);

  private readonly tempTop = new THREE.Color();
  private readonly tempHoriz = new THREE.Color();
  private readonly tempSun = new THREE.Color();

  private pmrem: THREE.PMREMGenerator;
  private envScene: THREE.Scene;
  private envTopMesh: THREE.Mesh;
  private envGroundMesh: THREE.Mesh;
  private envSunMesh: THREE.Mesh;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private useReflections = true;
  private lastEnvNight = -1;
  private fogDensityScale = 1.0;

  constructor(
    scene: THREE.Scene,
    renderer: THREE.WebGLRenderer,
    sunLight: THREE.DirectionalLight,
    hemiLight: THREE.HemisphereLight
  ) {
    this.scene = scene;
    this.renderer = renderer;
    this.sunLight = sunLight;
    this.hemiLight = hemiLight;

    // 1. Atmospheric Sky & Cloud Dome
    this.skyUniforms = {
      uTopColor: { value: this.dayTop.clone() },
      uHorizonColor: { value: this.dayHoriz.clone() },
      uSunDir: { value: new THREE.Vector3(0.4, 0.7, 0.3).normalize() },
      uSunColor: { value: new THREE.Color(0xfff5dc) },
      uNightFactor: { value: 0 },
      uSunsetGlow: { value: 0 },
      uCloudCover: { value: 0 },
      uTime: { value: 0 },
      uShowClouds: { value: 1 },
    };
    const skyGeo = new THREE.SphereGeometry(6600, 32, 20);
    const skyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERTEX,
      fragmentShader: SKY_FRAGMENT,
      uniforms: this.skyUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this.skyDome = new THREE.Mesh(skyGeo, skyMat);
    this.skyDome.frustumCulled = false;
    this.scene.add(this.skyDome);

    // 2. Starfield visible at night
    const starCount = 700;
    const positions = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.random() * Math.PI * 0.44;
      const r = 6100;
      positions[i * 3] = Math.cos(theta) * Math.sin(phi) * r;
      positions[i * 3 + 1] = Math.cos(phi) * r;
      positions[i * 3 + 2] = Math.sin(theta) * Math.sin(phi) * r;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.starMat = new THREE.PointsMaterial({
      color: 0xf1f5f9,
      size: 9.0,
      transparent: true,
      opacity: 0,
      fog: false,
    });
    this.stars = new THREE.Points(geo, this.starMat);
    this.stars.frustumCulled = false;
    this.scene.add(this.stars);

    // 2b. Subtle sunlit atmospheric dust motes around the player
    this.dustOffsets = new Float32Array(this.dustCount * 3);
    const dustPos = new Float32Array(this.dustCount * 3);
    for (let i = 0; i < this.dustCount; i++) {
      this.dustOffsets[i * 3] = (Math.random() - 0.5) * 30;
      this.dustOffsets[i * 3 + 1] = 0.6 + Math.random() * 8.5;
      this.dustOffsets[i * 3 + 2] = (Math.random() - 0.5) * 30;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
    const dc = document.createElement('canvas');
    dc.width = 32;
    dc.height = 32;
    const dctx = dc.getContext('2d')!;
    const dg = dctx.createRadialGradient(16, 16, 0, 16, 16, 16);
    dg.addColorStop(0, 'rgba(255,244,214,0.95)');
    dg.addColorStop(0.5, 'rgba(255,244,214,0.35)');
    dg.addColorStop(1, 'rgba(255,244,214,0)');
    dctx.fillStyle = dg;
    dctx.fillRect(0, 0, 32, 32);
    const dustSprite = new THREE.CanvasTexture(dc);
    this.dustMat = new THREE.PointsMaterial({
      color: 0xfef3c7,
      map: dustSprite,
      size: 0.14,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    this.dustPoints = new THREE.Points(dustGeo, this.dustMat);
    this.dustPoints.frustumCulled = false;
    this.scene.add(this.dustPoints);

    // 3. HDR procedural IBL Environment probe (HalfFloat HDR radiance)
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.pmrem.compileEquirectangularShader();
    this.envScene = new THREE.Scene();
    this.envTopMesh = new THREE.Mesh(
      new THREE.SphereGeometry(20, 16, 12),
      new THREE.MeshBasicMaterial({ color: 0xaad8f5, side: THREE.BackSide })
    );
    this.envGroundMesh = new THREE.Mesh(
      new THREE.CircleGeometry(18, 16),
      new THREE.MeshBasicMaterial({ color: 0x5c5346 })
    );
    this.envGroundMesh.rotation.x = -Math.PI / 2;
    this.envGroundMesh.position.y = -2;
    this.envSunMesh = new THREE.Mesh(
      new THREE.SphereGeometry(2.6, 10, 10),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(11.0, 9.8, 7.2) })
    );
    this.envSunMesh.position.set(8, 12, 5);
    this.envScene.add(this.envTopMesh, this.envGroundMesh, this.envSunMesh);
    this.rebuildEnvMap();
  }

  public setQualityOptions(useClouds: boolean, useReflections: boolean, fogScale: number): void {
    this.skyUniforms.uShowClouds.value = useClouds ? 1.0 : 0.0;
    this.useReflections = useReflections;
    this.fogDensityScale = fogScale;
    if (!useReflections) {
      this.scene.environment = null;
    } else if (!this.scene.environment) {
      this.rebuildEnvMap();
    }
  }

  public cyclePreset(): string {
    if (this.timeHours >= 7 && this.timeHours < 16.5) {
      this.timeHours = 17.9;
      return 'Golden Sunset (17:54)';
    }
    if (this.timeHours >= 16.5 && this.timeHours < 20.5) {
      this.timeHours = 22.0;
      return 'Night (22:00)';
    }
    this.timeHours = 9.5;
    return 'Morning (09:30)';
  }

  public setTimeHours(h: number): void {
    this.timeHours = ((h % 24) + 24) % 24;
  }

  public getFormattedTime(): string {
    const h = Math.floor(this.timeHours) % 24;
    const m = Math.floor((this.timeHours - Math.floor(this.timeHours)) * 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  public update(
    dt: number,
    focusX: number,
    focusZ: number,
    cloudCover = 0,
    rainIntensity = 0,
    lightningFlash = 0
  ): number {
    this.timeHours = (this.timeHours + dt * this.cycleSpeed) % 24;
    this.skyUniforms.uTime.value += dt;

    const sunAngle = ((this.timeHours - 6) / 24) * Math.PI * 2;
    const elev = Math.sin(sunAngle);
    const horiz = Math.cos(sunAngle);

    this.skyUniforms.uSunDir.value.set(horiz, elev, 0.35).normalize();

    this.sunLight.position.set(
      focusX + horiz * 180,
      Math.max(22, elev * 210),
      focusZ + 75
    );
    this.sunLight.target.position.set(focusX, 0, focusZ);

    this.nightFactor = THREE.MathUtils.clamp((-elev + 0.12) / 0.45, 0, 1);
    const sunsetWeight = THREE.MathUtils.clamp(1 - Math.abs(elev) * 4.2, 0, 1);

    if (elev >= 0) {
      this.tempTop.copy(this.dayTop).lerp(this.sunsetTop, sunsetWeight * 0.62);
      this.tempHoriz.copy(this.dayHoriz).lerp(this.sunsetHoriz, sunsetWeight * 0.56);
    } else {
      const t = Math.min(1, (-elev) * 3.8 + 0.25);
      this.tempTop.copy(this.sunsetTop).lerp(this.nightTop, t);
      this.tempHoriz.copy(this.sunsetHoriz).lerp(this.nightHoriz, t);
    }

    if (this.nightFactor > 0.72) {
      const nT = (this.nightFactor - 0.72) * 3.57;
      this.tempTop.lerp(this.nightTop, nT);
      this.tempHoriz.lerp(this.nightHoriz, nT);
    }

    this.skyUniforms.uTopColor.value.copy(this.tempTop);
    this.skyUniforms.uHorizonColor.value.copy(this.tempHoriz);
    if (cloudCover > 0.01) {
      const overcastMix = cloudCover * (1 - this.nightFactor * 0.65);
      this.tempTop.lerp(this.overcastTop, overcastMix * 0.85);
      this.tempHoriz.lerp(this.overcastHoriz, overcastMix * 0.85);
      this.skyUniforms.uTopColor.value.copy(this.tempTop);
      this.skyUniforms.uHorizonColor.value.copy(this.tempHoriz);
    }
    if (lightningFlash > 0.02) {
      this.tempHoriz.lerp(new THREE.Color(0xe0f2fe), lightningFlash * 0.45);
      this.skyUniforms.uHorizonColor.value.copy(this.tempHoriz);
    }
    this.skyUniforms.uNightFactor.value = Math.min(1, this.nightFactor + cloudCover * 0.22);
    this.skyUniforms.uSunsetGlow.value = sunsetWeight * (1 - cloudCover * 0.65);
    this.skyUniforms.uCloudCover.value = cloudCover;

    // Warm neutral golden-hour sunlight instead of oversaturated orange
    this.tempSun.setHex(
      sunsetWeight > 0.35 ? 0xffdfc0 : this.nightFactor > 0.6 ? 0x9ebef0 : 0xfff8ea
    );
    this.skyUniforms.uSunColor.value.copy(this.tempSun);

    // Match fog to horizon color so distant world edges dissolve naturally into warm Rajkot haze
    (this.scene.background as THREE.Color).copy(this.tempHoriz);
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.color.copy(this.tempHoriz);
      this.scene.fog.density =
        (0.00058 + this.nightFactor * 0.00032 + rainIntensity * 0.001 + cloudCover * 0.00024) *
        this.fogDensityScale;
    }

    const sunDim = 1 - cloudCover * 0.56;
    this.sunLight.intensity =
      THREE.MathUtils.lerp(2.65, 0.46, this.nightFactor) * sunDim + lightningFlash * 2.6;
    this.sunLight.color.copy(this.tempSun);

    this.hemiLight.intensity =
      THREE.MathUtils.lerp(0.92, 0.52, this.nightFactor) * (1 - cloudCover * 0.2) + lightningFlash * 0.9;
    this.hemiLight.color.copy(this.tempTop).lerp(new THREE.Color(0xffffff), 0.38);
    this.hemiLight.groundColor.setHex(this.nightFactor > 0.5 ? 0x283548 : 0x7a7062);

    // Filmic exposure adapts subtly without crushing night shadows
    this.renderer.toneMappingExposure = THREE.MathUtils.lerp(1.04, 1.26, this.nightFactor);

    this.skyDome.position.set(focusX, 0, focusZ);
    this.stars.position.set(focusX, 0, focusZ);
    this.starMat.opacity = Math.max(0, (this.nightFactor - 0.45) / 0.55) * 0.9;

    // Subtle sunlit dust motes (hidden in rain or low detail clouds-off)
    const showDust = this.skyUniforms.uShowClouds.value > 0.5 && rainIntensity < 0.2 && this.nightFactor < 0.7;
    this.dustPoints.visible = showDust;
    if (showDust) {
      const posAttr = this.dustPoints.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      const t = this.skyUniforms.uTime.value;
      for (let i = 0; i < this.dustCount; i++) {
        const ix = i * 3;
        arr[ix] = focusX + this.dustOffsets[ix] + Math.sin(t * 0.35 + i) * 1.1;
        arr[ix + 1] = this.dustOffsets[ix + 1] + Math.cos(t * 0.42 + i * 0.7) * 0.45;
        arr[ix + 2] = focusZ + this.dustOffsets[ix + 2] + Math.sin(t * 0.28 + i * 1.3) * 1.1;
      }
      posAttr.needsUpdate = true;
      this.dustMat.opacity = (0.14 + sunsetWeight * 0.16) * (1 - this.nightFactor);
    }

    // Refresh PBR reflections periodically as sky changes significantly
    if (this.useReflections && Math.abs(this.nightFactor - this.lastEnvNight) > 0.14) {
      this.lastEnvNight = this.nightFactor;
      this.rebuildEnvMap();
    }

    return this.nightFactor;
  }

  private rebuildEnvMap(): void {
    (this.envTopMesh.material as THREE.MeshBasicMaterial).color.copy(this.tempHoriz);
    (this.envGroundMesh.material as THREE.MeshBasicMaterial).color.setHex(
      this.nightFactor > 0.5 ? 0x1e293b : 0x585046
    );
    const sunMat = this.envSunMesh.material as THREE.MeshBasicMaterial;
    if (this.nightFactor > 0.6) {
      sunMat.color.setRGB(1.2, 1.8, 3.2);
    } else {
      sunMat.color.copy(this.tempSun).multiplyScalar(9.5);
    }
    this.envSunMesh.position.copy(this.skyUniforms.uSunDir.value).multiplyScalar(14);
    if (this.envRT) {
      this.envRT.dispose();
    }
    this.envRT = this.pmrem.fromScene(this.envScene, 0.03);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = THREE.MathUtils.lerp(0.82, 0.48, this.nightFactor);
  }
}
