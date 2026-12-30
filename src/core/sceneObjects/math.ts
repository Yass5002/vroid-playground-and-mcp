import * as THREE from 'three';
import type {
  SceneObjectAnchor,
  SceneObjectAnimationTrack,
  SceneObjectContactSurface,
  SceneObjectEase,
  SceneObjectFormat,
  SceneObjectOwnershipKeyframe,
  SceneObjectParentBinding,
  SceneObjectReverseIkBinding,
  SceneObjectRole,
  SceneObjectScaleWarning,
  SceneObjectTransformKeyframe,
  SceneProjectDocument,
  Vec3Tuple,
} from './types';
import {
  SCENE_OBJECT_FORMATS,
  SCENE_OBJECT_ROLES,
} from './types';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

export function round4(v: number): number {
  return Math.round(v * 10000) / 10000;
}

export function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

export function roundVec3(v: Vec3Tuple, decimals = 4): Vec3Tuple {
  const factor = Math.pow(10, decimals);
  return [
    Math.round(v[0] * factor) / factor,
    Math.round(v[1] * factor) / factor,
    Math.round(v[2] * factor) / factor,
  ];
}

export function eulerDegToQuaternion(rotDeg: Vec3Tuple, target = new THREE.Quaternion()): THREE.Quaternion {
  const e = new THREE.Euler(rotDeg[0] * DEG2RAD, rotDeg[1] * DEG2RAD, rotDeg[2] * DEG2RAD, 'XYZ');
  return target.setFromEuler(e);
}

export function quaternionToEulerDeg(q: THREE.Quaternion): Vec3Tuple {
  const e = new THREE.Euler().setFromQuaternion(q, 'XYZ');
  return [round3(e.x * RAD2DEG), round3(e.y * RAD2DEG), round3(e.z * RAD2DEG)];
}

export function composeLocalMatrix(
  position: Vec3Tuple,
  rotationDeg: Vec3Tuple,
  scale: Vec3Tuple,
  target = new THREE.Matrix4(),
): THREE.Matrix4 {
  const p = new THREE.Vector3(position[0], position[1], position[2]);
  const q = eulerDegToQuaternion(rotationDeg);
  const s = new THREE.Vector3(scale[0], scale[1], scale[2]);
  return target.compose(p, q, s);
}

export function decomposeMatrixToTrs(matrix: THREE.Matrix4): {
  position: Vec3Tuple;
  rotationDeg: Vec3Tuple;
  scale: Vec3Tuple;
} {
  const p = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  matrix.decompose(p, q, s);
  return {
    position: [round4(p.x), round4(p.y), round4(p.z)],
    rotationDeg: quaternionToEulerDeg(q),
    scale: [round4(s.x), round4(s.y), round4(s.z)],
  };
}

/**
 * Exact matrix-preserving space-switch calculation for Grab / Pass / Release handoffs.
 * Given an object's current world matrix and the new parent's world matrix, computes the
 * exact local TRS under the new parent so the object stays at the exact same world pose
 * (zero teleport pop across the handoff frame).
 */
export function computeSpaceSwitchLocalTransform(
  objectWorldMatrix: THREE.Matrix4,
  newParentWorldMatrix: THREE.Matrix4,
): {
  position: Vec3Tuple;
  rotationDeg: Vec3Tuple;
  scale: Vec3Tuple;
} {
  const invParent = newParentWorldMatrix.clone().invert();
  const localMat = invParent.multiply(objectWorldMatrix);
  return decomposeMatrixToTrs(localMat);
}

/**
 * Infer a smart semantic role from bounding dimensions, file name, and format.
 */
