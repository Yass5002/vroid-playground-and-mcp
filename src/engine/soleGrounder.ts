import * as THREE from 'three';
import type { VRM, VRMHumanBoneName } from '@pixiv/three-vrm';

export interface SoleVertexSample {
  mesh: THREE.SkinnedMesh;
  posAttr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute;
  vertexIndex: number;
  side: 'left' | 'right';
}

export interface SkinnedSoleGrounder {
  samples: SoleVertexSample[];
  leftCount: number;
  rightCount: number;
  restMinY: number;
  smoothedOffsetY: number;
  initialized: boolean;
}

export interface LiveSoleSample {
  minY: number;
  leftMinY: number;
  rightMinY: number;
  sampleCount: number;
}

export type RealtimeGroundMode = 'off' | 'clamp' | 'ground';

const _v = new THREE.Vector3();
const _vAnchor = new THREE.Vector3();

const LEFT_FOOT_BONES: readonly VRMHumanBoneName[] = ['leftFoot', 'leftToes'];
const RIGHT_FOOT_BONES: readonly VRMHumanBoneName[] = ['rightFoot', 'rightToes'];

function getFootBoneNodes(vrm: VRM, names: readonly VRMHumanBoneName[]): Set<THREE.Object3D> {
  const set = new Set<THREE.Object3D>();
  for (const name of names) {
    const raw = vrm.humanoid?.getRawBoneNode(name);
    const norm = vrm.humanoid?.getNormalizedBoneNode(name);
    if (raw) set.add(raw);
    if (norm) set.add(norm);
  }
  return set;
}

/**
 * Builds a fast CPU real-time sole contact hull directly from the VRM's actual
 * rendered SkinnedMesh vertices (Crocs, sneakers, boots, heels, bare feet).
 *
 * Uses an 8×8 XZ grid over each foot's bottom vertices so the sample set always
 * covers the extreme heel, arch, ball, outer/inner rim, and toe tip (~32–64 verts/foot,
 * < 0.05 ms/frame to evaluate live via `SkinnedMesh.applyBoneTransform`).
 */
