import * as THREE from 'three';
import gsap from 'gsap';
import type { PresetId } from '../types';

export type SceneViewId = 'studio' | 'examples' | 'prompts';

interface PresetPalette {
  bgDeep: THREE.Color;
  bgHorizon: THREE.Color;
  surfaceLow: THREE.Color;
  surfaceHigh: THREE.Color;
  contour: THREE.Color;
  particle: THREE.Color;
  freq: number;
  amp: number;
  modeBoard: number;
  modeLecture: number;
  modeScratch: number;
}

const PRESET_PALETTES: Record<PresetId, PresetPalette> = {
  board: {
    bgDeep: new THREE.Color(0x060910),
    bgHorizon: new THREE.Color(0x0e1829),
    surfaceLow: new THREE.Color(0x0a1322),
    surfaceHigh: new THREE.Color(0x28569c),
    contour: new THREE.Color(0x6eb0ff),
    particle: new THREE.Color(0x8bc2ff),
    freq: 1.0,
    amp: 1.05,
    modeBoard: 1.0,
    modeLecture: 0.0,
    modeScratch: 0.0,
  },
  lecture: {
    bgDeep: new THREE.Color(0x060c0c),
    bgHorizon: new THREE.Color(0x0d1f20),
    surfaceLow: new THREE.Color(0x081718),
    surfaceHigh: new THREE.Color(0x1f6e62),
    contour: new THREE.Color(0x52d4b5),
    particle: new THREE.Color(0x7ee6cc),
    freq: 1.15,
    amp: 1.12,
    modeBoard: 0.0,
    modeLecture: 1.0,
    modeScratch: 0.0,
  },
  scratchpad: {
    bgDeep: new THREE.Color(0x0b0907),
    bgHorizon: new THREE.Color(0x1f1710),
    surfaceLow: new THREE.Color(0x17110b),
    surfaceHigh: new THREE.Color(0x8c5a20),
    contour: new THREE.Color(0xf0b85c),
    particle: new THREE.Color(0xf6cf88),
    freq: 1.25,
    amp: 0.96,
    modeBoard: 0.0,
    modeLecture: 0.0,
    modeScratch: 1.0,
  },
};

const VIEW_CAMERAS: Record<SceneViewId, { pos: [number, number, number]; look: [number, number, number] }> = {
  studio: { pos: [0.0, 5.4, 10.6], look: [0.0, -0.4, 0.0] },
  examples: { pos: [2.4, 6.2, 11.4], look: [0.0, -0.6, -0.4] },
  prompts: { pos: [-2.2, 4.9, 9.8], look: [0.0, -0.2, 0.0] },
};

const BG_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.9999, 1.0);
  }
`;

const BG_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform vec2 uResolution;
  uniform vec2 uPointer;
  uniform vec3 uBgDeep;
  uniform vec3 uBgHorizon;
  uniform vec3 uContour;

  varying vec2 vUv;

  // ALU hash (no sin() hash variance across GPUs per shader-art-coding)
  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  // TPDF dithering to prevent dark-gradient banding
  float ditherTPDF(vec2 fragCoord) {
    float n1 = hash12(fragCoord);
    float n2 = hash12(fragCoord + vec2(17.13, 31.71));
    return (n1 + n2 - 1.0) / 255.0;
  }

  void main() {
    vec2 aspect = vec2(uResolution.x / max(uResolution.y, 1.0), 1.0);
    vec2 p = (vUv - 0.5) * aspect;

    // Gentle cursor-reactive radial light center
    vec2 focus = vec2(uPointer.x * 0.25, 0.30 + uPointer.y * 0.10);
    float dist = length(p - focus);
    float glow = exp(-dist * dist * 1.45);

    vec3 col = mix(uBgDeep, uBgHorizon, clamp(vUv.y * 0.72 + glow * 0.55, 0.0, 1.0));

    // Faint drafting polar rings in deep background
    float r = length(p + vec2(0.0, 0.18));
    float ringFreq = 6.5;
    float ringWave = abs(fract(r * ringFreq - uTime * 0.035) - 0.5);
    float ringFw = max(fwidth(r * ringFreq), 0.001);
    float rings = (1.0 - smoothstep(0.0, ringFw * 1.6, ringWave)) * exp(-r * 1.5);
    col += uContour * rings * 0.045;

    // Subtle vignette
    float vig = 1.0 - smoothstep(0.45, 1.35, length((vUv - 0.5) * vec2(1.15, 1.0)));
    col *= mix(0.68, 1.0, vig);

    // Output linear through Three.js tone mapping & colorspace chunks
    gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    gl_FragColor.rgb += ditherTPDF(gl_FragCoord.xy);
  }
`;

