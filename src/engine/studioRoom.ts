import * as THREE from 'three';
import {
  buildStudioPalette,
  DEFAULT_STUDIO_COLOR,
  DEFAULT_STUDIO_GLOSS,
  type StudioPalette,
} from './studioPalette';

export { buildStudioPalette, DEFAULT_STUDIO_COLOR, DEFAULT_STUDIO_GLOSS, type StudioPalette };

// Default Studio palette (cool steel-slate glossy acrylic stage)
export const STUDIO_MARBLE_CONFIG: StudioPalette = buildStudioPalette(
  DEFAULT_STUDIO_COLOR,
  DEFAULT_STUDIO_GLOSS,
);

// Module-scoped scratch objects — zero per-frame allocations in the render loop
const _camPos = new THREE.Vector3();
const _camRight = new THREE.Vector3();
const _camUp = new THREE.Vector3();
const _camBack = new THREE.Vector3();
const _camForward = new THREE.Vector3();
const _rPos = new THREE.Vector3();
const _rRight = new THREE.Vector3();
const _rForward = new THREE.Vector3();
const _rUp = new THREE.Vector3();
const _rBack = new THREE.Vector3();
const _prevClearColor = new THREE.Color();
const _floorClipPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0.002);
const _invViewProj = new THREE.Matrix4();
const _virtualViewProj = new THREE.Matrix4();

const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

// Shared seamless studio backdrop & subtle corner vignette (evaluated identically by sky-dome & floor horizon)
const STUDIO_BACKDROP_GLSL = /* glsl */ `
vec3 evalStudioBackdrop(
  vec3 rayDir,
  vec3 keyDir,
  vec3 horizonCol,
  vec3 zenithCol,
  vec3 haloCol
) {
  vec3 rd = normalize(rayDir);
  float upness = clamp(rd.y, -0.35, 1.0);
  // Broad velvety studio back-wall gradient rolling smoothly upward with zero banding
  float horizonBand = exp(-pow(max(0.0, upness) / 0.68, 1.25));
  vec3 col = mix(zenithCol, horizonCol, horizonBand);
  // Subtle directional studio backlight wash giving calm atmospheric depth behind the character
  vec3 softLightDir = normalize(vec3(keyDir.x * 0.55, 0.14, -keyDir.z * 0.55));
  float backWash = dot(rd, softLightDir) * 0.5 + 0.5;
  col = mix(col, haloCol, pow(backWash, 2.4) * 0.14 * horizonBand);
  return col;
}

vec3 evalOrthoBackdropRay(vec3 camForward, vec4 clipPos) {
  vec2 ndc = clipPos.xy / max(abs(clipPos.w), 1e-5);
  return normalize(vec3(camForward.x, camForward.y + ndc.y * 0.24, camForward.z));
}

float evalStudioVignette(vec4 clipPos) {
  vec2 ndc = clipPos.xy / max(abs(clipPos.w), 1e-5);
  float r = length(ndc * vec2(0.84, 1.0));
  return 1.0 - smoothstep(0.56, 1.48, r) * 0.22;
}
`;

// Extract ONLY a razor-tight, sub-centimeter sole-to-floor contact crease (0..2.6 cm).
// Zero outward shadow blob — keeps the glossy acrylic reflection 100% pure right up to the edge of every shoe & toe.
const CONTACT_EXTRACT_FRAG = /* glsl */ `
precision highp float;
#include <packing>
uniform sampler2D tDepth;
uniform float uNear;
uniform float uFar;
uniform float uFloorOffset;
varying vec2 vUv;

void main() {
  float d = unpackRGBAToDepth(texture2D(tDepth, vUv));
  if (d >= 0.999) {
    gl_FragColor = vec4(0.0);
    return;
  }
  float viewDist = uNear + d * (uFar - uNear);
  float heightM = max(0.0, viewDist - uFloorOffset);

  // Ultra-tight dark contact seam strictly under touching toes, sole perimeter & heel; vanishes completely when lifted
  float crease = exp(-heightM * 78.0) * smoothstep(0.026, 0.0, heightM);

  float edge = max(abs(vUv.x - 0.5), abs(vUv.y - 0.5));
  float borderMask = smoothstep(0.495, 0.42, edge);

  gl_FragColor = vec4(crease * borderMask, 0.0, 0.0, 1.0);
}
`;

// Single-channel tight 9-tap separable Gaussian anti-aliasing for the razor-thin sole contact crease
const CONTACT_BLUR_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tMap;
uniform vec2 uDir;
uniform float uRadius;
varying vec2 vUv;

void main() {
  const float w0 = 0.227027;
  const float w1 = 0.1945946;
  const float w2 = 0.1216216;
  const float w3 = 0.054054;
  const float w4 = 0.016216;

  vec2 d = uDir * uRadius;
  float r = texture2D(tMap, vUv).r * w0;
  r += (texture2D(tMap, vUv + d * 1.0).r + texture2D(tMap, vUv - d * 1.0).r) * w1;
  r += (texture2D(tMap, vUv + d * 2.0).r + texture2D(tMap, vUv - d * 2.0).r) * w2;
  r += (texture2D(tMap, vUv + d * 3.0).r + texture2D(tMap, vUv - d * 3.0).r) * w3;
  r += (texture2D(tMap, vUv + d * 4.0).r + texture2D(tMap, vUv - d * 4.0).r) * w4;

  gl_FragColor = vec4(r, 0.0, 0.0, 1.0);
}
`;

// Extract vivid height-attenuated premultiplied reflection from mirrored virtual camera color + depth
const REFLECT_EXTRACT_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform mat4 uInvVirtualViewProj;
uniform float uFadeRate;
uniform float uMaxHeight;
varying vec2 vUv;

void main() {
  float d = texture2D(tDepth, vUv).r;
  vec4 col = texture2D(tColor, vUv);
  if (d >= 0.9998 || col.a <= 0.002) {
    gl_FragColor = vec4(0.0);
    return;
  }

  vec4 clip = vec4(vUv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  vec4 worldH = uInvVirtualViewProj * clip;
  vec3 worldQ = worldH.xyz / max(abs(worldH.w), 1e-5);
  float hQ = max(0.0, worldQ.y);

  // Polished acrylic height attenuation: vivid & crisp at soles/shoes, dissolving gracefully down the legs
  float fade = exp(-hQ * uFadeRate) * smoothstep(uMaxHeight, 0.0, hQ);
  float border = smoothstep(0.0, 0.022, min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y)));
  float w = clamp(col.a * fade * border, 0.0, 1.0);

  vec3 clampedRgb = min(col.rgb, vec3(2.4));
  gl_FragColor = vec4(clampedRgb * w, w);
}
`;