export function createSkinnedSoleGrounder(
  vrm: VRM,
  avatarRoot: THREE.Object3D,
): SkinnedSoleGrounder {
  avatarRoot.updateMatrixWorld(true);
  const leftNodes = getFootBoneNodes(vrm, LEFT_FOOT_BONES);
  const rightNodes = getFootBoneNodes(vrm, RIGHT_FOOT_BONES);

  const footPositions: Array<{ side: 'left' | 'right'; pos: THREE.Vector3 }> = [];
  for (const name of LEFT_FOOT_BONES) {
    const node = vrm.humanoid?.getRawBoneNode(name) ?? vrm.humanoid?.getNormalizedBoneNode(name);
    if (node) {
      node.getWorldPosition(_vAnchor);
      footPositions.push({ side: 'left', pos: _vAnchor.clone() });
    }
  }
  for (const name of RIGHT_FOOT_BONES) {
    const node = vrm.humanoid?.getRawBoneNode(name) ?? vrm.humanoid?.getNormalizedBoneNode(name);
    if (node) {
      node.getWorldPosition(_vAnchor);
      footPositions.push({ side: 'right', pos: _vAnchor.clone() });
    }
  }

  let footMaxRestY = -Infinity;
  for (const fp of footPositions) {
    if (fp.pos.y > footMaxRestY) footMaxRestY = fp.pos.y;
  }

  type Candidate = {
    mesh: THREE.SkinnedMesh;
    posAttr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute;
    vertexIndex: number;
    side: 'left' | 'right';
    x: number;
    y: number;
    z: number;
  };
  const leftCandidates: Candidate[] = [];
  const rightCandidates: Candidate[] = [];
  const leftSpatialFallback: Candidate[] = [];
  const rightSpatialFallback: Candidate[] = [];
  const lFootAnchor = footPositions.find((f) => f.side === 'left')?.pos ?? null;
  const rFootAnchor = footPositions.find((f) => f.side === 'right')?.pos ?? null;
  let restMinY = Infinity;

  vrm.scene.traverse((obj) => {
    const skinned = obj as THREE.SkinnedMesh;
    if (!skinned.isSkinnedMesh || !skinned.geometry || !skinned.skeleton) return;

    const posAttr = skinned.geometry.getAttribute('position');
    const skinIdxAttr = skinned.geometry.getAttribute('skinIndex');
    const skinWtAttr = skinned.geometry.getAttribute('skinWeight');
    if (!posAttr || !skinIdxAttr || !skinWtAttr || posAttr.count === 0) return;

    const bones = skinned.skeleton.bones;
    const boneSide = new Array<'left' | 'right' | null>(bones.length).fill(null);
    let hasAnyFootBone = false;
    for (let i = 0; i < bones.length; i++) {
      if (leftNodes.has(bones[i])) {
        boneSide[i] = 'left';
        hasAnyFootBone = true;
      } else if (rightNodes.has(bones[i])) {
        boneSide[i] = 'right';
        hasAnyFootBone = true;
      }
    }
    if (!hasAnyFootBone) return;

    const maxRestBandY = Number.isFinite(footMaxRestY) ? footMaxRestY + 0.035 : 0.2;

    for (let vi = 0; vi < posAttr.count; vi++) {
      let lw = 0;
      let rw = 0;
      for (let slot = 0; slot < 4; slot++) {
        const w =
          slot === 0
            ? skinWtAttr.getX(vi)
            : slot === 1
              ? skinWtAttr.getY(vi)
              : slot === 2
                ? skinWtAttr.getZ(vi)
                : skinWtAttr.getW(vi);
        if (w <= 0.001) continue;
        const bi =
          slot === 0
            ? skinIdxAttr.getX(vi)
            : slot === 1
              ? skinIdxAttr.getY(vi)
              : slot === 2
                ? skinIdxAttr.getZ(vi)
                : skinIdxAttr.getW(vi);
        const s = boneSide[bi];
        if (s === 'left') lw += w;
        else if (s === 'right') rw += w;
      }
      const isWeightedFoot = lw >= 0.25 || rw >= 0.25;
      _v.fromBufferAttribute(posAttr, vi);
      skinned.applyBoneTransform(vi, _v);
      _v.applyMatrix4(skinned.matrixWorld);
      if (_v.y > maxRestBandY) continue;

      if (isWeightedFoot) {
        if (_v.y < restMinY) restMinY = _v.y;
        const side: 'left' | 'right' = lw >= rw ? 'left' : 'right';
        const cand: Candidate = {
          mesh: skinned,
          posAttr,
          vertexIndex: vi,
          side,
          x: _v.x,
          y: _v.y,
          z: _v.z,
        };
        if (side === 'left') leftCandidates.push(cand);
        else rightCandidates.push(cand);
      } else if (lFootAnchor && rFootAnchor) {
        const dl = Math.hypot(_v.x - lFootAnchor.x, _v.z - lFootAnchor.z);
        const dr = Math.hypot(_v.x - rFootAnchor.x, _v.z - rFootAnchor.z);
        if (Math.min(dl, dr) < 0.2) {
          const side: 'left' | 'right' = dl <= dr ? 'left' : 'right';
          const cand: Candidate = {
            mesh: skinned,
            posAttr,
            vertexIndex: vi,
            side,
            x: _v.x,
            y: _v.y,
            z: _v.z,
          };
          if (side === 'left') leftSpatialFallback.push(cand);
          else rightSpatialFallback.push(cand);
        }
      }
    }
  });

  const selectExtremeHull = (cands: Candidate[], gridN = 8): SoleVertexSample[] => {
    if (cands.length === 0) return [];
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    let localMinY = Infinity;
    for (let i = 0; i < cands.length; i++) {
      const c = cands[i];
      if (c.x < minX) minX = c.x;
      if (c.x > maxX) maxX = c.x;
      if (c.z < minZ) minZ = c.z;
      if (c.z > maxZ) maxZ = c.z;
      if (c.y < localMinY) localMinY = c.y;
    }

    // Keep vertices within 7 cm of the foot's bottom so ankle cuffs/pants hems are excluded
    const yCutoff = localMinY + 0.07;
    const spanX = Math.max(1e-4, maxX - minX);
    const spanZ = Math.max(1e-4, maxZ - minZ);
    const best = new Map<number, Candidate>();

    for (let i = 0; i < cands.length; i++) {
      const c = cands[i];
      if (c.y > yCutoff) continue;
      const gx = Math.min(gridN - 1, Math.max(0, Math.floor(((c.x - minX) / spanX) * gridN)));
      const gz = Math.min(gridN - 1, Math.max(0, Math.floor(((c.z - minZ) / spanZ) * gridN)));
      const key = gx * gridN + gz;
      const cur = best.get(key);
      if (!cur || c.y < cur.y) best.set(key, c);
    }

    const out: SoleVertexSample[] = [];
    for (const c of best.values()) {
      out.push({
        mesh: c.mesh,
        posAttr: c.posAttr,
        vertexIndex: c.vertexIndex,
        side: c.side,
      });
    }
    return out;
  };

  const finalLeft = leftCandidates.length > 0 ? leftCandidates : leftSpatialFallback;
  const finalRight = rightCandidates.length > 0 ? rightCandidates : rightSpatialFallback;
  if (!Number.isFinite(restMinY)) {
    for (const c of finalLeft) if (c.y < restMinY) restMinY = c.y;
    for (const c of finalRight) if (c.y < restMinY) restMinY = c.y;
  }

  const leftSamples = selectExtremeHull(finalLeft);
  const rightSamples = selectExtremeHull(finalRight);

  return {
    samples: [...leftSamples, ...rightSamples],
    leftCount: leftSamples.length,
    rightCount: rightSamples.length,
    restMinY: Number.isFinite(restMinY) ? restMinY : 0,
    smoothedOffsetY: 0,
    initialized: false,
  };
}

