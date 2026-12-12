import * as THREE from 'three';

export interface PrecisionRulerGrid {
  group: THREE.Group;
  plane: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  setAppearance: (opts: {
    majorColor: number;
    minorColor: number;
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
uniform float uOpacity;
uniform float uHalfExtent;
varying vec3 vWorldPos;

float gridLine(vec2 coord, float spacing, float widthPx) {
  vec2 scaled = coord / spacing;
  vec2 grid = abs(fract(scaled - 0.5) - 0.5) / max(fwidth(scaled), vec2(0.0001));
  float line = min(grid.x, grid.y);
  return 1.0 - clamp(line / widthPx, 0.0, 1.0);
}

void main() {
  vec2 xz = vWorldPos.xz;
  float dist = length(xz);
  float edgeFade = 1.0 - smoothstep(uHalfExtent * 0.42, uHalfExtent, dist);
  if (edgeFade <= 0.002) discard;

  // Minor lines every 10 cm (0.1 m), major lines every 1 m (1.0 m)
  float minor = gridLine(xz, 0.1, 1.05);
  float major = gridLine(xz, 1.0, 1.45);

  // Fade minor lines slightly sooner at grazing/far distances to prevent moire
  vec2 fw = fwidth(xz / 0.1);
  float minorAntiMoire = 1.0 - smoothstep(0.35, 0.9, max(fw.x, fw.y));
  minor *= minorAntiMoire * (1.0 - smoothstep(uHalfExtent * 0.25, uHalfExtent * 0.78, dist));

  float minorAlpha = minor * 0.34;
  float majorAlpha = major * 0.78;
  float alpha = max(minorAlpha, majorAlpha) * edgeFade * uOpacity;
  if (alpha <= 0.003) discard;

  vec3 color = mix(uMinorColor, uMajorColor, clamp(majorAlpha / max(alpha / max(edgeFade * uOpacity, 0.001), 0.001), 0.0, 1.0));
  gl_FragColor = vec4(color, alpha);
}
`;

/**
 * Creates a distance-faded floor ruler grid with 10 cm minor subdivisions and
 * 1 m major subdivisions. Strictly neutral tones (zero teal in 3D).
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
      uMajorColor: { value: new THREE.Color(0x949da9) },
      uMinorColor: { value: new THREE.Color(0x6d7580) },
      uOpacity: { value: 0.92 },
      uHalfExtent: { value: Math.max(1, initialSizeM * 0.5) },
    },
  });

  const plane = new THREE.Mesh(geo, mat);
  plane.name = 'RulerGridPlane';
  plane.position.y = 0.0005;
  plane.scale.set(initialSizeM, 1, initialSizeM);
  plane.renderOrder = 1;
  group.add(plane);

  return {
    group,
    plane,
    setAppearance({ majorColor, minorColor, opacity, gridSizeM }) {
      const clampedSize = Math.max(2, Math.min(24, gridSizeM));
      mat.uniforms.uMajorColor.value.setHex(majorColor);
      mat.uniforms.uMinorColor.value.setHex(minorColor);
      mat.uniforms.uOpacity.value = opacity;
      mat.uniforms.uHalfExtent.value = clampedSize * 0.5;
      plane.scale.set(clampedSize, 1, clampedSize);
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
  getTipWorldPositions: () => {
    origin: THREE.Vector3;
    x: THREE.Vector3;
    y: THREE.Vector3;
    z: THREE.Vector3;
  };
  setVisible: (visible: boolean) => void;
  dispose: () => void;
}

/**
 * Compact RGB origin triad (X red, Y green, Z blue) replacing long axis lines
 * that previously cut through the avatar.
 */
export function createCompactOriginGizmo(axisLength = 0.22): CompactOriginGizmo {
  const group = new THREE.Group();
  group.name = 'OriginGizmo';
  group.position.set(0, 0.002, 0);

  const shaftRadius = 0.0045;
  const coneRadius = 0.013;
  const coneHeight = 0.036;
  const shaftLength = Math.max(0.05, axisLength - coneHeight);

  const shaftGeo = new THREE.CylinderGeometry(shaftRadius, shaftRadius, shaftLength, 8);
  const coneGeo = new THREE.ConeGeometry(coneRadius, coneHeight, 10);
  const centerGeo = new THREE.SphereGeometry(0.009, 10, 10);

  const matX = new THREE.MeshBasicMaterial({ color: 0xe04f44 }); // Standard X Red
  const matY = new THREE.MeshBasicMaterial({ color: 0x34a853 }); // Standard Y Green
  const matZ = new THREE.MeshBasicMaterial({ color: 0x3b82f6 }); // Standard Z Blue
  const matCenter = new THREE.MeshBasicMaterial({ color: 0xd8dde4 });

  const centerSphere = new THREE.Mesh(centerGeo, matCenter);
  group.add(centerSphere);

  const addAxis = (mat: THREE.MeshBasicMaterial, rotZ: number, rotX: number) => {
    const axisGroup = new THREE.Group();
    const shaft = new THREE.Mesh(shaftGeo, mat);
    shaft.position.y = shaftLength * 0.5;
    const cone = new THREE.Mesh(coneGeo, mat);
    cone.position.y = shaftLength + coneHeight * 0.5;
    axisGroup.add(shaft, cone);
    axisGroup.rotation.set(rotX, 0, rotZ);
    group.add(axisGroup);
  };

  addAxis(matX, -Math.PI / 2, 0); // +X
  addAxis(matY, 0, 0); // +Y
  addAxis(matZ, 0, Math.PI / 2); // +Z

  const tipPad = axisLength + 0.04;
  const originPos = new THREE.Vector3();
  const xPos = new THREE.Vector3();
  const yPos = new THREE.Vector3();
  const zPos = new THREE.Vector3();

  return {
    group,
    axisLength,
    getTipWorldPositions() {
      originPos.set(0, 0.002, 0);
      xPos.set(tipPad, 0.002, 0);
      yPos.set(0, 0.002 + tipPad, 0);
      zPos.set(0, 0.002, tipPad);
      return { origin: originPos, x: xPos, y: yPos, z: zPos };
    },
    setVisible(visible: boolean) {
      group.visible = visible;
    },
    dispose() {
      shaftGeo.dispose();
      coneGeo.dispose();
      centerGeo.dispose();
      matX.dispose();
      matY.dispose();
      matZ.dispose();
      matCenter.dispose();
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

/**
 * 3D vertical height gauge positioned cleanly beside the avatar with 10 cm minor
 * ticks, 50 cm medium ticks, 1 m major ticks, plus eye and mouth height markers.
 */
export function createVerticalHeightRuler(): VerticalHeightRuler {
  const group = new THREE.Group();
  group.name = 'VerticalHeightRuler';

  const lineMat = new THREE.LineBasicMaterial({
    color: 0xcbd2db,
    transparent: true,
    opacity: 0.88,
  });
  const markMat = new THREE.LineBasicMaterial({
    color: 0xf4f7fb,
    transparent: true,
    opacity: 0.96,
  });

  let poleLine: THREE.LineSegments | null = null;
  let landmarkLine: THREE.LineSegments | null = null;

  const state: HeightRulerState = {
    visible: true,
    anchorX: 0.62,
    anchorZ: 0,
    maxHeightM: 2.0,
    modelHeightM: 1.6,
    eyeHeightM: null,
    mouthHeightM: null,
  };

  const rebuildGeometry = () => {
    if (poleLine) {
      poleLine.geometry.dispose();
      group.remove(poleLine);
      poleLine = null;
    }
    if (landmarkLine) {
      landmarkLine.geometry.dispose();
      group.remove(landmarkLine);
      landmarkLine = null;
    }

    const maxH = state.maxHeightM;
    const polePositions: number[] = [];

    // Vertical spine at local x = 0, y = 0..maxH
    polePositions.push(0, 0, 0, 0, maxH, 0);
    // Small floor foot tick
    polePositions.push(-0.07, 0.002, 0, 0.07, 0.002, 0);

    const steps = Math.round(maxH / 0.1);
    for (let i = 1; i <= steps; i++) {
      const y = Number((i * 0.1).toFixed(2));
      const isMajor = i % 10 === 0;
      const isHalf = i % 5 === 0;
      const tickLen = isMajor ? 0.09 : isHalf ? 0.06 : 0.032;
      // Extend inward toward avatar (-X) and slightly outward (+X)
      polePositions.push(-tickLen, y, 0, isMajor ? 0.03 : 0.015, y, 0);
    }

    const poleGeo = new THREE.BufferGeometry();
    poleGeo.setAttribute('position', new THREE.Float32BufferAttribute(polePositions, 3));
    poleLine = new THREE.LineSegments(poleGeo, lineMat);
    poleLine.renderOrder = 3;
    group.add(poleLine);

    const markPositions: number[] = [];
    // Top-of-head height mark
    if (state.modelHeightM > 0.1) {
      markPositions.push(-0.14, state.modelHeightM, 0, 0.05, state.modelHeightM, 0);
    }
    // Eye height mark
    if (state.eyeHeightM !== null && state.eyeHeightM > 0.05) {
      markPositions.push(-0.11, state.eyeHeightM, 0, 0.045, state.eyeHeightM, 0);
    }
    // Mouth height mark
    if (state.mouthHeightM !== null && state.mouthHeightM > 0.05) {
      markPositions.push(-0.11, state.mouthHeightM, 0, 0.045, state.mouthHeightM, 0);
    }

    if (markPositions.length > 0) {
      const markGeo = new THREE.BufferGeometry();
      markGeo.setAttribute('position', new THREE.Float32BufferAttribute(markPositions, 3));
      landmarkLine = new THREE.LineSegments(markGeo, markMat);
      landmarkLine.renderOrder = 4;
      group.add(landmarkLine);
    }
  };

  rebuildGeometry();

  return {
    group,
    update(params) {
      const nextMax = Math.max(1.5, Math.ceil((params.modelHeightM + 0.15) * 2) / 2);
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
      lineMat.color.setHex(params.lineColor);
      markMat.color.setHex(params.accentColor);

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
      if (poleLine) {
        poleLine.geometry.dispose();
      }
      if (landmarkLine) {
        landmarkLine.geometry.dispose();
      }
      lineMat.dispose();
      markMat.dispose();
    },
  };
}