export function inferObjectRole(
  sizeM: Vec3Tuple,
  fileName?: string,
  format?: SceneObjectFormat,
): SceneObjectRole {
  if (format === 'image' || format === 'video') return 'media';
  const name = (fileName ?? '').toLowerCase();
  const maxDim = Math.max(sizeM[0], sizeM[1], sizeM[2]);
  const footprint = Math.max(sizeM[0], sizeM[2]);

  if (/\b(room|stage|hall|arena|studio|city|street|house|bedroom|classroom|park|env|environment|terrain|floor|map|scene)\b/.test(name)) {
    return 'environment';
  }
  if (/\b(chair|stool|sofa|couch|bench|table|desk|counter|bed|stair|step|podium|platform|crate|box|shelf|cabinet|bar)\b/.test(name)) {
    return 'surface';
  }
  if (/\b(mug|cup|bottle|glass|phone|mic|microphone|sword|katana|blade|staff|wand|book|pen|gun|guitar|umbrella|bag|hat|glasses|camera|food|plate|bowl|lamp|lantern|flower|rose)\b/.test(name)) {
    return 'prop';
  }

  if (footprint >= 3.2 || maxDim >= 3.5) {
    return 'environment';
  }
  if (maxDim <= 0.65) {
    return 'prop';
  }
  return 'surface';
}

/**
 * Detect CAD millimeter / centimeter / tiny-unit exports that need non-blocking scale repair.
 */
export function checkScaleAnomaly(sizeM: Vec3Tuple): SceneObjectScaleWarning | null {
  const maxDim = Math.max(sizeM[0], sizeM[1], sizeM[2]);
  if (!Number.isFinite(maxDim) || maxDim <= 0) return null;

  if (maxDim > 50) {
    const suggested = maxDim > 250 ? 0.001 : 0.01;
    const unitHint = suggested === 0.001 ? 'mm → m (×0.001)' : 'cm → m (×0.01)';
    return {
      kind: 'too_large',
      maxDimensionM: round3(maxDim),
      suggestedScale: suggested,
      message: `Object is ${round3(maxDim)}m wide. Looks like ${unitHint} export units.`,
    };
  }
  if (maxDim < 0.01) {
    const suggested = round3(1 / Math.max(maxDim, 1e-5));
    return {
      kind: 'too_small',
      maxDimensionM: round4(maxDim),
      suggestedScale: Math.min(1000, Math.max(10, suggested)),
      message: `Object is very tiny (${(maxDim * 1000).toFixed(1)}mm). Normalize to studio scale?`,
    };
  }
  return null;
}

/**
 * Extract sensible default anchors & horizontal contact surfaces for arbitrary imported meshes
 * whose pivot has already been normalized to bottom-center (Y=0 at bottom).
 */