/**
 * Evaluates exact world-space lowest sole Y across the live posed/animated avatar.
 * Caller MUST ensure `vrm.scene.position.y === 0` before calling so Three.js
 * `AttachedBindMode` `bindMatrix` vs `matrixWorld` can never create feedback oscillation!
 */
export function sampleLiveSoleMinY(grounder: SkinnedSoleGrounder): LiveSoleSample {
  let leftMinY = Infinity;
  let rightMinY = Infinity;
  const list = grounder.samples;

  for (let i = 0; i < list.length; i++) {
    const s = list[i];
    if (!s.mesh.visible) continue;
    _v.fromBufferAttribute(s.posAttr, s.vertexIndex);
    s.mesh.applyBoneTransform(s.vertexIndex, _v);
    _v.applyMatrix4(s.mesh.matrixWorld);
    if (s.side === 'left') {
      if (_v.y < leftMinY) leftMinY = _v.y;
    } else if (_v.y < rightMinY) {
      rightMinY = _v.y;
    }
  }

  const minY = Math.min(leftMinY, rightMinY);
  return {
    minY: Number.isFinite(minY) ? minY : 0,
    leftMinY: Number.isFinite(leftMinY) ? leftMinY : 0,
    rightMinY: Number.isFinite(rightMinY) ? rightMinY : 0,
    sampleCount: list.length,
  };
}

export function resetSoleGrounderSmoothing(grounder: SkinnedSoleGrounder | null): void {
  if (!grounder) return;
  grounder.smoothedOffsetY = 0;
  grounder.initialized = false;
}

/**
 * Maximum downward pull (meters) allowed in real-time skinned-sole grounding.
 * Fixes shoe/Crocs/heel/ankle-tilt gaps (0–8 cm) while guaranteeing a jump or handstand
 * can NEVER be slammed through the floor even if posture metadata is missing.
 */
const MAX_PULL_DOWN_M = 0.08;

/**
 * Applies vibration-free real-time skinned-sole floor contact onto `vrm.scene.position.y`.
 *
 * Key stability guarantees:
 *  1. Always measures raw sole height at `vrm.scene.position.y = 0` (eliminates
 *     `SkinnedMesh` `bindMatrix` / `matrixWorld` 2×Δy feedback oscillation).
 *  2. Caps downward pull to 8 cm and uses a smoothstep airborne/floor-work fade so
 *     jumps, kicks, and handstands are never slammed into the floor.
 *  3. Respects manual `footOffsetM` (mm slider) and applies `dt`-adaptive exponential
 *     smoothing during playback while snapping cleanly on pause/scrub/screenshots.
 */
