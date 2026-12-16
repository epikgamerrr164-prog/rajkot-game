import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { BokehPass } from 'three/examples/jsm/postprocessing/BokehPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import type { GraphicsExtraOptions, QualityPreset } from './GraphicsConfig';

const COLOR_GRADE_MOTION_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    uContrast: { value: 1.05 },
    uSaturation: { value: 1.04 },
    uVignette: { value: 0.14 },
    uMotionAmount: { value: 0.0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uContrast;
    uniform float uSaturation;
    uniform float uVignette;
    uniform float uMotionAmount;
    varying vec2 vUv;

    void main() {
      vec2 center = vec2(0.5);
      vec2 dir = vUv - center;
      vec3 col;

      if (uMotionAmount > 0.002) {
        // Lightweight radial speed blur anchored cleanly near screen center
        float radial = length(dir);
        vec2 stepUv = dir * uMotionAmount * radial * 0.032;
        vec3 acc = texture2D(tDiffuse, vUv).rgb * 0.36;
        acc += texture2D(tDiffuse, clamp(vUv - stepUv * 0.5, 0.001, 0.999)).rgb * 0.24;
        acc += texture2D(tDiffuse, clamp(vUv - stepUv, 0.001, 0.999)).rgb * 0.18;
        acc += texture2D(tDiffuse, clamp(vUv + stepUv * 0.5, 0.001, 0.999)).rgb * 0.14;
        acc += texture2D(tDiffuse, clamp(vUv + stepUv, 0.001, 0.999)).rgb * 0.08;
        col = acc;
      } else {
        col = texture2D(tDiffuse, vUv).rgb;
      }

      // Neutral contrast & saturation balance (zero harsh orange tint)
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(luma), col, uSaturation);
      col = (col - 0.5) * uContrast + 0.5;
      col = max(col, vec3(0.0));

      float dist = length(dir) * 1.414;
      float vig = 1.0 - smoothstep(0.58, 1.15, dist) * uVignette;
      col *= vig;

      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

export class PostProcessingPipeline {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private gtaoPass: GTAOPass | null = null;
  private bokehPass: BokehPass | null = null;
  private gradePass: ShaderPass | null = null;
  private useComposer = false;

  private currentPreset: QualityPreset | null = null;
  private currentExtras: GraphicsExtraOptions = {
    adaptiveRes: true,
    motionBlur: false,
    depthOfField: false,
  };
  private renderScale = 1.0;
  private manualRenderScale: number | null = null;
  private perfTimer = 0;
  private perfFrames = 0;
  private targetFps = 60;
  public setTargetFps(fps: number): void { this.targetFps = fps; }

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
  }

  public getRenderScale(): number {
    return this.renderScale;
  }

  public setManualRenderScale(scale: number | null): void {
    this.manualRenderScale = scale !== null ? THREE.MathUtils.clamp(scale, 0.5, 1.5) : null;
    if (this.manualRenderScale !== null) {
      this.renderScale = this.manualRenderScale;
      this.setSize(window.innerWidth, window.innerHeight);
    }
  }

  public configure(preset: QualityPreset, extras?: GraphicsExtraOptions): void {
    this.currentPreset = preset;
    if (extras) this.currentExtras = { ...extras };
    this.dispose();

    const w = window.innerWidth;
    const h = window.innerHeight;
    const effRatio = Math.min(window.devicePixelRatio, preset.pixelRatioCap) * this.renderScale;

    this.renderer.setPixelRatio(effRatio);
    this.renderer.setSize(w, h);

    const needsComposer =
      preset.useBloom ||
      preset.useAO ||
      preset.msaaSamples > 0 ||
      this.currentExtras.motionBlur ||
      this.currentExtras.depthOfField;

    if (!needsComposer) {
      this.useComposer = false;
      return;
    }

    const renderTarget = new THREE.WebGLRenderTarget(
      Math.max(1, Math.floor(w * effRatio)),
      Math.max(1, Math.floor(h * effRatio)),
      { type: THREE.HalfFloatType, samples: preset.msaaSamples }
    );

    const composer = new EffectComposer(this.renderer, renderTarget);
    composer.setPixelRatio(effRatio);
    composer.setSize(w, h);

    const renderPass = new RenderPass(this.scene, this.camera);
    composer.addPass(renderPass);

    if (preset.useAO) {
      const gtaoPass = new GTAOPass(this.scene, this.camera, w, h);
      gtaoPass.updateGtaoMaterial({
        radius: 1.35,
        distanceExponent: 1.6,
        thickness: 1.5,
        scale: 1.0,
        samples: 8,
      });
      gtaoPass.output = GTAOPass.OUTPUT.Default;
      gtaoPass.blendIntensity = 0.56;
      composer.addPass(gtaoPass);
      this.gtaoPass = gtaoPass;
    }

    if (this.currentExtras.depthOfField) {
      const bokeh = new BokehPass(this.scene, this.camera, {
        focus: 18.0,
        aperture: 0.00018,
        maxblur: 0.006,
      });
      composer.addPass(bokeh);
      this.bokehPass = bokeh;
    }

    if (preset.useBloom) {
      const bloomPass = new UnrealBloomPass(new THREE.Vector2(w, h), 0.16, 0.4, 0.94);
      composer.addPass(bloomPass);
      this.bloomPass = bloomPass;
    }

    const gradePass = new ShaderPass(COLOR_GRADE_MOTION_SHADER);
    composer.addPass(gradePass);
    this.gradePass = gradePass;

    const outputPass = new OutputPass();
    composer.addPass(outputPass);

    this.composer = composer;
    this.useComposer = true;
  }

  public setSize(width: number, height: number): void {
    const preset = this.currentPreset;
    const baseCap = preset ? preset.pixelRatioCap : 1.25;
    const effRatio = Math.min(window.devicePixelRatio, baseCap) * this.renderScale;
    this.renderer.setPixelRatio(effRatio);
    this.renderer.setSize(width, height);
    if (this.composer) {
      this.composer.setPixelRatio(effRatio);
      this.composer.setSize(width, height);
    }
    if (this.gtaoPass) {
      this.gtaoPass.setSize(width, height);
    }
    if (this.bloomPass) {
      this.bloomPass.setSize(width, height);
    }
    if (this.bokehPass) {
      this.bokehPass.setSize(width, height);
    }
  }

  public updateAdaptiveAndMotion(dt: number, speedKmh: number, nightFactor: number): void {
    if (this.bloomPass) {
      this.bloomPass.strength = 0.14 + nightFactor * 0.24;
      this.bloomPass.threshold = 0.96 - nightFactor * 0.14;
    }
    if (this.gradePass) {
      const targetBlur = this.currentExtras.motionBlur
        ? THREE.MathUtils.clamp((speedKmh - 22) / 120, 0, 1)
        : 0;
      this.gradePass.uniforms.uMotionAmount.value = targetBlur;
      this.gradePass.uniforms.uContrast.value = 1.03 - nightFactor * 0.02;
    }

    if (this.currentExtras.adaptiveRes && this.currentPreset && this.manualRenderScale === null) {
      this.perfTimer += dt;
      this.perfFrames++;
      if (this.perfTimer >= 1.5) {
        const fps = this.perfFrames / this.perfTimer;
        this.perfTimer = 0;
        this.perfFrames = 0;
        let nextScale = this.renderScale;
        const minimum = this.currentPreset.label.startsWith('MOBILE_') ? 0.55 : 0.78;
        if (fps < this.targetFps * 0.88 && this.renderScale > minimum) {
          nextScale = Math.max(minimum, Number((this.renderScale - 0.08).toFixed(2)));
        } else if (fps >= this.targetFps * 0.98 && this.renderScale < 1.0) {
          nextScale = Math.min(1.0, Number((this.renderScale + 0.06).toFixed(2)));
        }
        if (Math.abs(nextScale - this.renderScale) >= 0.04) {
          this.renderScale = nextScale;
          this.setSize(window.innerWidth, window.innerHeight);
        }
      }
    } else if (this.manualRenderScale !== null && Math.abs(this.renderScale - this.manualRenderScale) > 0.005) {
      this.renderScale = this.manualRenderScale;
      this.setSize(window.innerWidth, window.innerHeight);
    } else if (this.manualRenderScale === null && this.renderScale !== 1.0) {
      this.renderScale = 1.0;
      this.setSize(window.innerWidth, window.innerHeight);
    }
  }

  public render(): void {
    if (this.useComposer && this.composer) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  public dispose(): void {
    if (this.composer) {
      for (const pass of this.composer.passes) pass.dispose();
      this.composer.dispose();
      this.composer = null;
    }
    this.gtaoPass = null;
    this.bloomPass = null;
    this.bokehPass = null;
    this.gradePass = null;
  }
}