const MANIFOLD_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uFreq;
  uniform float uAmp;
  uniform float uModeBoard;
  uniform float uModeLecture;
  uniform float uModeScratch;
  uniform float uScroll;

  varying vec3 vWorldPos;
  varying vec3 vNormalDir;
  varying float vHeight;
  varying vec2 vGridUv;

  float evalHeight(vec2 xz) {
    float r = length(xz);
    float t = uTime * 0.55;
    float f = uFreq;

    // Board Exam: damped harmonic cosine plane
    float hBoard = cos(xz.x * 0.52 * f + t * 0.45) * cos(xz.y * 0.48 * f - t * 0.30) * 1.15;
    hBoard += 0.42 * sin(r * 1.15 * f - t * 0.8) * exp(-r * 0.14);

    // University Lecture: hyperbolic paraboloid saddle with analytic wave
    float hLecture = 0.065 * (xz.x * xz.x - xz.y * xz.y) * exp(-r * r * 0.018);
    hLecture += 0.72 * sin(xz.x * 0.42 * f + t * 0.5) * exp(-abs(xz.y) * 0.11);
    hLecture += 0.28 * cos(r * 1.3 * f - t * 0.7) * exp(-r * 0.11);

    // Scratchpad: dual-focus interference ripples
    float d1 = length(xz - vec2(-2.9, -0.8));
    float d2 = length(xz - vec2(2.9, 0.9));
    float hScratch = 0.55 * sin(d1 * 1.35 * f - t * 0.95) * exp(-d1 * 0.12);
    hScratch += 0.55 * sin(d2 * 1.28 * f - t * 0.78) * exp(-d2 * 0.12);

    float total = hBoard * uModeBoard + hLecture * uModeLecture + hScratch * uModeScratch;
    float falloff = exp(-r * r * 0.0085);
    float scrollBend = sin(xz.x * 0.25 + uScroll * 3.14159) * uScroll * 0.35;
    return (total + scrollBend) * uAmp * falloff;
  }

  void main() {
    vec2 xz = position.xz;
    float h = evalHeight(xz);

    // Central finite-difference normal for crisp analytical lighting
    float eps = 0.16;
    float hx = evalHeight(xz + vec2(eps, 0.0)) - evalHeight(xz - vec2(eps, 0.0));
    float hz = evalHeight(xz + vec2(0.0, eps)) - evalHeight(xz - vec2(0.0, eps));
    vec3 n = normalize(vec3(-hx, 2.0 * eps, -hz));

    vec3 displaced = vec3(position.x, h, position.z);
    vec4 worldPos = modelMatrix * vec4(displaced, 1.0);

    vWorldPos = worldPos.xyz;
    vNormalDir = normalize(mat3(modelMatrix) * n);
    vHeight = h;
    vGridUv = xz;

    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const MANIFOLD_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uSurfaceLow;
  uniform vec3 uSurfaceHigh;
  uniform vec3 uContour;
  uniform vec3 uBgDeep;
  uniform float uOpacity;

  varying vec3 vWorldPos;
  varying vec3 vNormalDir;
  varying float vHeight;
  varying vec2 vGridUv;

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float ditherTPDF(vec2 fragCoord) {
    return (hash12(fragCoord) + hash12(fragCoord + vec2(11.7, 29.3)) - 1.0) / 255.0;
  }

  void main() {
    vec3 N = normalize(vNormalDir);
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(vec3(0.45, 0.85, 0.55));
    vec3 H = normalize(L + V);

    // Linear shading
    float ndl = clamp(dot(N, L), 0.0, 1.0);
    float spec = pow(clamp(dot(N, H), 0.0, 1.0), 42.0);
    float fresnel = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.2);

    float hNorm = clamp((vHeight + 1.25) / 2.5, 0.0, 1.0);
    vec3 baseCol = mix(uSurfaceLow, uSurfaceHigh, hNorm);

    vec3 lit = baseCol * (0.24 + 0.62 * ndl) + uContour * (fresnel * 0.30 + spec * 0.22);

    // Anti-aliased iso-elevation contours (fwidth kept outside branches)
    float contourCoord = vHeight * 3.0;
    float cDist = abs(fract(contourCoord) - 0.5);
    float cFw = max(fwidth(contourCoord), 0.002);
    float contourLine = 1.0 - smoothstep(0.0, cFw * 1.4, cDist);

    // Anti-aliased coordinate drafting grid
    vec2 gCoord = vGridUv * 0.62;
    vec2 gDist = abs(fract(gCoord - 0.5) - 0.5);
    vec2 gFw = max(fwidth(gCoord), vec2(0.002));
    vec2 gMask = 1.0 - smoothstep(vec2(0.0), gFw * 1.2, gDist);
    float gridLine = max(gMask.x, gMask.y);

    // Highlight primary axes (x=0, z=0) subtly
    vec2 axisFw = max(fwidth(vGridUv), vec2(0.002));
    vec2 axisMask = 1.0 - smoothstep(vec2(0.0), axisFw * 1.5, abs(vGridUv));
    float axisLine = max(axisMask.x, axisMask.y);

    vec3 col = lit;
    col += uContour * gridLine * 0.14;
    col += uContour * contourLine * 0.38;
    col += uContour * axisLine * 0.28;

    // Seamless radial distance fade into obsidian void
    float radialFade = 1.0 - smoothstep(5.2, 13.6, length(vGridUv));
    col = mix(uBgDeep, col, radialFade);

    gl_FragColor = vec4(max(col, vec3(0.0)), uOpacity * radialFade);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    gl_FragColor.rgb += ditherTPDF(gl_FragCoord.xy);
  }