export function applyRealtimeSoleGrounding(
  vrm: VRM,
  avatarRoot: THREE.Object3D,
  grounder: SkinnedSoleGrounder | null,
  mode: RealtimeGroundMode,
  options?: {
    allowAirborneLift?: boolean;
    footOffsetM?: number;
    dtSec?: number;
    smooth?: boolean;
  },
): number {
  if (!grounder || grounder.samples.length === 0 || mode === 'off') {
    resetSoleGrounderSmoothing(grounder);
    if (Math.abs(vrm.scene.position.y) > 1e-6) {
      vrm.scene.position.y = 0;
      vrm.scene.updateMatrixWorld(true);
    }
    return 0;
  }

  // 1. Measure strictly at y = 0 to avoid ANY AttachedBindMode / DetachedBindMode feedback loop!
  const prevY = vrm.scene.position.y;
  if (Math.abs(prevY) > 1e-6) {
    vrm.scene.position.y = 0;
  }
  avatarRoot.updateMatrixWorld(true);
  const scaleY = Math.max(1e-4, avatarRoot.scale.y);
  const live = sampleLiveSoleMinY(grounder);
  const footOffsetM = options?.footOffsetM ?? 0;
  const rawRelY = live.minY - avatarRoot.position.y - footOffsetM;

  // 2. Compute continuous target world offset (bounded + smooth airborne/floor-work fade!)
  let targetWorldOffsetY = 0;
  if (mode === 'clamp') {
    targetWorldOffsetY = rawRelY < -0.001 ? -rawRelY : 0;
  } else if (rawRelY < 0) {
    // Always lift sinking shoes cleanly flush to y = 0
    targetWorldOffsetY = -rawRelY;
  } else if (rawRelY <= MAX_PULL_DOWN_M) {
    let groundWeight = 1;
    if (options?.allowAirborneLift && rawRelY > 0.03) {
      const u = Math.min(1, (rawRelY - 0.03) / 0.05);
      groundWeight = 1 - u * u * (3 - 2 * u); // smoothstep 1.0 at 3cm -> 0.0 at 8cm
    }
    targetWorldOffsetY = -rawRelY * groundWeight;
  } else {
    // Above 8 cm (jump, levitation, handstand): leave freely in the air!
    targetWorldOffsetY = 0;
  }

  // 3. Exponential temporal damping during playback (prevents 60Hz vertical buzzing!)
  let nextWorldOffsetY = targetWorldOffsetY;
  const useSmooth = Boolean(options?.smooth && grounder.initialized);
  if (useSmooth) {
    const dt = Math.max(0.001, Math.min(0.1, options?.dtSec ?? 1 / 60));
    const tau = 0.085; // ~85ms smooth response: steady head/hips/springBones, still hugs the floor
    const alpha = 1 - Math.exp(-dt / tau);
    const diff = targetWorldOffsetY - grounder.smoothedOffsetY;
    // Deadband tiny < 1.5mm noise completely so idle poses stay stone-steady
    if (Math.abs(diff) > 0.0015) {
      nextWorldOffsetY = grounder.smoothedOffsetY + diff * alpha;
    } else {
      nextWorldOffsetY = grounder.smoothedOffsetY;
    }
    // Safety floor guard: never let a shoe sink > 2mm below the floor while smoothing
    if (rawRelY + nextWorldOffsetY < -0.002) {
      nextWorldOffsetY = -rawRelY;
    }
  }

  grounder.smoothedOffsetY = nextWorldOffsetY;
  grounder.initialized = true;

  const nextLocalY = nextWorldOffsetY / scaleY;
  vrm.scene.position.y = nextLocalY;
  if (Math.abs(nextLocalY - prevY) > 1e-6 || Math.abs(nextLocalY) > 1e-6) {
    vrm.scene.updateMatrixWorld(true);
  }
  return nextWorldOffsetY;
}