export function inferDefaultAnchorsAndSurfaces(
  role: SceneObjectRole,
  localMin: Vec3Tuple,
  localMax: Vec3Tuple,
): {
  anchors: SceneObjectAnchor[];
  surfaces: SceneObjectContactSurface[];
} {
  const cx = (localMin[0] + localMax[0]) * 0.5;
  const cz = (localMin[2] + localMax[2]) * 0.5;
  const w = Math.max(0.02, localMax[0] - localMin[0]);
  const h = Math.max(0.02, localMax[1] - localMin[1]);
  const d = Math.max(0.02, localMax[2] - localMin[2]);
  const topY = round4(localMax[1]);

  if (role === 'prop') {
    return {
      anchors: [
        {
          id: 'grip',
          label: 'Grip',
          kind: 'grip',
          position: [round4(cx), round4(localMin[1] + h * 0.45), round4(cz)],
          rotationDeg: [0, 0, 0],
          suggestedHandPreset: 'fist',
        },
        {
          id: 'top',
          label: 'Top',
          kind: 'target',
          position: [round4(cx), topY, round4(cz)],
          rotationDeg: [0, 0, 0],
        },
      ],
      surfaces: [],
    };
  }

  if (role === 'surface') {
    const isLikelySeat = h >= 0.3 && h <= 1.25 && w <= 1.2 && d <= 1.2;
    const seatY = h > 0.65 ? round4(localMin[1] + h * 0.48) : topY;
    const anchors: SceneObjectAnchor[] = [
      {
        id: 'top',
        label: 'Top Surface',
        kind: 'surface',
        position: [round4(cx), topY, round4(cz)],
        rotationDeg: [0, 0, 0],
      },
    ];
    if (isLikelySeat) {
      anchors.unshift({
        id: 'seat',
        label: 'Seat',
        kind: 'seat',
        position: [round4(cx), seatY, round4(cz)],
        rotationDeg: [0, 0, 0],
      });
    }
    const surfaces: SceneObjectContactSurface[] = [
      {
        id: 'top',
        label: 'Top',
        localY: topY,
        minX: round4(localMin[0]),
        maxX: round4(localMax[0]),
        minZ: round4(localMin[2]),
        maxZ: round4(localMax[2]),
        walkable: h <= 0.9,
        blocking: true,
      },
    ];
    if (isLikelySeat && Math.abs(seatY - topY) > 0.08) {
      surfaces.push({
        id: 'seat',
        label: 'Seat',
        localY: seatY,
        minX: round4(localMin[0]),
        maxX: round4(localMax[0]),
        minZ: round4(localMin[2]),
        maxZ: round4(localMax[2]),
        walkable: true,
        blocking: true,
      });
    }
    return { anchors, surfaces };
  }

  if (role === 'media') {
    return {
      anchors: [
        {
          id: 'center',
          label: 'Center',
          kind: 'target',
          position: [round4(cx), round4(localMin[1] + h * 0.5), round4(cz)],
          rotationDeg: [0, 0, 0],
        },
      ],
      surfaces: [],
    };
  }

  // environment
  return {
    anchors: [
      {
        id: 'center',
        label: 'Stage Center',
        kind: 'target',
        position: [round4(cx), round4(localMin[1]), round4(cz)],
        rotationDeg: [0, 0, 0],
      },
    ],
    surfaces: [
      {
        id: 'floor',
        label: 'Stage Floor',
        localY: round4(localMin[1]),
        minX: round4(localMin[0]),
        maxX: round4(localMax[0]),
        minZ: round4(localMin[2]),
        maxZ: round4(localMax[2]),
        walkable: true,
        blocking: true,
      },
    ],
  };
}

export function applyEase(u: number, ease: SceneObjectEase): number {
  const t = Math.max(0, Math.min(1, u));
  if (ease === 'linear') return t;
  if (ease === 'easeInOut') {
    return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
  }
  // smoothstep
  return t * t * (3 - 2 * t);
}

/**
 * Evaluate a SceneObject's transform keyframe track deterministically at time `timeSec`.
 * Uses Catmull-Rom / monotone Hermite for positions when >= 3 keyframes exist (smooth arcs),
 * and shortest-arc SLERP for rotations.
 */
