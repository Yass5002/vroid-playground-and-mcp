import * as THREE from 'three';

export interface PrecisionRulerGrid {
  group: THREE.Group;
  plane: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  setAppearance: (opts: {
    majorColor: number;
    minorColor: number;
    centerColor?: number;
    showAxisColors?: boolean;
    axisXColor?: number;
    axisZColor?: number;
    opacity: number;
    gridSizeM: number;
  }) => void;
  setVisible: (visible: boolean) => void;
  dispose: () => void;
}

const GRID_VERTEX_SHADER = /* glsl */ `
varying vec3 vWorldPos;
void main() {
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const GRID_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uMajorColor;
uniform vec3 uMinorColor;
uniform vec3 uCenterColor;
uniform vec3 uAxisXColor;
uniform vec3 uAxisZColor;
uniform float uShowAxisColors;
uniform float uOpacity;
uniform float uHalfExtent;
varying vec3 vWorldPos;

float gridLine(vec2 coord, float spacing, float widthPx) {
  vec2 scaled = coord / spacing;
  vec2 grid = abs(fract(scaled - 0.5) - 0.5) / max(fwidth(scaled), vec2(0.0001));
  float line = min(grid.x, grid.y);
  return 1.0 - smoothstep(0.0, widthPx, line);
}

void main() {
  vec2 xz = vWorldPos.xz;

  // Seamless Blender-style horizon fade based on distance from the camera
  float camDist = length(xz - cameraPosition.xz);
  float camOriginDist = length(cameraPosition.xz);
  float fadeStart = max(uHalfExtent * 1.4, camOriginDist * 1.15);
  float fadeEnd = min(38.0, max(uHalfExtent * 4.8, fadeStart + uHalfExtent * 3.0));
  float horizonT = smoothstep(fadeStart, fadeEnd, camDist);
  float horizonFade = pow(max(0.0, 1.0 - horizonT), 1.6);

  // Soft boundary guard near the 80m floor mesh perimeter
  float planeFade = 1.0 - smoothstep(32.0, 39.5, length(xz));
  float edgeFade = horizonFade * planeFade;
  if (edgeFade <= 0.002) discard;

  // Gentle grazing-angle soften toward the horizon so distant lines never shimmer
  vec3 viewDir = normalize(cameraPosition - vWorldPos);
  float grazingFade = smoothstep(0.015, 0.16, abs(viewDir.y));

  // Minor lines every 10 cm (0.1 m), major lines every 1 m (1.0 m)
  float minor = gridLine(xz, 0.1, 1.0);
  float major = gridLine(xz, 1.0, 1.15);

  // Crisp anti-aliased center axis lines along X=0 (Z axis) and Z=0 (X axis)
  vec2 centerPx = abs(xz) / max(fwidth(xz), vec2(0.0002));
  float zAxisLine = 1.0 - smoothstep(0.0, 1.45, centerPx.x);
  float xAxisLine = 1.0 - smoothstep(0.0, 1.45, centerPx.y);
  float centerLine = max(xAxisLine, zAxisLine);

  // Natural screen-space density fade for 10 cm subdivisions (dissolves cleanly into 1 m cells like Blender)
  vec2 fw = fwidth(xz / 0.1);
  float minorAntiMoire = 1.0 - smoothstep(0.26, 0.82, max(fw.x, fw.y));
  minor *= minorAntiMoire;

  float minorAlpha = minor * 0.48;
  float majorAlpha = major * 0.80;
  float centerAlpha = centerLine * mix(0.84, 0.92, uShowAxisColors);
  float peak = max(centerAlpha, max(majorAlpha, minorAlpha));
  float alpha = peak * edgeFade * grazingFade * uOpacity;
  if (alpha <= 0.003) discard;

  vec3 color = mix(uMinorColor, uMajorColor, clamp(majorAlpha / max(peak, 0.001), 0.0, 1.0));
  vec3 axisColor = xAxisLine >= zAxisLine ? uAxisXColor : uAxisZColor;
  vec3 centerTint = mix(uCenterColor, axisColor, uShowAxisColors);
  color = mix(color, centerTint, clamp(centerAlpha / max(peak, 0.001), 0.0, 1.0));
  gl_FragColor = vec4(color, alpha);
}
`;

