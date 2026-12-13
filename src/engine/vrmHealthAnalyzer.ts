import * as THREE from 'three';
import type { VRM, VRMHumanBoneName } from '@pixiv/three-vrm';
import type {
  LoadedModelInfo,
  ModelHealthIssue,
  ModelHealthReport,
  VrmRepairPatch,
} from '../core';
import { measureRestSoleMinY } from './poseTelemetry';

const REQUIRED_HUMANOID_BONES: readonly VRMHumanBoneName[] = [
  'hips',
  'spine',
  'head',
  'leftUpperArm',
  'leftLowerArm',
  'leftHand',
  'rightUpperArm',
  'rightLowerArm',
  'rightHand',
  'leftUpperLeg',
  'leftLowerLeg',
  'leftFoot',
  'rightUpperLeg',
  'rightLowerLeg',
  'rightFoot',
];

const RECOMMENDED_OPTIONAL_BONES: readonly VRMHumanBoneName[] = [
  'neck',
  'chest',
  'leftShoulder',
  'rightShoulder',
  'leftToes',
  'rightToes',
  'leftEye',
  'rightEye',
];

const _box = new THREE.Box3();
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();

function round4(n: number): number {
  if (!Number.isFinite(n)) return 0;
  const r = Math.round(n * 10000) / 10000;
  return Object.is(r, -0) ? 0 : r;
}

function getBonePos(vrm: VRM, bone: VRMHumanBoneName, out: THREE.Vector3): boolean {
  const node =
    vrm.humanoid?.getRawBoneNode(bone) ?? vrm.humanoid?.getNormalizedBoneNode(bone) ?? null;
  if (!node) return false;
  node.getWorldPosition(out);
  return true;
}

function proposeUnitScale(heightM: number): number {
  if (!Number.isFinite(heightM) || heightM <= 1e-5) return 1;
  // Check common cm/mm/dm export mistakes first so 160m -> 0.01x and 0.016m -> 100x
  for (const factor of [0.001, 0.01, 0.1, 10, 100, 1000]) {
    const scaled = heightM * factor;
    if (scaled >= 0.9 && scaled <= 2.3) {
      return factor;
    }
  }
  return Number((1.6 / heightM).toFixed(4));
}

/**
 * Runs ground-truth diagnostics against the raw rest-pose VRM avatar without modifying it.
 */