`;

const PARTICLES_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uSize;
  uniform float uAmp;
  uniform float uPixelRatio;

  attribute float aSeed;
  varying float vAlpha;

  void main() {
    vec3 p = position;
    float phase = uTime * 0.35 + aSeed * 6.28318;
    p.y += sin(phase + p.x * 0.45) * 0.28 * uAmp;
    p.x += cos(phase * 0.7 + p.z * 0.3) * 0.14;

    vec4 mvPos = modelViewMatrix * vec4(p, 1.0);
    float depth = max(-mvPos.z, 1.0);
    gl_PointSize = clamp(uSize * uPixelRatio * (9.5 / depth), 1.5, 14.0);
    gl_Position = projectionMatrix * mvPos;

    float twinkle = 0.55 + 0.45 * sin(uTime * 1.4 + aSeed * 25.0);
    vAlpha = twinkle * smoothstep(22.0, 6.0, depth) * 0.65;
  }
`;

const PARTICLES_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uColor;
  varying float vAlpha;

  void main() {
    float d = length(gl_PointCoord - 0.5);
    if (d > 0.5) discard;
    float soft = 1.0 - smoothstep(0.0, 0.5, d);
    gl_FragColor = vec4(uColor * soft, soft * vAlpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class MathFieldScene {
  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private bgScene: THREE.Scene;
  private bgCamera: THREE.Camera;
  private timer: THREE.Timer;
  private disposed = false;
  private paused = false;
  private reducedMotion = false;
  private scrollProgress = 0;
  private elapsedSim = 0;

  private pointerTarget = new THREE.Vector2(0, 0);
  private pointerSmooth = new THREE.Vector2(0, 0);
  private camPosTarget = new THREE.Vector3(0.0, 5.4, 10.6);
  private camLookTarget = new THREE.Vector3(0.0, -0.4, 0.0);
  private camLookCurrent = new THREE.Vector3(0.0, -0.4, 0.0);

  private bgMat: THREE.ShaderMaterial;
  private bgGeo: THREE.PlaneGeometry;
  private manifoldMat: THREE.ShaderMaterial;
  private manifoldGeo: THREE.PlaneGeometry;
  private manifoldMesh: THREE.Mesh;
  private particleMat: THREE.ShaderMaterial;
  private particleGeo: THREE.BufferGeometry;
  private particlePoints: THREE.Points;

  private resizeHandler: () => void;
  private pointerMoveHandler: (e: PointerEvent) => void;
  private contextLostHandler: (e: Event) => void;
  private contextRestoredHandler: () => void;
  private mediaQuery: MediaQueryList;
  private mediaHandler: (e: MediaQueryListEvent) => void;

  constructor(canvas: HTMLCanvasElement, initialPreset: PresetId, initialView: SceneViewId) {
    this.canvas = canvas;
    this.scene = new THREE.Scene();
    this.bgScene = new THREE.Scene();
    this.bgCamera = new THREE.Camera();
    this.camera = new THREE.PerspectiveCamera(42, window.innerWidth / Math.max(window.innerHeight, 1), 0.2, 80);
    this.timer = new THREE.Timer();
    this.timer.connect(document);

    this.mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.reducedMotion = this.mediaQuery.matches;

    const pal = PRESET_PALETTES[initialPreset];
    const isMobile = window.innerWidth < 768;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, isMobile ? 1.5 : 2);

    // Background quad shader
    this.bgGeo = new THREE.PlaneGeometry(2, 2);
    this.bgMat = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uResolution: { value: new THREE.Vector2(window.innerWidth, window.innerHeight) },
        uPointer: { value: new THREE.Vector2(0, 0) },
        uBgDeep: { value: pal.bgDeep.clone() },
        uBgHorizon: { value: pal.bgHorizon.clone() },
        uContour: { value: pal.contour.clone() },
      },
      vertexShader: BG_VERTEX_SHADER,
      fragmentShader: BG_FRAGMENT_SHADER,
    });
    const bgMesh = new THREE.Mesh(this.bgGeo, this.bgMat);
    bgMesh.frustumCulled = false;
    this.bgScene.add(bgMesh);

    // Parametric mathematical manifold
    const segs = isMobile ? 64 : 112;
    this.manifoldGeo = new THREE.PlaneGeometry(28, 28, segs, segs);
    this.manifoldGeo.rotateX(-Math.PI / 2);

    this.manifoldMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: true,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uFreq: { value: pal.freq },
        uAmp: { value: pal.amp },
        uModeBoard: { value: pal.modeBoard },
        uModeLecture: { value: pal.modeLecture },
        uModeScratch: { value: pal.modeScratch },
        uScroll: { value: 0 },
        uSurfaceLow: { value: pal.surfaceLow.clone() },
        uSurfaceHigh: { value: pal.surfaceHigh.clone() },
        uContour: { value: pal.contour.clone() },
        uBgDeep: { value: pal.bgDeep.clone() },
        uOpacity: { value: 0.72 },
      },
      vertexShader: MANIFOLD_VERTEX_SHADER,
      fragmentShader: MANIFOLD_FRAGMENT_SHADER,
    });

    this.manifoldMesh = new THREE.Mesh(this.manifoldGeo, this.manifoldMat);
    this.manifoldMesh.position.set(0, -1.6, -1.2);
    // Displaced in vertex shader — disable frustum culling per threejs-fundamentals
    this.manifoldMesh.frustumCulled = false;
    this.scene.add(this.manifoldMesh);

    // Seeded GPU lattice particles
    const count = isMobile ? 550 : 1250;
    const rng = mulberry32(20261229);
    const positions = new Float32Array(count * 3);
    const seeds = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      const radius = 2.0 + Math.sqrt(rng()) * 13.5;
      const angle = rng() * Math.PI * 2;
      positions[i * 3] = Math.cos(angle) * radius;
      positions[i * 3 + 1] = -1.2 + (rng() - 0.15) * 4.8;
      positions[i * 3 + 2] = Math.sin(angle) * radius - 1.2;
      seeds[i] = rng();
    }

    this.particleGeo = new THREE.BufferGeometry();
    this.particleGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.particleGeo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));

    this.particleMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uSize: { value: 3.4 },
        uAmp: { value: pal.amp },
        uPixelRatio: { value: pixelRatio },
        uColor: { value: pal.particle.clone() },
      },
      vertexShader: PARTICLES_VERTEX_SHADER,
      fragmentShader: PARTICLES_FRAGMENT_SHADER,
    });

    this.particlePoints = new THREE.Points(this.particleGeo, this.particleMat);
    this.particlePoints.frustumCulled = false;
    this.scene.add(this.particlePoints);

    // Initial camera pose
    const camPose = VIEW_CAMERAS[initialView];
    this.camera.position.set(...camPose.pos);
    this.camPosTarget.set(...camPose.pos);
    this.camLookTarget.set(...camPose.look);
    this.camLookCurrent.set(...camPose.look);
    this.camera.lookAt(this.camLookCurrent);

    // Initialize WebGLRenderer gracefully
    try {
      this.renderer = new THREE.WebGLRenderer({
        canvas: this.canvas,
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance',
      });
      this.renderer.autoClear = false;
      this.renderer.setPixelRatio(pixelRatio);
      this.renderer.setSize(window.innerWidth, window.innerHeight, false);
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.05;
      this.renderer.domElement.dataset.webglActive = 'true';
    } catch {
      this.renderer = null;
      this.canvas.style.display = 'none';
      document.documentElement.classList.add('no-webgl');
    }

    this.resizeHandler = () => this.onResize();
    this.pointerMoveHandler = (e: PointerEvent) => {
      this.pointerTarget.set(
        (e.clientX / Math.max(window.innerWidth, 1)) * 2 - 1,
        -((e.clientY / Math.max(window.innerHeight, 1)) * 2 - 1)
      );
    };
    this.contextLostHandler = (e: Event) => {
      e.preventDefault();
      this.renderer?.setAnimationLoop(null);
    };
    this.contextRestoredHandler = () => {
      if (!this.disposed && this.renderer) {
        this.renderer.setAnimationLoop(() => this.tick());
      }
    };
    this.mediaHandler = (e: MediaQueryListEvent) => {
      this.reducedMotion = e.matches;
      this.renderSingleFrame();
    };

    window.addEventListener('resize', this.resizeHandler, { passive: true });
    window.addEventListener('pointermove', this.pointerMoveHandler, { passive: true });
    this.canvas.addEventListener('webglcontextlost', this.contextLostHandler);
    this.canvas.addEventListener('webglcontextrestored', this.contextRestoredHandler);
    this.mediaQuery.addEventListener('change', this.mediaHandler);

    if (this.renderer) {
      // Advance a touch so frame 0 has expressive wave curvature
      this.elapsedSim = 1.6;
      this.applyTimeUniforms(this.elapsedSim);
      this.renderSingleFrame();
      this.renderer.setAnimationLoop(() => this.tick());
    }
  }

  public isPaused(): boolean {
    return this.paused || this.reducedMotion;
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
    if (paused) {
      this.renderSingleFrame();
    }
  }

  public setScrollProgress(progress: number): void {
    this.scrollProgress = THREE.MathUtils.clamp(progress, 0, 1);
    this.manifoldMat.uniforms.uScroll.value = this.scrollProgress;
    if (this.isPaused()) this.renderSingleFrame();
  }

  public setPreset(preset: PresetId): void {
    const pal = PRESET_PALETTES[preset];
    const dur = this.reducedMotion ? 0 : 0.85;
    const ease = 'power3.inOut';

    gsap.to(this.bgMat.uniforms.uBgDeep.value, { r: pal.bgDeep.r, g: pal.bgDeep.g, b: pal.bgDeep.b, duration: dur, ease, onUpdate: () => this.renderIfPaused() });
    gsap.to(this.bgMat.uniforms.uBgHorizon.value, { r: pal.bgHorizon.r, g: pal.bgHorizon.g, b: pal.bgHorizon.b, duration: dur, ease });
    gsap.to(this.bgMat.uniforms.uContour.value, { r: pal.contour.r, g: pal.contour.g, b: pal.contour.b, duration: dur, ease });

    gsap.to(this.manifoldMat.uniforms.uBgDeep.value, { r: pal.bgDeep.r, g: pal.bgDeep.g, b: pal.bgDeep.b, duration: dur, ease });
    gsap.to(this.manifoldMat.uniforms.uSurfaceLow.value, { r: pal.surfaceLow.r, g: pal.surfaceLow.g, b: pal.surfaceLow.b, duration: dur, ease });
    gsap.to(this.manifoldMat.uniforms.uSurfaceHigh.value, { r: pal.surfaceHigh.r, g: pal.surfaceHigh.g, b: pal.surfaceHigh.b, duration: dur, ease });
    gsap.to(this.manifoldMat.uniforms.uContour.value, { r: pal.contour.r, g: pal.contour.g, b: pal.contour.b, duration: dur, ease });
    gsap.to(this.manifoldMat.uniforms.uFreq, { value: pal.freq, duration: dur, ease });
    gsap.to(this.manifoldMat.uniforms.uAmp, { value: pal.amp, duration: dur, ease });
    gsap.to(this.manifoldMat.uniforms.uModeBoard, { value: pal.modeBoard, duration: dur, ease });
    gsap.to(this.manifoldMat.uniforms.uModeLecture, { value: pal.modeLecture, duration: dur, ease });
    gsap.to(this.manifoldMat.uniforms.uModeScratch, { value: pal.modeScratch, duration: dur, ease });

    gsap.to(this.particleMat.uniforms.uColor.value, { r: pal.particle.r, g: pal.particle.g, b: pal.particle.b, duration: dur, ease });
    gsap.to(this.particleMat.uniforms.uAmp, { value: pal.amp, duration: dur, ease });
  }

  public setView(view: SceneViewId): void {
    const pose = VIEW_CAMERAS[view];
    this.camPosTarget.set(...pose.pos);
    this.camLookTarget.set(...pose.look);
    if (this.isPaused()) {
      this.camera.position.copy(this.camPosTarget);
      this.camLookCurrent.copy(this.camLookTarget);
      this.camera.lookAt(this.camLookCurrent);
      this.renderSingleFrame();
    }
  }

  private renderIfPaused(): void {
    if (this.isPaused()) this.renderSingleFrame();
  }

  private applyTimeUniforms(t: number): void {
    this.bgMat.uniforms.uTime.value = t;
    this.manifoldMat.uniforms.uTime.value = t;
    this.particleMat.uniforms.uTime.value = t;
  }

  private tick(): void {
    if (this.disposed || !this.renderer) return;
    this.timer.update();
    const dt = Math.min(this.timer.getDelta(), 0.05);

    if (!this.isPaused()) {
      this.elapsedSim += dt;
      this.applyTimeUniforms(this.elapsedSim);

      // Gentle pointer parallax
      this.pointerSmooth.lerp(this.pointerTarget, Math.min(dt * 3.0, 1));
      this.bgMat.uniforms.uPointer.value.copy(this.pointerSmooth);

      const scrollLift = this.scrollProgress * 2.1;
      const desiredX = this.camPosTarget.x + this.pointerSmooth.x * 1.15;
      const desiredY = this.camPosTarget.y + this.pointerSmooth.y * 0.55 + scrollLift;
      const desiredZ = this.camPosTarget.z - this.scrollProgress * 1.6;

      this.camera.position.x = THREE.MathUtils.lerp(this.camera.position.x, desiredX, Math.min(dt * 2.6, 1));
      this.camera.position.y = THREE.MathUtils.lerp(this.camera.position.y, desiredY, Math.min(dt * 2.6, 1));
      this.camera.position.z = THREE.MathUtils.lerp(this.camera.position.z, desiredZ, Math.min(dt * 2.6, 1));
      this.camLookCurrent.lerp(this.camLookTarget, Math.min(dt * 2.6, 1));
      this.camera.lookAt(this.camLookCurrent);

      this.manifoldMesh.rotation.y = this.scrollProgress * 0.28 + Math.sin(this.elapsedSim * 0.08) * 0.04;
      this.particlePoints.rotation.y = this.elapsedSim * 0.018 + this.scrollProgress * 0.22;

      this.renderSingleFrame();
    }
  }

  private renderSingleFrame(): void {
    if (!this.renderer || this.disposed) return;
    this.renderer.clear();
    this.renderer.render(this.bgScene, this.bgCamera);
    this.renderer.clearDepth();
    this.renderer.render(this.scene, this.camera);
  }

  private onResize(): void {
    const w = window.innerWidth;
    const h = Math.max(window.innerHeight, 1);
    const isMobile = w < 768;
    const pr = Math.min(window.devicePixelRatio || 1, isMobile ? 1.5 : 2);

    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.bgMat.uniforms.uResolution.value.set(w, h);
    this.particleMat.uniforms.uPixelRatio.value = pr;

    if (this.renderer) {
      this.renderer.setPixelRatio(pr);
      this.renderer.setSize(w, h, false);
      this.renderSingleFrame();
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.timer.dispose();
    window.removeEventListener('resize', this.resizeHandler);
    window.removeEventListener('pointermove', this.pointerMoveHandler);
    this.canvas.removeEventListener('webglcontextlost', this.contextLostHandler);
    this.canvas.removeEventListener('webglcontextrestored', this.contextRestoredHandler);
    this.mediaQuery.removeEventListener('change', this.mediaHandler);

    if (this.renderer) {
      this.renderer.setAnimationLoop(null);
      this.renderer.dispose();
    }

    this.bgGeo.dispose();
    this.bgMat.dispose();
    this.manifoldGeo.dispose();
    this.manifoldMat.dispose();
    this.particleGeo.dispose();
    this.particleMat.dispose();
  }
}