export function evaluateTransformTrack(
  keyframes: readonly SceneObjectTransformKeyframe[],
  timeSec: number,
  fallback: { position: Vec3Tuple; rotationDeg: Vec3Tuple; scale: Vec3Tuple },
): { position: Vec3Tuple; rotationDeg: Vec3Tuple; scale: Vec3Tuple } {
  if (!keyframes || keyframes.length === 0) {
    return {
      position: [...fallback.position] as Vec3Tuple,
      rotationDeg: [...fallback.rotationDeg] as Vec3Tuple,
      scale: [...fallback.scale] as Vec3Tuple,
    };
  }
  const sorted = [...keyframes].sort((a, b) => a.timeSec - b.timeSec);
  if (sorted.length === 1 || timeSec <= sorted[0].timeSec) {
    const k = sorted[0];
    return {
      position: [...k.position] as Vec3Tuple,
      rotationDeg: [...k.rotationDeg] as Vec3Tuple,
      scale: [...k.scale] as Vec3Tuple,
    };
  }
  const last = sorted[sorted.length - 1];
  if (timeSec >= last.timeSec) {
    return {
      position: [...last.position] as Vec3Tuple,
      rotationDeg: [...last.rotationDeg] as Vec3Tuple,
      scale: [...last.scale] as Vec3Tuple,
    };
  }

  let idx = 0;
  for (let i = 0; i < sorted.length - 1; i++) {
    if (timeSec >= sorted[i].timeSec && timeSec <= sorted[i + 1].timeSec) {
      idx = i;
      break;
    }
  }

  const k0 = sorted[idx];
  const k1 = sorted[idx + 1];
  const dt = Math.max(1e-6, k1.timeSec - k0.timeSec);
  const rawU = (timeSec - k0.timeSec) / dt;
  const u = applyEase(rawU, k1.ease ?? 'smoothstep');

  let position: Vec3Tuple;
  if (sorted.length >= 3 && (k1.ease ?? 'smoothstep') !== 'linear') {
    // Fritsch-Carlson / Catmull-Rom monotone Hermite tangent for clean non-overshooting arcs
    const prev = sorted[Math.max(0, idx - 1)];
    const next = sorted[Math.min(sorted.length - 1, idx + 2)];
    position = [0, 0, 0];
    const u2 = rawU * rawU;
    const u3 = u2 * rawU;
    const h00 = 2 * u3 - 3 * u2 + 1;
    const h10 = u3 - 2 * u2 + rawU;
    const h01 = -2 * u3 + 3 * u2;
    const h11 = u3 - u2;
    for (let c = 0; c < 3; c++) {
      const m0 =
        idx === 0
          ? 0
          : ((k1.position[c] - prev.position[c]) / Math.max(1e-6, k1.timeSec - prev.timeSec)) * dt;
      const m1 =
        idx + 1 === sorted.length - 1
          ? 0
          : ((next.position[c] - k0.position[c]) / Math.max(1e-6, next.timeSec - k0.timeSec)) * dt;
      position[c] = round4(h00 * k0.position[c] + h10 * m0 + h01 * k1.position[c] + h11 * m1);
    }
  } else {
    position = [
      round4(k0.position[0] + (k1.position[0] - k0.position[0]) * u),
      round4(k0.position[1] + (k1.position[1] - k0.position[1]) * u),
      round4(k0.position[2] + (k1.position[2] - k0.position[2]) * u),
    ];
  }

  const q0 = eulerDegToQuaternion(k0.rotationDeg);
  const q1 = eulerDegToQuaternion(k1.rotationDeg);
  if (q0.dot(q1) < 0) {
    q1.set(-q1.x, -q1.y, -q1.z, -q1.w);
  }
  const qOut = q0.clone().slerp(q1, u);
  const rotationDeg = quaternionToEulerDeg(qOut);

  const scale: Vec3Tuple = [
    round4(k0.scale[0] + (k1.scale[0] - k0.scale[0]) * u),
    round4(k0.scale[1] + (k1.scale[1] - k0.scale[1]) * u),
    round4(k0.scale[2] + (k1.scale[2] - k0.scale[2]) * u),
  ];

  return { position, rotationDeg, scale };
}

export interface ResolvedOwnershipState {
  parent: SceneObjectParentBinding;
  localPosition: Vec3Tuple;
  localRotationDeg: Vec3Tuple;
  localScale: Vec3Tuple;
  inertiaLagSec: number;
  activeKeyframeId: string | null;
}

/**
 * Resolve Layer 1 Dynamic Ownership (space-switching) at time `timeSec`.
 */
export function resolveOwnershipAtTime(
  ownershipKeyframes: readonly SceneObjectOwnershipKeyframe[],
  defaultState: {
    parent: SceneObjectParentBinding;
    position: Vec3Tuple;
    rotationDeg: Vec3Tuple;
    scale: Vec3Tuple;
  },
  timeSec: number,
): ResolvedOwnershipState {
  if (!ownershipKeyframes || ownershipKeyframes.length === 0) {
    return {
      parent: defaultState.parent,
      localPosition: [...defaultState.position] as Vec3Tuple,
      localRotationDeg: [...defaultState.rotationDeg] as Vec3Tuple,
      localScale: [...defaultState.scale] as Vec3Tuple,
      inertiaLagSec: 0,
      activeKeyframeId: null,
    };
  }
  const sorted = [...ownershipKeyframes].sort((a, b) => a.timeSec - b.timeSec);
  let active: SceneObjectOwnershipKeyframe | null = null;
  for (const kf of sorted) {
    if (kf.timeSec <= timeSec + 1e-5) {
      active = kf;
    } else {
      break;
    }
  }
  if (!active) {
    return {
      parent: defaultState.parent,
      localPosition: [...defaultState.position] as Vec3Tuple,
      localRotationDeg: [...defaultState.rotationDeg] as Vec3Tuple,
      localScale: [...defaultState.scale] as Vec3Tuple,
      inertiaLagSec: 0,
      activeKeyframeId: null,
    };
  }
  return {
    parent: active.parent,
    localPosition: [...active.localPosition] as Vec3Tuple,
    localRotationDeg: [...active.localRotationDeg] as Vec3Tuple,
    localScale: [...active.localScale] as Vec3Tuple,
    inertiaLagSec: Math.max(0, Math.min(0.4, active.inertiaLagSec ?? 0)),
    activeKeyframeId: active.id,
  };
}