const GRID_PLANE_EXTENT_M = 80;

/**
 * Creates a Blender-style horizon-faded floor grid with 10 cm minor subdivisions,
 * 1 m major subdivisions, and subtle Inspect-only red X / blue Z axis lines.
 */
export function createPrecisionRulerGrid(initialSizeM = 8): PrecisionRulerGrid {
  const group = new THREE.Group();
  group.name = 'PrecisionRulerGrid';

  const geo = new THREE.PlaneGeometry(1, 1);
  geo.rotateX(-Math.PI / 2);

  const mat = new THREE.ShaderMaterial({
    vertexShader: GRID_VERTEX_SHADER,
    fragmentShader: GRID_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    uniforms: {
      uMajorColor: { value: new THREE.Color(0x4b5360) },
      uMinorColor: { value: new THREE.Color(0x3b424d) },
      uCenterColor: { value: new THREE.Color(0x5c6675) },
      uAxisXColor: { value: new THREE.Color(0xb85656) },
      uAxisZColor: { value: new THREE.Color(0x4e7fc2) },
      uShowAxisColors: { value: 0.0 },
      uOpacity: { value: 0.95 },
      uHalfExtent: { value: Math.max(1, initialSizeM * 0.5) },
    },
  });

  const plane = new THREE.Mesh(geo, mat);
  plane.name = 'RulerGridPlane';
  plane.position.y = 0.0005;
  plane.scale.set(GRID_PLANE_EXTENT_M, 1, GRID_PLANE_EXTENT_M);
  plane.renderOrder = 1;
  group.add(plane);

  return {
    group,
    plane,
    setAppearance({
      majorColor,
      minorColor,
      centerColor,
      showAxisColors = false,
      axisXColor,
      axisZColor,
      opacity,
      gridSizeM,
    }) {
      const clampedSize = Math.max(2, Math.min(24, gridSizeM));
      mat.uniforms.uMajorColor.value.setHex(majorColor);
      mat.uniforms.uMinorColor.value.setHex(minorColor);
      if (centerColor !== undefined) {
        mat.uniforms.uCenterColor.value.setHex(centerColor);
      } else {
        const autoCenter = new THREE.Color(majorColor).lerp(new THREE.Color(0xffffff), 0.14);
        mat.uniforms.uCenterColor.value.copy(autoCenter);
      }
      if (axisXColor !== undefined) {
        mat.uniforms.uAxisXColor.value.setHex(axisXColor);
      }
      if (axisZColor !== undefined) {
        mat.uniforms.uAxisZColor.value.setHex(axisZColor);
      }
      mat.uniforms.uShowAxisColors.value = showAxisColors ? 1.0 : 0.0;
      mat.uniforms.uOpacity.value = opacity;
      mat.uniforms.uHalfExtent.value = clampedSize * 0.5;
      plane.scale.set(GRID_PLANE_EXTENT_M, 1, GRID_PLANE_EXTENT_M);
    },
    setVisible(visible: boolean) {
      group.visible = visible;
    },
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}

export interface CompactOriginGizmo {
  group: THREE.Group;
  axisLength: number;
  setExtent: (halfExtentM: number, yHeightM?: number) => void;
  setYLabelHeight: (yHeightM: number) => void;
  getTipWorldPositions: () => {
    origin: THREE.Vector3;
    x: THREE.Vector3;
    y: THREE.Vector3;
    z: THREE.Vector3;
  };
  setVisible: (visible: boolean) => void;
  dispose: () => void;
}

const AXIS_LINE_VERTEX_SHADER = /* glsl */ `
attribute vec3 aColor;
attribute float aAlpha;
varying vec3 vColor;
varying float vAlpha;
void main() {
  vColor = aColor;
  vAlpha = aAlpha;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const AXIS_LINE_FRAGMENT_SHADER = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;
void main() {
  if (vAlpha <= 0.005) discard;
  gl_FragColor = vec4(vColor, vAlpha);
}
`;

const MAX_FLOOR_AXIS_POS_M = 1.15;
const FLOOR_AXIS_NEG_M = 0.35;
const MAX_Y_AXIS_M = 1.85;

/**
 * Thin, reasonably capped X (red), Y (green), and Z (blue) axis lines anchored cleanly
 * on the floor with smooth tip fade and labels placed outside the avatar's feet.
 */
export function createCompactOriginGizmo(initialHalfExtent = MAX_FLOOR_AXIS_POS_M): CompactOriginGizmo {
  const group = new THREE.Group();
  group.name = 'OriginGizmo';

  let posExtent = Math.min(MAX_FLOOR_AXIS_POS_M, Math.max(0.75, initialHalfExtent));
  let yAxisTop = MAX_Y_AXIS_M;
  let yLabelHeight = 1.72;

  const lineMat = new THREE.ShaderMaterial({
    vertexShader: AXIS_LINE_VERTEX_SHADER,
    fragmentShader: AXIS_LINE_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
  });

  let axisLines: THREE.LineSegments | null = null;

  const rebuildLines = () => {
    if (axisLines) {
      axisLines.geometry.dispose();
      group.remove(axisLines);
      axisLines = null;
    }

    const positions: number[] = [];
    const colors: number[] = [];
    const alphas: number[] = [];

    const colX = new THREE.Color(0xe04f44); // X Red
    const colY = new THREE.Color(0x34a853); // Y Green
    const colZ = new THREE.Color(0x3b82f6); // Z Blue

    const pushSeg = (
      x0: number,
      y0: number,
      z0: number,
      x1: number,
      y1: number,
      z1: number,
      c: THREE.Color,
      a0: number,
      a1: number,
    ) => {
      positions.push(x0, y0, z0, x1, y1, z1);
      colors.push(c.r, c.g, c.b, c.r, c.g, c.b);
      alphas.push(a0, a1);
    };

    const floorY = 0.0028;
    const inner = posExtent * 0.72;
    const negLen = Math.min(FLOOR_AXIS_NEG_M, posExtent * 0.35);

    // +X (crisp to tip, gently fading at end) and short -X tail
    pushSeg(0, floorY, 0, inner, floorY, 0, colX, 0.96, 0.82);
    pushSeg(inner, floorY, 0, posExtent, floorY, 0, colX, 0.82, 0.05);
    pushSeg(0, floorY, 0, -negLen, floorY, 0, colX, 0.52, 0.0);

    // +Z (crisp to tip, gently fading at end) and short -Z tail
    pushSeg(0, floorY, 0, 0, floorY, inner, colZ, 0.96, 0.82);
    pushSeg(0, floorY, inner, 0, floorY, posExtent, colZ, 0.82, 0.05);
    pushSeg(0, floorY, 0, 0, floorY, -negLen, colZ, 0.52, 0.0);

    // +Y vertical thin green line capped cleanly near model height
    const yMid = yAxisTop * 0.75;
    pushSeg(0, floorY, 0, 0, yMid, 0, colY, 0.88, 0.65);
    pushSeg(0, yMid, 0, 0, yAxisTop, 0, colY, 0.65, 0.06);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('aColor', new THREE.Float32BufferAttribute(colors, 3));
    geo.setAttribute('aAlpha', new THREE.Float32BufferAttribute(alphas, 1));

    axisLines = new THREE.LineSegments(geo, lineMat);
    axisLines.renderOrder = 3;
    group.add(axisLines);
  };

  rebuildLines();

  const originPos = new THREE.Vector3();
  const xPos = new THREE.Vector3();
  const yPos = new THREE.Vector3();
  const zPos = new THREE.Vector3();

  return {
    group,
    axisLength: posExtent,
    setExtent(nextHalfExtentM: number, nextYHeightM?: number) {
      const clamped = Math.min(MAX_FLOOR_AXIS_POS_M, Math.max(0.75, nextHalfExtentM));
      const clampedY =
        nextYHeightM !== undefined ? Math.min(MAX_Y_AXIS_M, Math.max(1.2, nextYHeightM)) : yAxisTop;
      if (Math.abs(clamped - posExtent) < 0.01 && Math.abs(clampedY - yAxisTop) < 0.01) return;
      posExtent = clamped;
      yAxisTop = clampedY;
      rebuildLines();
    },
    setYLabelHeight(yHeightM: number) {
      yLabelHeight = Math.max(0.35, Math.min(MAX_Y_AXIS_M, yHeightM));
    },
    getTipWorldPositions() {
      const floorTip = posExtent * 0.86;
      originPos.set(0, 0.003, 0);
      xPos.set(floorTip, 0.012, 0);
      yPos.set(0, yLabelHeight, 0);
      zPos.set(0, 0.012, floorTip);
      return { origin: originPos, x: xPos, y: yPos, z: zPos };
    },
    setVisible(visible: boolean) {
      group.visible = visible;
    },
    dispose() {
      if (axisLines) {
        axisLines.geometry.dispose();
      }
      lineMat.dispose();
    },
  };
}

export interface HeightRulerState {
  visible: boolean;
  anchorX: number;
  anchorZ: number;
  maxHeightM: number;
  modelHeightM: number;
  eyeHeightM: number | null;
  mouthHeightM: number | null;
}

export interface VerticalHeightRuler {
  group: THREE.Group;
  update: (params: {
    anchorX: number;
    anchorZ: number;
    modelHeightM: number;
    eyeHeightM: number | null;
    mouthHeightM: number | null;
    lineColor: number;
    accentColor: number;
  }) => void;
  getState: () => HeightRulerState;
  setVisible: (visible: boolean) => void;
  dispose: () => void;
}

const AMBER_TAG_HEX = 0xffb547;

/**
 * 3D vertical teal height ruler (#4FD1C5) beside the avatar with thick 3D bar ticks
 * at 0, 0.5, 1.0, 1.5, 2.0 (and higher 0.5 m steps), thin 0.1 m ticks in between,
 * and subtle amber pointer ticks for eye & mouth height.
 */
export function createVerticalHeightRuler(): VerticalHeightRuler {
  const group = new THREE.Group();
  group.name = 'VerticalHeightRuler';

  const thickMat = new THREE.MeshBasicMaterial({
    color: 0x4fd1c5,
    transparent: true,
    opacity: 0.95,
  });
  const thinMat = new THREE.LineBasicMaterial({
    color: 0x4fd1c5,
    transparent: true,
    opacity: 0.68,
  });
  const markMat = new THREE.LineBasicMaterial({
    color: AMBER_TAG_HEX,
    transparent: true,
    opacity: 0.92,
  });

  const thickBarGroup = new THREE.Group();
  thickBarGroup.name = 'RulerThickBars';
  group.add(thickBarGroup);

  let thinLines: THREE.LineSegments | null = null;
  let landmarkLine: THREE.LineSegments | null = null;
  const barGeos: THREE.BufferGeometry[] = [];

  const state: HeightRulerState = {
    visible: true,
    anchorX: 0.62,
    anchorZ: 0,
    maxHeightM: 2.0,
    modelHeightM: 1.6,
    eyeHeightM: null,
    mouthHeightM: null,
  };

  const clearThickBars = () => {
    while (thickBarGroup.children.length > 0) {
      thickBarGroup.remove(thickBarGroup.children[0]);
    }
    for (const g of barGeos) g.dispose();
    barGeos.length = 0;
  };

  const rebuildGeometry = () => {
    clearThickBars();
    if (thinLines) {
      thinLines.geometry.dispose();
      group.remove(thinLines);
      thinLines = null;
    }
    if (landmarkLine) {
      landmarkLine.geometry.dispose();
      group.remove(landmarkLine);
      landmarkLine = null;
    }

    const maxH = state.maxHeightM;

    // Crisp teal vertical spine
    const spineGeo = new THREE.BoxGeometry(0.0045, maxH, 0.0045);
    barGeos.push(spineGeo);
    const spineMesh = new THREE.Mesh(spineGeo, thickMat);
    spineMesh.position.set(0, maxH * 0.5, 0);
    spineMesh.renderOrder = 4;
    thickBarGroup.add(spineMesh);

    // Thick horizontal 3D bar ticks at 0, 0.5, 1.0, 1.5, 2.0 (and higher 0.5m steps)
    const thickTickGeo = new THREE.BoxGeometry(0.115, 0.0085, 0.0045);
    barGeos.push(thickTickGeo);
    const halfSteps = Math.round(maxH / 0.5);
    for (let i = 0; i <= halfSteps; i++) {
      const y = i === 0 ? 0.005 : Number((i * 0.5).toFixed(2));
      const bar = new THREE.Mesh(thickTickGeo, thickMat);
      // Extend inward toward the avatar (-X) and slightly outward (+X)
      bar.position.set(-0.032, y, 0);
      bar.renderOrder = 4;
      thickBarGroup.add(bar);
    }

    // Thin 0.1 m intermediate ticks between the thick 0.5 m marks
    const thinPositions: number[] = [];
    const totalDeci = Math.round(maxH / 0.1);
    for (let i = 1; i <= totalDeci; i++) {
      if (i % 5 === 0) continue;
      const y = Number((i * 0.1).toFixed(2));
      thinPositions.push(-0.048, y, 0, 0.012, y, 0);
    }

    if (thinPositions.length > 0) {
      const thinGeo = new THREE.BufferGeometry();
      thinGeo.setAttribute('position', new THREE.Float32BufferAttribute(thinPositions, 3));
      thinLines = new THREE.LineSegments(thinGeo, thinMat);
      thinLines.renderOrder = 3;
      group.add(thinLines);
    }

    // Subtle amber horizontal ticks for EYE and MOUTH height extending outward from the ruler
    const markPositions: number[] = [];
    if (state.eyeHeightM !== null && state.eyeHeightM > 0.05) {
      markPositions.push(-0.042, state.eyeHeightM, 0, 0.052, state.eyeHeightM, 0);
    }
    if (state.mouthHeightM !== null && state.mouthHeightM > 0.05) {
      markPositions.push(-0.042, state.mouthHeightM, 0, 0.052, state.mouthHeightM, 0);
    }
    if (
      state.eyeHeightM !== null &&
      state.mouthHeightM !== null &&
      state.eyeHeightM > 0.05 &&
      state.mouthHeightM > 0.05
    ) {
      // Short vertical bracket on the outward edge linking EYE & MOUTH into the amber tag
      markPositions.push(0.052, state.mouthHeightM, 0, 0.052, state.eyeHeightM, 0);
    }

    if (markPositions.length > 0) {
      const markGeo = new THREE.BufferGeometry();
      markGeo.setAttribute('position', new THREE.Float32BufferAttribute(markPositions, 3));
      landmarkLine = new THREE.LineSegments(markGeo, markMat);
      landmarkLine.renderOrder = 5;
      group.add(landmarkLine);
    }
  };

  rebuildGeometry();

  return {
    group,
    update(params) {
      // Always show at least 0..2.0 m so 0, 0.5, 1.0, 1.5, 2.0 ticks are always visible
      const nextMax = Math.max(2.0, Math.ceil((params.modelHeightM + 0.1) * 2) / 2);
      const changed =
        Math.abs(state.maxHeightM - nextMax) > 0.005 ||
        Math.abs(state.modelHeightM - params.modelHeightM) > 0.004 ||
        (state.eyeHeightM === null) !== (params.eyeHeightM === null) ||
        (state.eyeHeightM !== null &&
          params.eyeHeightM !== null &&
          Math.abs(state.eyeHeightM - params.eyeHeightM) > 0.004) ||
        (state.mouthHeightM === null) !== (params.mouthHeightM === null) ||
        (state.mouthHeightM !== null &&
          params.mouthHeightM !== null &&
          Math.abs(state.mouthHeightM - params.mouthHeightM) > 0.004);

      state.anchorX = params.anchorX;
      state.anchorZ = params.anchorZ;
      state.maxHeightM = nextMax;
      state.modelHeightM = params.modelHeightM;
      state.eyeHeightM = params.eyeHeightM;
      state.mouthHeightM = params.mouthHeightM;

      group.position.set(params.anchorX, 0, params.anchorZ);
      thickMat.color.setHex(params.lineColor);
      thinMat.color.setHex(params.lineColor);
      markMat.color.setHex(AMBER_TAG_HEX);

      if (changed) {
        rebuildGeometry();
      }
    },
    getState() {
      return { ...state };
    },
    setVisible(visible: boolean) {
      state.visible = visible;
      group.visible = visible;
    },
    dispose() {
      clearThickBars();
      if (thinLines) {
        thinLines.geometry.dispose();
      }
      if (landmarkLine) {
        landmarkLine.geometry.dispose();
      }
      thickMat.dispose();
      thinMat.dispose();
      markMat.dispose();
    },
  };
}