export function analyzeVrmHealth(
  vrm: VRM,
  avatarRoot: THREE.Object3D,
  info: LoadedModelInfo,
): ModelHealthReport {
  avatarRoot.updateMatrixWorld(true);
  _box.setFromObject(avatarRoot);

  const meshMinYM = Number.isFinite(_box.min.y) ? round4(_box.min.y) : 0;
  const meshMaxYM = Number.isFinite(_box.max.y) ? round4(_box.max.y) : info.height;
  const heightM =
    Number.isFinite(meshMaxYM - meshMinYM) && meshMaxYM - meshMinYM > 1e-4
      ? round4(meshMaxYM - meshMinYM)
      : info.height;

  const soleMinYM = round4(measureRestSoleMinY(vrm, avatarRoot));

  // Measure horizontal rest origin using foot midpoint (or hips fallback)
  let originCenterXM = 0;
  let originCenterZM = 0;
  const hasLF = getBonePos(vrm, 'leftFoot', _vA);
  const hasRF = getBonePos(vrm, 'rightFoot', _vB);
  if (hasLF && hasRF) {
    originCenterXM = round4((_vA.x + _vB.x) * 0.5);
    originCenterZM = round4((_vA.z + _vB.z) * 0.5);
  } else if (getBonePos(vrm, 'hips', _vA)) {
    originCenterXM = round4(_vA.x);
    originCenterZM = round4(_vA.z);
  }

  const issues: ModelHealthIssue[] = [];
  const suggestedPatch: VrmRepairPatch = {
    offsetX: 0,
    offsetY: 0,
    offsetZ: 0,
    scale: 1,
  };

  // 1. Scale / unit check (compute first so suggested floor/origin offsets account for scale)
  const scaleOff = heightM < 0.35 || heightM > 3.5;
  if (scaleOff) {
    const proposed = proposeUnitScale(heightM);
    suggestedPatch.scale = proposed;
    issues.push({
      id: 'unit-scale',
      severity: 'error',
      title: 'Unusual scale',
      detail: `Measured height is ${heightM.toFixed(3)} m (likely cm/mm export error; ${proposed}× restores ${(heightM * proposed).toFixed(2)} m).`,
      fixable: true,
    });
  }

  const s = suggestedPatch.scale;

  // 2. Floor contact check (Y = 0)
  const soleMm = soleMinYM * 1000;
  if (soleMinYM < -0.002) {
    suggestedPatch.offsetY = round4(-soleMinYM * s);
    issues.push({
      id: 'floor-contact',
      severity: 'warning',
      title: 'Feet below floor',
      detail: `Foot soles sit ${Math.abs(soleMm).toFixed(1)} mm below Y = 0.`,
      fixable: true,
    });
  } else if (soleMinYM > 0.005) {
    suggestedPatch.offsetY = round4(-soleMinYM * s);
    issues.push({
      id: 'floor-contact',
      severity: 'warning',
      title: 'Feet floating above floor',
      detail: `Foot soles float ${soleMm.toFixed(1)} mm above Y = 0.`,
      fixable: true,
    });
  }

  // 3. Horizontal origin centering check (X = 0, Z = 0)
  const horizDistM = Math.hypot(originCenterXM, originCenterZM);
  if (horizDistM > 0.015) {
    suggestedPatch.offsetX = round4(-originCenterXM * s);
    suggestedPatch.offsetZ = round4(-originCenterZM * s);
    const xMm = Math.round(originCenterXM * 1000);
    const zMm = Math.round(originCenterZM * 1000);
    const fmt = (v: number) => `${v >= 0 ? '+' : ''}${v} mm`;
    issues.push({
      id: 'origin-offset',
      severity: 'warning',
      title: 'Off-center origin',
      detail: `Rest center is ${Math.round(horizDistM * 1000)} mm from world origin (X ${fmt(xMm)}, Z ${fmt(zMm)}).`,
      fixable: true,
    });
  }

  // 4. Humanoid rig completeness (honest diagnostic report)
  const missingRequired: string[] = [];
  for (const bone of REQUIRED_HUMANOID_BONES) {
    if (!vrm.humanoid?.getRawBoneNode(bone) && !vrm.humanoid?.getNormalizedBoneNode(bone)) {
      missingRequired.push(bone);
    }
  }
  const missingOptional: string[] = [];
  for (const bone of RECOMMENDED_OPTIONAL_BONES) {
    if (!vrm.humanoid?.getRawBoneNode(bone) && !vrm.humanoid?.getNormalizedBoneNode(bone)) {
      missingOptional.push(bone);
    }
  }

  if (missingRequired.length > 0) {
    issues.push({
      id: 'rig-bones',
      severity: 'error',
      title: 'Missing required bones',
      detail: `Humanoid rig is missing: ${missingRequired.join(', ')}.`,
      fixable: false,
    });
  } else if (missingOptional.length > 0) {
    issues.push({
      id: 'rig-bones',
      severity: 'info',
      title: 'Optional bones absent',
      detail: `Not mapped in rig: ${missingOptional.join(', ')}.`,
      fixable: false,
    });
  }

  // 5. Metadata completeness
  const hasAuthors = Boolean(info.meta?.authors && info.meta.authors.length > 0);
  const hasLicense = Boolean(
    info.meta?.licenseName || info.meta?.licenseUrl || info.meta?.otherLicenseUrl,
  );
  if (!hasAuthors || !hasLicense) {
    const missingMeta: string[] = [];
    if (!hasAuthors) missingMeta.push('author');
    if (!hasLicense) missingMeta.push('license');
    issues.push({
      id: 'metadata',
      severity: 'info',
      title: 'Incomplete VRM metadata',
      detail: `Missing ${missingMeta.join(' and ')} metadata in VRM ${info.vrmVersion}.`,
      fixable: false,
    });
  }

  const problemCount = issues.filter((i) => i.severity === 'error' || i.severity === 'warning').length;
  const fixableCount = issues.filter((i) => i.fixable).length;

  return {
    modelId: info.id,
    vrmVersion: info.vrmVersion,
    soleMinYM,
    meshMinYM,
    originCenterXM,
    originCenterZM,
    heightM,
    suggestedPatch,
    issues,
    problemCount,
    fixableCount,
  };
}