/**
 * Analytical deterministic follow-through lag for handheld props:
 * given the parent's current world pose and its pose `lagSec` earlier,
 * blends smoothly toward the lagged pose so scrubbing stays 100% deterministic.
 */
export function blendFollowThroughMatrix(
  currentWorld: THREE.Matrix4,
  laggedWorld: THREE.Matrix4,
  lagStrength: number,
): THREE.Matrix4 {
  const alpha = Math.max(0, Math.min(0.65, lagStrength));
  if (alpha <= 1e-4) return currentWorld.clone();
  const pCur = new THREE.Vector3();
  const qCur = new THREE.Quaternion();
  const sCur = new THREE.Vector3();
  currentWorld.decompose(pCur, qCur, sCur);

  const pLag = new THREE.Vector3();
  const qLag = new THREE.Quaternion();
  const sLag = new THREE.Vector3();
  laggedWorld.decompose(pLag, qLag, sLag);

  pCur.lerp(pLag, alpha * 0.55);
  if (qCur.dot(qLag) < 0) qLag.set(-qLag.x, -qLag.y, -qLag.z, -qLag.w);
  qCur.slerp(qLag, alpha * 0.85);
  return new THREE.Matrix4().compose(pCur, qCur, sCur);
}

export interface EvaluatedReverseIkBinding {
  objectId: string;
  binding: SceneObjectReverseIkBinding;
  effectiveWeight: number;
}

/**
 * Resolve Layer 2 active Reverse-IK bindings across all scene objects at time `timeSec`.
 */
export function resolveActiveReverseIkBindings(
  objects: ReadonlyArray<{ id: string; visible: boolean; track: SceneObjectAnimationTrack }>,
  timeSec: number,
): EvaluatedReverseIkBinding[] {
  const out: EvaluatedReverseIkBinding[] = [];
  for (const obj of objects) {
    if (!obj.visible) continue;
    for (const b of obj.track.reverseIkBindings) {
      if (!b.enabled || b.weight <= 0) continue;
      const start = b.startSec - Math.max(0, b.fadeInSec);
      const end = b.endSec + Math.max(0, b.fadeOutSec);
      if (timeSec < start || timeSec > end) continue;
      let envelope = 1;
      if (timeSec < b.startSec && b.fadeInSec > 1e-5) {
        envelope = applyEase((timeSec - start) / b.fadeInSec, 'smoothstep');
      } else if (timeSec > b.endSec && b.fadeOutSec > 1e-5) {
        envelope = applyEase(1 - (timeSec - b.endSec) / b.fadeOutSec, 'smoothstep');
      }
      const w = b.weight * envelope;
      if (w > 1e-4) {
        out.push({ objectId: obj.id, binding: b, effectiveWeight: round4(w) });
      }
    }
  }
  return out;
}

export interface WorldContactSurface {
  objectId: string;
  surfaceId: string;
  worldMatrix: THREE.Matrix4;
  invWorldMatrix: THREE.Matrix4;
  localY: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  walkable: boolean;
  blocking: boolean;
}

/**
 * Layer 3 Generalized Surface Lock:
 * Evaluates world-space OBB horizontal contact planes to find the highest walkable surface
 * supporting `(worldX, worldZ)` near or below `referenceY + stepUpToleranceM`.
 */