// Coverage-weighted per-pixel reflected height field (R = hNorm * mask, G = mask).
// After separable blur, R / G yields exact smooth height above y=0 for every reflected pixel
// (planted sole vs. lifted foot vs. ankles/shins) with zero silhouette stippling.
const REFLECT_HEIGHT_EXTRACT_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform mat4 uInvVirtualViewProj;
varying vec2 vUv;

void main() {
  float d = texture2D(tDepth, vUv).r;
  vec4 col = texture2D(tColor, vUv);
  if (d >= 0.9998 || col.a <= 0.004) {
    gl_FragColor = vec4(0.0);
    return;
  }
  vec4 clip = vec4(vUv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  vec4 worldH = uInvVirtualViewProj * clip;
  vec3 worldQ = worldH.xyz / max(abs(worldH.w), 1e-5);
  float hNorm = clamp(max(0.0, worldQ.y) / 2.2, 0.0, 1.0);
  gl_FragColor = vec4(hNorm, 1.0, 0.0, 1.0);
}
`;

// Separable 9-tap RGBA Gaussian blur for progressive reflection cascade & smoothed height field
const REFLECT_BLUR_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tMap;
uniform vec2 uDir;
uniform float uRadius;
varying vec2 vUv;

void main() {
  const float w0 = 0.227027;
  const float w1 = 0.1945946;
  const float w2 = 0.1216216;
  const float w3 = 0.054054;
  const float w4 = 0.016216;

  vec2 d = uDir * uRadius;
  vec4 sum = texture2D(tMap, vUv) * w0;
  sum += (texture2D(tMap, vUv + d * 1.0) + texture2D(tMap, vUv - d * 1.0)) * w1;
  sum += (texture2D(tMap, vUv + d * 2.0) + texture2D(tMap, vUv - d * 2.0)) * w2;
  sum += (texture2D(tMap, vUv + d * 3.0) + texture2D(tMap, vUv - d * 3.0)) * w3;
  sum += (texture2D(tMap, vUv + d * 4.0) + texture2D(tMap, vUv - d * 4.0)) * w4;
  gl_FragColor = sum;
}
`;

function createSoftboxDiffuserTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, size, size);
    const grad = ctx.createRadialGradient(
      size * 0.5,
      size * 0.5,
      size * 0.08,
      size * 0.5,
      size * 0.5,
      size * 0.49,
    );
    grad.addColorStop(0.0, 'rgba(255,255,255,1.0)');
    grad.addColorStop(0.55, 'rgba(248,252,255,0.92)');
    grad.addColorStop(0.82, 'rgba(235,244,252,0.42)');
    grad.addColorStop(1.0, 'rgba(220,234,246,0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Neutral high-contrast studio softbox PMREM environment:
 * Diffused overhead softbox canopy + crisp front-right key softbox + clean side reflectors
 * + bright rear rim strip so leather shoes, metallic hardware, eyes & hair sparkle realistically
 * on ANY user-selected studio backdrop color.
 */
export function createGalleryMarbleEnvironmentTexture(
  renderer: THREE.WebGLRenderer,
): THREE.Texture {
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x525d68);

  const disposables: Array<{ dispose: () => void }> = [];
  const diffuserTex = createSoftboxDiffuserTexture();
  disposables.push(diffuserTex);

  const addPanel = (
    w: number,
    h: number,
    pos: [number, number, number],
    lookAt: [number, number, number],
    colorHex: number,
    intensity: number,
  ) => {
    const geo = new THREE.PlaneGeometry(w, h);
    const color = new THREE.Color(colorHex).multiplyScalar(intensity);
    const mat = new THREE.MeshBasicMaterial({
      color,
      map: diffuserTex,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.lookAt(lookAt[0], lookAt[1], lookAt[2]);
    envScene.add(mesh);
    disposables.push(geo, mat);
  };

  // Large diffused overhead studio softbox canopy
  addPanel(8.2, 8.2, [0.3, 5.6, 0.6], [0, 0, 0], 0xffffff, 2.5);
  // Sculpted front-right studio key softbox (gives crisp highlights on shoes & glossy surfaces)
  addPanel(5.8, 4.2, [2.4, 3.0, 4.4], [0, 0.85, 0], 0xfafcff, 2.2);
  // Subtle neutral side fill cards (keep specular contour crisp without flattening contrast)
  addPanel(5.0, 4.0, [-5.5, 2.0, 1.0], [0, 1.0, 0], 0xb8c6d4, 0.92);
  addPanel(5.0, 4.0, [5.5, 2.0, 0.8], [0, 1.0, 0], 0xc4d2df, 0.96);
  // Crisp rear rim strip separating hair, stockings & dark footwear from the backdrop
  addPanel(5.0, 2.0, [-1.2, 3.1, -4.8], [0, 1.05, 0], 0xeef5ff, 1.9);
  // Calm neutral studio floor bounce
  addPanel(11.0, 11.0, [0, -1.6, 0], [0, 1.0, 0], 0x7a8896, 0.85);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envRT = pmrem.fromScene(envScene, 0.04);
  pmrem.dispose();
  for (const item of disposables) item.dispose();
  return envRT.texture;
}

interface StudioStageUniforms {
  uFloorBase: { value: THREE.Color };
  uFloorGlow: { value: THREE.Color };
  uFloorEdge: { value: THREE.Color };
  uBackdropHorizon: { value: THREE.Color };
  uBackdropZenith: { value: THREE.Color };
  uBackdropHalo: { value: THREE.Color };
  uContactTint: { value: THREE.Color };
  uContactCreaseStrength: { value: number };
  uReflectBaseStrength: { value: number };
  uReflectGrazingStrength: { value: number };
  uReflectSharpEndM: { value: number };
  uReflectMidEndM: { value: number };
  uReflectFarEndM: { value: number };
  uSoftboxSpecPower: { value: number };
  uSoftboxSpecGain: { value: number };
  uHorizonContrast: { value: number };
  uContactMap: { value: THREE.Texture };
  uHasContact: { value: number };
  uContactBounds: { value: THREE.Vector4 };
  uReflectSharp: { value: THREE.Texture };
  uReflectMid: { value: THREE.Texture };
  uReflectFar: { value: THREE.Texture };
  uReflectHeight: { value: THREE.Texture };
  uHasReflect: { value: number };
  uReflectViewProj: { value: THREE.Matrix4 };
  uSubjectCenter: { value: THREE.Vector3 };
  uKeyLightDir: { value: THREE.Vector3 };
  uIsOrtho: { value: number };
  uCameraForward: { value: THREE.Vector3 };
}

export class StudioRoom {
  public readonly group = new THREE.Group();
  public readonly envTexture: THREE.Texture;

  private palette: StudioPalette = STUDIO_MARBLE_CONFIG;

  private readonly floorMesh: THREE.Mesh;
  private readonly floorGeo: THREE.BufferGeometry;
  private readonly floorMat: THREE.MeshStandardMaterial;
  private readonly backdropMesh: THREE.Mesh;
  private readonly backdropGeo: THREE.BufferGeometry;
  private readonly backdropMat: THREE.MeshBasicMaterial;
  private readonly uniforms: StudioStageUniforms;

  private readonly quadScene = new THREE.Scene();
  private readonly quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quadGeo = new THREE.PlaneGeometry(2, 2);
  private readonly quadMesh: THREE.Mesh;

  // Razor-tight orthographic sole contact occlusion (zero outward shadow blob — 1 fast blur pass!)
  private readonly contactCam = new THREE.OrthographicCamera(-1.0, 1.0, 1.0, -1.0, 0.0, 1.5);
  private readonly contactDepthMat = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    side: THREE.DoubleSide,
  });
  private readonly contactDepthRT: THREE.WebGLRenderTarget;
  private readonly contactExtractRT: THREE.WebGLRenderTarget;
  private readonly contactBlurTempRT: THREE.WebGLRenderTarget;
  private readonly contactFinalRT: THREE.WebGLRenderTarget;
  private readonly contactExtractMat: THREE.ShaderMaterial;
  private readonly contactBlurMat: THREE.ShaderMaterial;
  private readonly contactSize: number;

  // High-gloss 3-tier contact-hardening planar reflection + per-pixel smoothed height field
  private readonly reflectPerspCam = new THREE.PerspectiveCamera();
  private readonly reflectOrthoCam = new THREE.OrthographicCamera();
  private readonly reflectRawRT: THREE.WebGLRenderTarget;
  private readonly reflectSharpRT: THREE.WebGLRenderTarget;
  private readonly reflectSharpTempRT: THREE.WebGLRenderTarget;
  private readonly reflectMidRT: THREE.WebGLRenderTarget;
  private readonly reflectMidTempRT: THREE.WebGLRenderTarget;
  private readonly reflectFarRT: THREE.WebGLRenderTarget;
  private readonly reflectFarTempRT: THREE.WebGLRenderTarget;
  private readonly reflectHeightRT: THREE.WebGLRenderTarget;
  private readonly reflectHeightTempRT: THREE.WebGLRenderTarget;
  private readonly reflectExtractMat: THREE.ShaderMaterial;
  private readonly reflectHeightExtractMat: THREE.ShaderMaterial;
  private readonly reflectBlurMat: THREE.ShaderMaterial;
  private readonly reflectSharpSize: number;
  private readonly reflectMidSize: number;
  private readonly reflectFarSize: number;
  private readonly reflectHeightSize: number;

  constructor(
    renderer: THREE.WebGLRenderer,
    isSoftwareGl: boolean,
    isCoarsePointer: boolean,
    _onTexturesReady?: () => void,
  ) {
    this.group.name = 'GlossyStudioStage';

    this.envTexture = createGalleryMarbleEnvironmentTexture(renderer);

    const gl = renderer.getContext();
    const supportsHalfFloatRT =
      renderer.capabilities.isWebGL2 &&
      Boolean(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
    const rtType = supportsHalfFloatRT ? THREE.HalfFloatType : THREE.UnsignedByteType;

    // Consistent crisp quality across phones, older laptops, and desktop GPUs
    this.contactSize = isCoarsePointer ? 384 : 512;
    this.reflectSharpSize = isSoftwareGl ? 640 : isCoarsePointer ? 768 : 1024;
    this.reflectMidSize = isSoftwareGl ? 256 : isCoarsePointer ? 256 : 384;
    this.reflectFarSize = isSoftwareGl ? 128 : isCoarsePointer ? 128 : 192;
    this.reflectHeightSize = isSoftwareGl ? 160 : isCoarsePointer ? 160 : 256;

    this.contactDepthRT = new THREE.WebGLRenderTarget(this.contactSize, this.contactSize, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: true,
      stencilBuffer: false,
      type: THREE.UnsignedByteType,
    });
    const contactColorOpts: THREE.RenderTargetOptions = {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
      type: rtType,
    };
    this.contactExtractRT = new THREE.WebGLRenderTarget(this.contactSize, this.contactSize, contactColorOpts);
    this.contactBlurTempRT = new THREE.WebGLRenderTarget(this.contactSize, this.contactSize, contactColorOpts);
    this.contactFinalRT = new THREE.WebGLRenderTarget(this.contactSize, this.contactSize, contactColorOpts);

    const reflectDepthTexture = new THREE.DepthTexture(this.reflectSharpSize, this.reflectSharpSize);
    reflectDepthTexture.format = THREE.DepthFormat;
    reflectDepthTexture.type = THREE.UnsignedIntType;
    reflectDepthTexture.minFilter = THREE.NearestFilter;
    reflectDepthTexture.magFilter = THREE.NearestFilter;

    this.reflectRawRT = new THREE.WebGLRenderTarget(this.reflectSharpSize, this.reflectSharpSize, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
      depthTexture: reflectDepthTexture,
      type: rtType,
    });
    const reflectColorOpts: THREE.RenderTargetOptions = {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
      type: rtType,
    };
    this.reflectSharpRT = new THREE.WebGLRenderTarget(
      this.reflectSharpSize,
      this.reflectSharpSize,
      reflectColorOpts,
    );
    this.reflectSharpTempRT = new THREE.WebGLRenderTarget(
      this.reflectSharpSize,
      this.reflectSharpSize,
      reflectColorOpts,
    );
    this.reflectMidRT = new THREE.WebGLRenderTarget(
      this.reflectMidSize,
      this.reflectMidSize,
      reflectColorOpts,
    );
    this.reflectMidTempRT = new THREE.WebGLRenderTarget(
      this.reflectMidSize,
      this.reflectMidSize,
      reflectColorOpts,
    );
    this.reflectFarRT = new THREE.WebGLRenderTarget(
      this.reflectFarSize,
      this.reflectFarSize,
      reflectColorOpts,
    );
    this.reflectFarTempRT = new THREE.WebGLRenderTarget(
      this.reflectFarSize,
      this.reflectFarSize,
      reflectColorOpts,
    );
    this.reflectHeightRT = new THREE.WebGLRenderTarget(
      this.reflectHeightSize,
      this.reflectHeightSize,
      reflectColorOpts,
    );
    this.reflectHeightTempRT = new THREE.WebGLRenderTarget(
      this.reflectHeightSize,
      this.reflectHeightSize,
      reflectColorOpts,
    );

    this.contactExtractMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: CONTACT_EXTRACT_FRAG,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tDepth: { value: this.contactDepthRT.texture },
        uNear: { value: 0.0 },
        uFar: { value: 1.5 },
        uFloorOffset: { value: 0.025 },
      },
    });
    this.contactBlurMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: CONTACT_BLUR_FRAG,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tMap: { value: null },
        uDir: { value: new THREE.Vector2(1 / this.contactSize, 0) },
        uRadius: { value: 0.42 },
      },
    });
    this.reflectExtractMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: REFLECT_EXTRACT_FRAG,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tColor: { value: this.reflectRawRT.texture },
        tDepth: { value: reflectDepthTexture },
        uInvVirtualViewProj: { value: new THREE.Matrix4() },
        uFadeRate: { value: this.palette.reflectFadeRate },
        uMaxHeight: { value: this.palette.reflectMaxHeightM },
      },
    });
    this.reflectHeightExtractMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: REFLECT_HEIGHT_EXTRACT_FRAG,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tColor: { value: this.reflectRawRT.texture },
        tDepth: { value: reflectDepthTexture },
        uInvVirtualViewProj: { value: new THREE.Matrix4() },
      },
    });
    this.reflectBlurMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: REFLECT_BLUR_FRAG,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tMap: { value: null },
        uDir: { value: new THREE.Vector2(1 / this.reflectMidSize, 0) },
        uRadius: { value: 2.0 },
      },
    });

    this.quadMesh = new THREE.Mesh(this.quadGeo, this.contactExtractMat);
    this.quadMesh.frustumCulled = false;
    this.quadScene.add(this.quadMesh);

    // Up = +Z so looking +Y maps right = +X and up = +Z (exact 1:1 world XZ UV mapping)
    this.contactCam.up.set(0, 0, 1);

    const p = this.palette;
    this.uniforms = {
      uFloorBase: { value: new THREE.Color(p.floorBase) },
      uFloorGlow: { value: new THREE.Color(p.floorGlow) },
      uFloorEdge: { value: new THREE.Color(p.floorEdge) },
      uBackdropHorizon: { value: new THREE.Color(p.backdropHorizon) },
      uBackdropZenith: { value: new THREE.Color(p.backdropZenith) },
      uBackdropHalo: { value: new THREE.Color(p.backdropHalo) },
      uContactTint: { value: new THREE.Color(p.contactTint) },
      uContactCreaseStrength: { value: p.contactCreaseStrength },
      uReflectBaseStrength: { value: p.reflectBaseStrength },
      uReflectGrazingStrength: { value: p.reflectGrazingStrength },
      uReflectSharpEndM: { value: p.reflectSharpEndM },
      uReflectMidEndM: { value: p.reflectMidEndM },
      uReflectFarEndM: { value: p.reflectFarEndM },
      uSoftboxSpecPower: { value: p.softboxSpecPower },
      uSoftboxSpecGain: { value: p.softboxSpecGain },
      uHorizonContrast: { value: p.horizonContrast },
      uContactMap: { value: this.contactFinalRT.texture },
      uHasContact: { value: 0 },
      uContactBounds: { value: new THREE.Vector4(0, 0, 1 / 2.0, 1 / 2.0) },
      uReflectSharp: { value: this.reflectSharpRT.texture },
      uReflectMid: { value: this.reflectMidRT.texture },
      uReflectFar: { value: this.reflectFarRT.texture },
      uReflectHeight: { value: this.reflectHeightRT.texture },
      uHasReflect: { value: 0 },
      uReflectViewProj: { value: new THREE.Matrix4() },
      uSubjectCenter: { value: new THREE.Vector3(0, 0, 0) },
      uKeyLightDir: { value: new THREE.Vector3(0.28, 0.72, 0.63).normalize() },
      uIsOrtho: { value: 0 },
      uCameraForward: { value: new THREE.Vector3(0, 0, -1) },
    };

    // Seamless surrounding studio backdrop dome (camera-centered r=48 inside camera.far=80;
    // MeshBasicMaterial + onBeforeCompile guarantees bit-identical tone-mapping/colorspace/dithering with floor!)
    this.backdropGeo = new THREE.SphereGeometry(48, 48, 32);
    this.backdropMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: true,
      dithering: true,
      fog: false,
      toneMapped: true,
    });
    this.backdropMat.customProgramCacheKey = () => 'vrm-glossy-studio-backdrop-v4';
    this.backdropMat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms);

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          varying vec3 vBackdropDir;
          varying vec4 vBackdropClip;
          `,
        )
        .replace(
          '#include <project_vertex>',
          /* glsl */ `
          vec3 domeWorldPos = transformed + cameraPosition;
          vec4 mvPosition = viewMatrix * vec4(domeWorldPos, 1.0);
          vBackdropDir = normalize(transformed);
          vBackdropClip = projectionMatrix * mvPosition;
          gl_Position = vBackdropClip;
          `,
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          uniform vec3 uBackdropHorizon;
          uniform vec3 uBackdropZenith;
          uniform vec3 uBackdropHalo;
          uniform vec3 uKeyLightDir;
          uniform float uIsOrtho;
          uniform vec3 uCameraForward;
          varying vec3 vBackdropDir;
          varying vec4 vBackdropClip;
          ${STUDIO_BACKDROP_GLSL}
          `,
        )
        .replace(
          '#include <opaque_fragment>',
          /* glsl */ `
          {
            vec3 backdropRay = uIsOrtho > 0.5
              ? evalOrthoBackdropRay(uCameraForward, vBackdropClip)
              : vBackdropDir;
            vec3 col = evalStudioBackdrop(
              backdropRay,
              uKeyLightDir,
              uBackdropHorizon,
              uBackdropZenith,
              uBackdropHalo
            );
            col *= evalStudioVignette(vBackdropClip);
            outgoingLight = col;
          }
          #include <opaque_fragment>
          `,
        );
    };
    this.backdropMesh = new THREE.Mesh(this.backdropGeo, this.backdropMat);
    this.backdropMesh.name = 'GlossyStudioBackdrop';
    this.backdropMesh.frustumCulled = false;
    this.backdropMesh.renderOrder = -2;
    this.group.add(this.backdropMesh);

    // Smooth untextured polished-acrylic studio floor with soft-focus DOF horizon depth
    this.floorGeo = new THREE.CircleGeometry(46, 96);
    this.floorGeo.rotateX(-Math.PI / 2);
    this.floorMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.1,
      metalness: 0.0,
      dithering: true,
      fog: false,
    });
    this.floorMat.customProgramCacheKey = () => 'vrm-glossy-studio-floor-v4';
    this.floorMat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms);

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          varying vec3 vStageWorldPos;
          varying vec4 vStageClipPos;
          `,
        )
        .replace(
          '#include <worldpos_vertex>',
          /* glsl */ `
          #include <worldpos_vertex>
          vec4 stageWp = modelMatrix * vec4(transformed, 1.0);
          vStageWorldPos = stageWp.xyz;
          vStageClipPos = projectionMatrix * viewMatrix * stageWp;
          `,
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          uniform vec3 uFloorBase;
          uniform vec3 uFloorGlow;
          uniform vec3 uFloorEdge;
          uniform vec3 uBackdropHorizon;
          uniform vec3 uBackdropZenith;
          uniform vec3 uBackdropHalo;
          uniform vec3 uContactTint;
          uniform float uContactCreaseStrength;
          uniform float uReflectBaseStrength;
          uniform float uReflectGrazingStrength;
          uniform float uReflectSharpEndM;
          uniform float uReflectMidEndM;
          uniform float uReflectFarEndM;
          uniform float uSoftboxSpecPower;
          uniform float uSoftboxSpecGain;
          uniform float uHorizonContrast;
          uniform sampler2D uContactMap;
          uniform float uHasContact;
          uniform vec4 uContactBounds;
          uniform sampler2D uReflectSharp;
          uniform sampler2D uReflectMid;
          uniform sampler2D uReflectFar;
          uniform sampler2D uReflectHeight;
          uniform float uHasReflect;
          uniform mat4 uReflectViewProj;
          uniform vec3 uSubjectCenter;
          uniform vec3 uKeyLightDir;
          uniform float uIsOrtho;
          uniform vec3 uCameraForward;
          varying vec3 vStageWorldPos;
          varying vec4 vStageClipPos;
          ${STUDIO_BACKDROP_GLSL}
          `,
        )
        .replace(
          '#include <opaque_fragment>',
          /* glsl */ `
          {
            vec3 wp = vStageWorldPos;
            vec3 wn = vec3(0.0, 1.0, 0.0);
            vec3 viewDirW = uIsOrtho > 0.5
              ? normalize(-uCameraForward)
              : normalize(cameraPosition - wp);
            float NdotV = saturate(viewDirW.y);
            float radFromSubject = length(wp.xz - uSubjectCenter.xz);

            // ------------------------------------------------------------------
            // 1. POLISHED ACRYLIC STUDIO FLOOR + SCULPTED SOFTBOX HIGHLIGHT
            //    Focused luminous softbox pool rolling off into rich deep edges
            // ------------------------------------------------------------------
            vec3 reflDir = reflect(-viewDirW, wn);

            // Primary overhead-front studio softbox reflected across the glossy plane
            vec3 keySoftboxDir = normalize(vec3(uKeyLightDir.x * 0.28, 0.86, uKeyLightDir.z * 0.34));
            float keySoftbox = pow(saturate(dot(reflDir, keySoftboxDir)), uSoftboxSpecPower);

            // Secondary broad grazing studio light band (silky sheen across close-up floor shots)
            vec3 lowSoftboxDir = normalize(vec3(0.24, 0.34, 0.91));
            float grazingSoftbox = pow(saturate(dot(reflDir, lowSoftboxDir)), 2.8) * (1.0 - NdotV * 0.42);

            // Focused luminous studio pool beneath & around the feet falling into calm deeper edges
            float focusPool = exp(-(radFromSubject * radFromSubject) / 3.8);
            float midPool = exp(-(radFromSubject * radFromSubject) / 18.0);

            vec3 floorCol = mix(uFloorEdge, uFloorBase, clamp(midPool * 0.86 + 0.14, 0.0, 1.0));
            float glowMix = clamp(
              (focusPool * 0.52 + keySoftbox * 0.48 + grazingSoftbox * 0.24) * uSoftboxSpecGain,
              0.0,
              0.92
            );
            floorCol = mix(floorCol, uFloorGlow, glowMix);

            // Dielectric Fresnel grazing sheen on the glossy plane
            float fresnel = 0.04 + 0.96 * pow(1.0 - NdotV, 3.4);
            vec3 backdropRay = uIsOrtho > 0.5
              ? evalOrthoBackdropRay(uCameraForward, vStageClipPos)
              : -viewDirW;
            vec3 backdropCol = evalStudioBackdrop(
              backdropRay,
              uKeyLightDir,
              uBackdropHorizon,
              uBackdropZenith,
              uBackdropHalo
            );
            floorCol = mix(floorCol, mix(uFloorBase, uFloorGlow, 0.45), fresnel * 0.22 * uHorizonContrast);

            // Subtle shallow-DOF soft-focus studio horizon:
            // Keeps the flat glossy plane clearly readable then defocuses smoothly into the studio wall
            float distFade = smoothstep(5.4, 11.8, radFromSubject);
            float dofHorizon = smoothstep(0.030, 0.003, NdotV);
            // In Orthographic projection, fade near eye-level cleanly without a hard horizontal shelf cutoff
            float orthoLevelFade = uIsOrtho > 0.5 ? smoothstep(0.06, 0.008, NdotV) : 0.0;
            float horizonBlend = clamp(max(max(distFade, dofHorizon), orthoLevelFade), 0.0, 1.0);
            floorCol = mix(floorCol, backdropCol, horizonBlend);

            // ------------------------------------------------------------------
            // 2. RAZOR-TIGHT SOLE CONTACT CREASE ONLY (ZERO MUDDY OUTER SHADOW BLOB!)
            // ------------------------------------------------------------------
            float floorActive = 1.0 - horizonBlend;
            float contactCrease = 0.0;
            if (uHasContact > 0.5 && floorActive > 0.01) {
              vec2 cUv = vec2(
                (wp.x - uContactBounds.x) * uContactBounds.z + 0.5,
                (wp.z - uContactBounds.y) * uContactBounds.w + 0.5
              );
              if (cUv.x > 0.002 && cUv.x < 0.998 && cUv.y > 0.002 && cUv.y < 0.998) {
                float cs = texture2D(uContactMap, cUv).r;
                contactCrease = smoothstep(0.04, 0.62, cs) * floorActive;
              }
            }

            vec3 litSurface = mix(
              floorCol,
              floorCol * uContactTint,
              clamp(contactCrease * uContactCreaseStrength, 0.0, 0.92)
            );

            // ------------------------------------------------------------------
            // 3. CRISP HIGH-GLOSS -> PROGRESSIVE SATIN PLANAR REFLECTION
            //    True per-pixel height blur: razor-sharp on soles & footwear,
            //    unmistakable air gap on lifted feet, silky dissolve up the legs
            // ------------------------------------------------------------------
            if (uHasReflect > 0.5 && floorActive > 0.005) {
              vec4 refClip = uReflectViewProj * vec4(wp, 1.0);
              if (refClip.w > 0.0001) {
                vec2 refUv = (refClip.xy / refClip.w) * 0.5 + 0.5;
                if (refUv.x > 0.003 && refUv.x < 0.997 && refUv.y > 0.003 && refUv.y < 0.997) {
                  // Coverage-weighted smoothed height above y=0 (zero silhouette stippling, exact per-foot height)
                  vec2 hm = texture2D(uReflectHeight, refUv).rg;
                  float trueH = (hm.g > 0.002) ? (hm.r / hm.g) * 2.2 : 0.45;

                  vec4 rSharp = texture2D(uReflectSharp, refUv);
                  vec4 rMid = texture2D(uReflectMid, refUv);
                  vec4 rFar = texture2D(uReflectFar, refUv);

                  // Optical gloss blur cone driven by Floor Gloss slider + exact per-pixel height
                  float toMid = smoothstep(uReflectSharpEndM, uReflectMidEndM, trueH);
                  float toFar = smoothstep(uReflectMidEndM, uReflectFarEndM, trueH);
                  vec4 rBlended = mix(mix(rSharp, rMid, toMid), rFar, toFar);

                  float radialFade = 1.0 - smoothstep(3.2, 6.4, radFromSubject);
                  float refFresnel = mix(
                    uReflectBaseStrength,
                    uReflectGrazingStrength,
                    pow(1.0 - NdotV, 2.3)
                  );
                  // Protect strictly the razor-thin 1-2mm sole touch crease while keeping reflection pure up to shoe edges
                  float soleGuard = 1.0 - clamp(contactCrease * 0.90, 0.0, 0.92);
                  float refGain = min(
                    refFresnel * floorActive * radialFade * soleGuard,
                    0.92
                  );
                  float blendW = clamp(rBlended.a * refGain, 0.0, 0.92);

                  // Preserve full vivid chroma & bright footwear/skin highlights inside the glossy surface
                  litSurface = litSurface * (1.0 - blendW) + rBlended.rgb * refGain;
                }
              }
            }

            // Identical gentle outer-frame vignette shared with backdrop dome
            litSurface *= evalStudioVignette(vStageClipPos);

            outgoingLight = litSurface;
          }
          #include <opaque_fragment>
          `,
        );
    };

    this.floorMesh = new THREE.Mesh(this.floorGeo, this.floorMat);
    this.floorMesh.name = 'GlossyStudioFloor';
    this.floorMesh.receiveShadow = false;
    this.floorMesh.castShadow = false;
    this.floorMesh.frustumCulled = false;
    this.floorMesh.position.y = -0.0006;
    this.group.add(this.floorMesh);

    this.group.visible = false;
  }

  public setVisible(visible: boolean): void {
    this.group.visible = visible;
  }

  public setKeyLightDirection(keyLightPos: THREE.Vector3): void {
    this.uniforms.uKeyLightDir.value.copy(keyLightPos).normalize();
  }

  /**
   * Instantly apply a new harmonic StudioPalette (zero shader recompile, zero GPU hitch on mobile/laptop).
   */
  public applyPalette(palette: StudioPalette): void {
    this.palette = palette;
    this.uniforms.uFloorBase.value.setHex(palette.floorBase);
    this.uniforms.uFloorGlow.value.setHex(palette.floorGlow);
    this.uniforms.uFloorEdge.value.setHex(palette.floorEdge);
    this.uniforms.uBackdropHorizon.value.setHex(palette.backdropHorizon);
    this.uniforms.uBackdropZenith.value.setHex(palette.backdropZenith);
    this.uniforms.uBackdropHalo.value.setHex(palette.backdropHalo);
    this.uniforms.uContactTint.value.setHex(palette.contactTint);
    this.uniforms.uContactCreaseStrength.value = palette.contactCreaseStrength;
    this.uniforms.uReflectBaseStrength.value = palette.reflectBaseStrength;
    this.uniforms.uReflectGrazingStrength.value = palette.reflectGrazingStrength;
    this.uniforms.uReflectSharpEndM.value = palette.reflectSharpEndM;
    this.uniforms.uReflectMidEndM.value = palette.reflectMidEndM;
    this.uniforms.uReflectFarEndM.value = palette.reflectFarEndM;
    this.uniforms.uSoftboxSpecPower.value = palette.softboxSpecPower;
    this.uniforms.uSoftboxSpecGain.value = palette.softboxSpecGain;
    this.uniforms.uHorizonContrast.value = palette.horizonContrast;
    this.reflectExtractMat.uniforms['uFadeRate'].value = palette.reflectFadeRate;
    this.reflectExtractMat.uniforms['uMaxHeight'].value = palette.reflectMaxHeightM;
  }

  public updateBeforeRender(params: {
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
    avatarRoot: THREE.Object3D;
    hasAvatar: boolean;
    footAnchorXZ?: { x: number; z: number; span: number } | null;
    keyLightPos: THREE.Vector3;
    hideObjects: THREE.Object3D[];
  }): void {
    if (!this.group.visible) return;
    const { renderer, scene, camera, avatarRoot, hasAvatar, footAnchorXZ, keyLightPos, hideObjects } = params;

    this.uniforms.uKeyLightDir.value.copy(keyLightPos).normalize();

    camera.updateMatrixWorld(true);
    camera.matrixWorld.extractBasis(_camRight, _camUp, _camBack);
    _camPos.setFromMatrixPosition(camera.matrixWorld);
    _camForward.copy(_camBack).negate().normalize();
    const isOrtho = camera instanceof THREE.OrthographicCamera;
    this.uniforms.uIsOrtho.value = isOrtho ? 1 : 0;
    this.uniforms.uCameraForward.value.copy(_camForward);

    if (!hasAvatar) {
      this.uniforms.uHasContact.value = 0;
      this.uniforms.uHasReflect.value = 0;
      this.uniforms.uSubjectCenter.value.set(0, 0, 0);
      return;
    }

    avatarRoot.updateMatrixWorld(true);
    const scaleFactor = Math.max(0.5, Math.min(3.0, avatarRoot.scale.y));
    const cx = footAnchorXZ ? footAnchorXZ.x : avatarRoot.position.x;
    const cz = footAnchorXZ ? footAnchorXZ.z : avatarRoot.position.z;
    // Tight orthographic footprint centered directly on the feet (~3mm resolution per toe)
    const halfSpan = footAnchorXZ
      ? Math.max(0.82 * scaleFactor, Math.min(1.65 * scaleFactor, footAnchorXZ.span * 0.62 + 0.56 * scaleFactor))
      : 1.05 * scaleFactor;
    this.uniforms.uSubjectCenter.value.set(cx, 0, cz);

    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    const prevShadowAuto = renderer.shadowMap.autoUpdate;
    const prevBg = scene.background;
    const prevFog = scene.fog;
    const prevOverride = scene.overrideMaterial;
    const prevClipping = renderer.clippingPlanes;
    renderer.getClearColor(_prevClearColor);
    const prevClearAlpha = renderer.getClearAlpha();

    const prevStudioVis = this.group.visible;
    const prevHideStates = hideObjects.map((o) => o.visible);

    try {
      this.group.visible = false;
      for (let i = 0; i < hideObjects.length; i++) {
        hideObjects[i].visible = false;
      }

      renderer.autoClear = true;
      renderer.shadowMap.autoUpdate = false;
      scene.background = null;
      scene.fog = null;

      // ------------------------------------------------------------------
      // PASS 1: Ultra-Tight Sole Contact Crease (1 fast separable pass, zero muddy halo)
      // ------------------------------------------------------------------
      this.contactCam.left = -halfSpan;
      this.contactCam.right = halfSpan;
      this.contactCam.top = halfSpan;
      this.contactCam.bottom = -halfSpan;
      this.contactCam.near = 0.0;
      this.contactCam.far = 1.5;
      this.contactCam.position.set(cx, -0.025, cz);
      this.contactCam.lookAt(cx, 1.0, cz);
      this.contactCam.updateProjectionMatrix();
      this.contactCam.updateMatrixWorld(true);

      this.uniforms.uContactBounds.value.set(cx, cz, 1 / (halfSpan * 2), 1 / (halfSpan * 2));

      scene.overrideMaterial = this.contactDepthMat;
      renderer.setClearColor(0xffffff, 1);
      renderer.setRenderTarget(this.contactDepthRT);
      renderer.clear();
      renderer.render(scene, this.contactCam);
      scene.overrideMaterial = null;

      this.quadMesh.material = this.contactExtractMat;
      renderer.setRenderTarget(this.contactExtractRT);
      renderer.clear();
      renderer.render(this.quadScene, this.quadCamera);

      const invContact = 1 / this.contactSize;
      const scaleTexel = this.contactSize / 256;

      this.quadMesh.material = this.contactBlurMat;
      this.contactBlurMat.uniforms['uRadius'].value = 0.42 * scaleTexel;

      this.contactBlurMat.uniforms['tMap'].value = this.contactExtractRT.texture;
      this.contactBlurMat.uniforms['uDir'].value.set(invContact, 0);
      renderer.setRenderTarget(this.contactBlurTempRT);
      renderer.render(this.quadScene, this.quadCamera);

      this.contactBlurMat.uniforms['tMap'].value = this.contactBlurTempRT.texture;
      this.contactBlurMat.uniforms['uDir'].value.set(0, invContact);
      renderer.setRenderTarget(this.contactFinalRT);
      renderer.render(this.quadScene, this.quadCamera);

      this.uniforms.uHasContact.value = 1;

      // ------------------------------------------------------------------
      // PASS 2: High-Gloss Contact-Hardening Planar Reflection (skipped automatically when Gloss = 0)
      // ------------------------------------------------------------------
      const validOrthoTilt = !isOrtho || _camForward.y < -0.008;
      if (_camPos.y > 0.015 && validOrthoTilt && this.palette.gloss > 0.005) {
        // Right-handed mirrored virtual camera across y = 0 (det = +1, zero winding/culling issues)
        _rPos.set(_camPos.x, -_camPos.y, _camPos.z);
        _rForward.set(_camForward.x, -_camForward.y, _camForward.z).normalize();
        _rRight.set(_camRight.x, -_camRight.y, _camRight.z).normalize();
        _rUp.crossVectors(_rRight, _rForward).normalize();
        _rRight.crossVectors(_rForward, _rUp).normalize();
        _rBack.copy(_rForward).negate();

        let virtualCam: THREE.PerspectiveCamera | THREE.OrthographicCamera;
        if (camera instanceof THREE.PerspectiveCamera) {
          this.reflectPerspCam.fov = camera.fov;
          this.reflectPerspCam.aspect = camera.aspect;
          this.reflectPerspCam.near = camera.near;
          this.reflectPerspCam.far = camera.far;
          this.reflectPerspCam.zoom = camera.zoom;
          if (camera.view && camera.view.enabled) {
            this.reflectPerspCam.setViewOffset(
              camera.view.fullWidth,
              camera.view.fullHeight,
              camera.view.offsetX,
              camera.view.offsetY,
              camera.view.width,
              camera.view.height,
            );
          } else {
            this.reflectPerspCam.clearViewOffset();
          }
          this.reflectPerspCam.updateProjectionMatrix();
          virtualCam = this.reflectPerspCam;
        } else {
          this.reflectOrthoCam.left = camera.left;
          this.reflectOrthoCam.right = camera.right;
          this.reflectOrthoCam.top = camera.top;
          this.reflectOrthoCam.bottom = camera.bottom;
          this.reflectOrthoCam.near = camera.near;
          this.reflectOrthoCam.far = camera.far;
          this.reflectOrthoCam.zoom = camera.zoom;
          if (camera.view && camera.view.enabled) {
            this.reflectOrthoCam.setViewOffset(
              camera.view.fullWidth,
              camera.view.fullHeight,
              camera.view.offsetX,
              camera.view.offsetY,
              camera.view.width,
              camera.view.height,
            );
          } else {
            this.reflectOrthoCam.clearViewOffset();
          }
          this.reflectOrthoCam.updateProjectionMatrix();
          virtualCam = this.reflectOrthoCam;
        }

        virtualCam.matrixAutoUpdate = false;
        virtualCam.matrixWorld.makeBasis(_rRight, _rUp, _rBack);
        virtualCam.matrixWorld.setPosition(_rPos);
        virtualCam.matrixWorldInverse.copy(virtualCam.matrixWorld).invert();

        _virtualViewProj.multiplyMatrices(virtualCam.projectionMatrix, virtualCam.matrixWorldInverse);
        _invViewProj.copy(_virtualViewProj).invert();
        this.uniforms.uReflectViewProj.value.copy(_virtualViewProj);
        this.reflectExtractMat.uniforms['uInvVirtualViewProj'].value.copy(_invViewProj);
        this.reflectHeightExtractMat.uniforms['uInvVirtualViewProj'].value.copy(_invViewProj);

        renderer.clippingPlanes = [_floorClipPlane];
        renderer.setClearColor(0x000000, 0);
        renderer.setRenderTarget(this.reflectRawRT);
        renderer.clear();
        renderer.render(scene, virtualCam);
        renderer.clippingPlanes = prevClipping;

        // Per-pixel smoothed height field (exact height above y=0 for planted vs. lifted feet)
        this.quadMesh.material = this.reflectHeightExtractMat;
        renderer.setRenderTarget(this.reflectHeightRT);
        renderer.clear();
        renderer.render(this.quadScene, this.quadCamera);

        const invHeight = 1 / this.reflectHeightSize;
        this.quadMesh.material = this.reflectBlurMat;
        this.reflectBlurMat.uniforms['uRadius'].value = 2.2;
        this.reflectBlurMat.uniforms['tMap'].value = this.reflectHeightRT.texture;
        this.reflectBlurMat.uniforms['uDir'].value.set(invHeight, 0);
        renderer.setRenderTarget(this.reflectHeightTempRT);
        renderer.render(this.quadScene, this.quadCamera);

        this.reflectBlurMat.uniforms['tMap'].value = this.reflectHeightTempRT.texture;
        this.reflectBlurMat.uniforms['uDir'].value.set(0, invHeight);
        renderer.setRenderTarget(this.reflectHeightRT);
        renderer.render(this.quadScene, this.quadCamera);

        // Tier 0 (Sharp): Crisp optical acrylic reflection with delicate 0.38-texel micro-AA
        this.quadMesh.material = this.reflectExtractMat;
        renderer.setRenderTarget(this.reflectSharpRT);
        renderer.clear();
        renderer.render(this.quadScene, this.quadCamera);

        const invSharp = 1 / this.reflectSharpSize;
        this.quadMesh.material = this.reflectBlurMat;
        this.reflectBlurMat.uniforms['uRadius'].value = 0.38;
        this.reflectBlurMat.uniforms['tMap'].value = this.reflectSharpRT.texture;
        this.reflectBlurMat.uniforms['uDir'].value.set(invSharp, 0);
        renderer.setRenderTarget(this.reflectSharpTempRT);
        renderer.render(this.quadScene, this.quadCamera);

        this.reflectBlurMat.uniforms['tMap'].value = this.reflectSharpTempRT.texture;
        this.reflectBlurMat.uniforms['uDir'].value.set(0, invSharp);
        renderer.setRenderTarget(this.reflectSharpRT);
        renderer.render(this.quadScene, this.quadCamera);

        // Tier 1 (Mid): Silky optical gloss softening for ankles & lower shins
        const invMid = 1 / this.reflectMidSize;
        this.reflectBlurMat.uniforms['uRadius'].value = 1.9;
        this.reflectBlurMat.uniforms['tMap'].value = this.reflectSharpRT.texture;
        this.reflectBlurMat.uniforms['uDir'].value.set(invMid, 0);
        renderer.setRenderTarget(this.reflectMidTempRT);
        renderer.render(this.quadScene, this.quadCamera);

        this.reflectBlurMat.uniforms['tMap'].value = this.reflectMidTempRT.texture;
        this.reflectBlurMat.uniforms['uDir'].value.set(0, invMid);
        renderer.setRenderTarget(this.reflectMidRT);
        renderer.render(this.quadScene, this.quadCamera);

        // Tier 2 (Far): Dreamy atmospheric gloss dissolve for upper shins & knees
        const invFar = 1 / this.reflectFarSize;
        this.reflectBlurMat.uniforms['uRadius'].value = 2.9;
        this.reflectBlurMat.uniforms['tMap'].value = this.reflectMidRT.texture;
        this.reflectBlurMat.uniforms['uDir'].value.set(invFar, 0);
        renderer.setRenderTarget(this.reflectFarTempRT);
        renderer.render(this.quadScene, this.quadCamera);

        this.reflectBlurMat.uniforms['tMap'].value = this.reflectFarTempRT.texture;
        this.reflectBlurMat.uniforms['uDir'].value.set(0, invFar);
        renderer.setRenderTarget(this.reflectFarRT);
        renderer.render(this.quadScene, this.quadCamera);

        this.uniforms.uHasReflect.value = 1;
      } else {
        this.uniforms.uHasReflect.value = 0;
      }
    } finally {
      scene.overrideMaterial = prevOverride;
      scene.background = prevBg;
      scene.fog = prevFog;
      renderer.clippingPlanes = prevClipping;
      renderer.setClearColor(_prevClearColor, prevClearAlpha);
      renderer.autoClear = prevAutoClear;
      renderer.shadowMap.autoUpdate = prevShadowAuto;
      renderer.setRenderTarget(prevTarget);
      this.group.visible = prevStudioVis;
      for (let i = 0; i < hideObjects.length; i++) {
        hideObjects[i].visible = prevHideStates[i];
      }
    }
  }

  public dispose(): void {
    this.envTexture.dispose();
    this.backdropGeo.dispose();
    this.backdropMat.dispose();
    this.floorGeo.dispose();
    this.floorMat.dispose();
    this.quadGeo.dispose();
    this.contactDepthMat.dispose();
    this.contactExtractMat.dispose();
    this.contactBlurMat.dispose();
    this.reflectExtractMat.dispose();
    this.reflectHeightExtractMat.dispose();
    this.reflectBlurMat.dispose();
    this.contactDepthRT.dispose();
    this.contactExtractRT.dispose();
    this.contactBlurTempRT.dispose();
    this.contactFinalRT.dispose();
    this.reflectRawRT.depthTexture?.dispose();
    this.reflectRawRT.dispose();
    this.reflectSharpRT.dispose();
    this.reflectSharpTempRT.dispose();
    this.reflectMidRT.dispose();
    this.reflectMidTempRT.dispose();
    this.reflectFarRT.dispose();
    this.reflectFarTempRT.dispose();
    this.reflectHeightRT.dispose();
    this.reflectHeightTempRT.dispose();
  }
}