export function resolveSupportingSurfaceY(
  worldX: number,
  worldZ: number,
  referenceY: number,
  surfaces: readonly WorldContactSurface[],
  options?: {
    includeStudioFloor?: boolean;
    stepUpToleranceM?: number;
    marginM?: number;
  },
): { surfaceY: number; objectId: string | null; surfaceId: string | null } {
  const includeFloor = options?.includeStudioFloor ?? true;
  const stepUp = options?.stepUpToleranceM ?? 0.35;
  const margin = options?.marginM ?? 0.02;

  let bestY = includeFloor ? 0 : -Infinity;
  let bestObj: string | null = null;
  let bestSurface: string | null = null;

  const probe = new THREE.Vector3();
  const topPoint = new THREE.Vector3();

  for (const s of surfaces) {
    if (!s.walkable) continue;
    probe.set(worldX, referenceY, worldZ).applyMatrix4(s.invWorldMatrix);
    if (
      probe.x >= s.minX - margin &&
      probe.x <= s.maxX + margin &&
      probe.z >= s.minZ - margin &&
      probe.z <= s.maxZ + margin
    ) {
      topPoint.set(probe.x, s.localY, probe.z).applyMatrix4(s.worldMatrix);
      const surfaceWorldY = topPoint.y;
      if (surfaceWorldY <= referenceY + stepUp && surfaceWorldY > bestY) {
        bestY = surfaceWorldY;
        bestObj = s.objectId;
        bestSurface = s.surfaceId;
      }
    }
  }

  return {
    surfaceY: Number.isFinite(bestY) ? round4(bestY) : 0,
    objectId: bestObj,
    surfaceId: bestSurface,
  };
}

/**
 * Prevent a hand/effector from penetrating downwards into a blocking surface (e.g., tabletop).
 */
export function clampPointAboveBlockingSurfaces(
  point: Vec3Tuple,
  surfaces: readonly WorldContactSurface[],
  clearanceM = 0.015,
  penetrationBandM = 0.25,
): Vec3Tuple {
  const probe = new THREE.Vector3();
  const topPoint = new THREE.Vector3();
  let y = point[1];

  for (const s of surfaces) {
    if (!s.blocking) continue;
    probe.set(point[0], y, point[2]).applyMatrix4(s.invWorldMatrix);
    if (probe.x >= s.minX && probe.x <= s.maxX && probe.z >= s.minZ && probe.z <= s.maxZ) {
      topPoint.set(probe.x, s.localY, probe.z).applyMatrix4(s.worldMatrix);
      const surfY = topPoint.y;
      if (y < surfY + clearanceM && y >= surfY - penetrationBandM) {
        y = surfY + clearanceM;
      }
    }
  }
  return [point[0], round4(y), point[2]];
}

/**
 * Parse `"objectId:anchorName"` semantic anchor strings used by MCP `pose_sculpt` and Sculpt Studio.
 */
export function parseAnchorRef(ref: string): { objectId: string; anchorId: string } | null {
  const trimmed = ref.trim();
  const colonIdx = trimmed.indexOf(':');
  if (colonIdx <= 0 || colonIdx === trimmed.length - 1) return null;
  const objectId = trimmed.slice(0, colonIdx).trim();
  const anchorId = trimmed.slice(colonIdx + 1).trim();
  if (!objectId || !anchorId) return null;
  return { objectId, anchorId };
}

/**
 * Validate and parse a `.vrmscene.json` project document.
 */
export function parseSceneProjectDocument(raw: unknown): SceneProjectDocument {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Scene project must be a JSON object.');
  }
  const obj = raw as Record<string, unknown>;
  if (obj.format !== 'vrm-playground-scene') {
    throw new Error('Unrecognized scene file format (expected "vrm-playground-scene").');
  }
  if (!Array.isArray(obj.objects)) {
    throw new Error('Scene project is missing an objects array.');
  }
  const roleSet = new Set<string>(SCENE_OBJECT_ROLES);
  const formatSet = new Set<string>(SCENE_OBJECT_FORMATS);
  const sanitizedObjects = obj.objects.map((entry, idx) => {
    if (!entry || typeof entry !== 'object') {
      throw new Error(`Invalid object entry at index ${idx}.`);
    }
    const e = entry as Record<string, unknown>;
    const id = typeof e.id === 'string' && e.id.trim() ? e.id.trim() : `obj-${idx + 1}`;
    const name = typeof e.name === 'string' && e.name.trim() ? e.name.trim() : `Object ${idx + 1}`;
    const format = typeof e.format === 'string' && formatSet.has(e.format) ? (e.format as SceneObjectFormat) : 'glb';
    const role = typeof e.role === 'string' && roleSet.has(e.role) ? (e.role as SceneObjectRole) : 'prop';
    const toVec3 = (val: unknown, fallback: Vec3Tuple): Vec3Tuple =>
      Array.isArray(val) &&
      val.length === 3 &&
      val.every((n) => typeof n === 'number' && Number.isFinite(n))
        ? [val[0], val[1], val[2]]
        : fallback;

    const rawTrack = (e.track && typeof e.track === 'object'
      ? (e.track as Partial<SceneObjectAnimationTrack>)
      : {}) as Partial<SceneObjectAnimationTrack>;

    const sourceType: 'file' | 'media' | 'url' =
      e.sourceType === 'file' ||
      e.sourceType === 'media' ||
      e.sourceType === 'url'
        ? e.sourceType
        : 'file';

    return {
      id,
      name,
      sourceType,
      format,
      ...(typeof e.assetHash === 'string' ? { assetHash: e.assetHash } : {}),
      ...(typeof e.fileName === 'string' ? { fileName: e.fileName } : {}),
      ...(typeof e.sourceUrl === 'string' ? { sourceUrl: e.sourceUrl } : {}),
      role,
      visible: typeof e.visible === 'boolean' ? e.visible : true,
      locked: typeof e.locked === 'boolean' ? e.locked : role === 'environment',
      materialMode: e.materialMode === 'toon' ? ('toon' as const) : ('original' as const),
      castShadow: typeof e.castShadow === 'boolean' ? e.castShadow : true,
      receiveShadow: typeof e.receiveShadow === 'boolean' ? e.receiveShadow : true,
      hideStudioFloor: typeof e.hideStudioFloor === 'boolean' ? e.hideStudioFloor : false,
      position: toVec3(e.position, [0, 0, 0]),
      rotationDeg: toVec3(e.rotationDeg, [0, 0, 0]),
      scale: toVec3(e.scale, [1, 1, 1]),
      parent:
        e.parent && typeof e.parent === 'object' && 'type' in (e.parent as Record<string, unknown>)
          ? (e.parent as SceneObjectParentBinding)
          : ({ type: 'world' } as const),
      anchors: Array.isArray(e.anchors) ? (e.anchors as SceneObjectAnchor[]) : [],
      surfaces: Array.isArray(e.surfaces) ? (e.surfaces as SceneObjectContactSurface[]) : [],
      activeEmbeddedClip: typeof e.activeEmbeddedClip === 'string' ? e.activeEmbeddedClip : null,
      embeddedClipSpeed:
        typeof e.embeddedClipSpeed === 'number' && Number.isFinite(e.embeddedClipSpeed)
          ? e.embeddedClipSpeed
          : 1,
      embeddedClipLoop: typeof e.embeddedClipLoop === 'boolean' ? e.embeddedClipLoop : true,
      ...(typeof e.colorTint === 'string' ? { colorTint: e.colorTint } : {}),
      track: {
        transformKeyframes: Array.isArray(rawTrack.transformKeyframes)
          ? rawTrack.transformKeyframes
          : [],
        ownershipKeyframes: Array.isArray(rawTrack.ownershipKeyframes)
          ? rawTrack.ownershipKeyframes
          : [],
        reverseIkBindings: Array.isArray(rawTrack.reverseIkBindings)
          ? rawTrack.reverseIkBindings
          : [],
      },
    };
  });

  return {
    format: 'vrm-playground-scene',
    version: '1.0.0',
    savedAt: typeof obj.savedAt === 'string' ? obj.savedAt : new Date().toISOString(),
    name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : 'Untitled Scene',
    objects: sanitizedObjects,
  };
}
