import * as THREE from 'three';
import { enforceQuaternionContinuity } from './postProcess';
import type {
  ActiveHandPresetId,
  ExpressionTrackWindow,
  FaceConfig,
  HandPoseWindow,
  HandsConfig,
  PoseTweakEase,
  VrmHumanBoneName,
} from './types';

const DEG2RAD = Math.PI / 180;
const IDENTITY_QUAT = new THREE.Quaternion(0, 0, 0, 1);

export const LEFT_FINGER_BONES: readonly VrmHumanBoneName[] = [
  'leftThumbMetacarpal',
  'leftThumbProximal',
  'leftThumbDistal',
  'leftIndexProximal',
  'leftIndexIntermediate',
  'leftIndexDistal',
  'leftMiddleProximal',
  'leftMiddleIntermediate',
  'leftMiddleDistal',
  'leftRingProximal',
  'leftRingIntermediate',
  'leftRingDistal',
  'leftLittleProximal',
  'leftLittleIntermediate',
  'leftLittleDistal',
] as const;

export const RIGHT_FINGER_BONES: readonly VrmHumanBoneName[] = [
  'rightThumbMetacarpal',
  'rightThumbProximal',
  'rightThumbDistal',
  'rightIndexProximal',
  'rightIndexIntermediate',
  'rightIndexDistal',
  'rightMiddleProximal',
  'rightMiddleIntermediate',
  'rightMiddleDistal',
  'rightRingProximal',
  'rightRingIntermediate',
  'rightRingDistal',
  'rightLittleProximal',
  'rightLittleIntermediate',
  'rightLittleDistal',
] as const;

type LeftFingerSuffix =
  | 'ThumbMetacarpal'
  | 'ThumbProximal'
  | 'ThumbDistal'
  | 'IndexProximal'
  | 'IndexIntermediate'
  | 'IndexDistal'
  | 'MiddleProximal'
  | 'MiddleIntermediate'
  | 'MiddleDistal'
  | 'RingProximal'
  | 'RingIntermediate'
  | 'RingDistal'
  | 'LittleProximal'
  | 'LittleIntermediate'
  | 'LittleDistal';

const FINGER_SUFFIXES: readonly LeftFingerSuffix[] = [
  'ThumbMetacarpal',
  'ThumbProximal',
  'ThumbDistal',
  'IndexProximal',
  'IndexIntermediate',
  'IndexDistal',
  'MiddleProximal',
  'MiddleIntermediate',
  'MiddleDistal',
  'RingProximal',
  'RingIntermediate',
  'RingDistal',
  'LittleProximal',
  'LittleIntermediate',
  'LittleDistal',
];

/**
 * Canonical VRM 1.0 normalized T-pose Euler XYZ angles (degrees) for the LEFT hand.
 * In VRM 1.0 T-pose, left arm extends along +X, palm faces -Y, thumb points +Z.
 * Right-hand rule: negative Z curls fingers downward toward palm (-Y);
 * negative Y splays fingers forward (+Z), positive Y splays backward (-Z).
 * Right hand automatically mirrors across the YZ plane: (rx, ry, rz) -> (rx, -ry, -rz).
 */
const LEFT_HAND_PRESET_EULERS: Record<
  ActiveHandPresetId,
  Record<LeftFingerSuffix, [number, number, number]>
> = {
  relaxed: {
    ThumbMetacarpal: [10, 12, -10],
    ThumbProximal: [6, 10, -8],
    ThumbDistal: [4, 8, -6],
    IndexProximal: [0, -4, -18],
    IndexIntermediate: [0, 0, -24],
    IndexDistal: [0, 0, -14],
    MiddleProximal: [0, 0, -22],
    MiddleIntermediate: [0, 0, -28],
    MiddleDistal: [0, 0, -16],
    RingProximal: [0, 3, -26],
    RingIntermediate: [0, 0, -32],
    RingDistal: [0, 0, -18],
    LittleProximal: [0, 6, -30],
    LittleIntermediate: [0, 0, -36],
    LittleDistal: [0, 0, -20],
  },
  open: {
    ThumbMetacarpal: [2, -16, -2],
    ThumbProximal: [0, -8, 0],
    ThumbDistal: [0, -4, 0],
    IndexProximal: [0, -12, -3],
    IndexIntermediate: [0, 0, -4],
    IndexDistal: [0, 0, -2],
    MiddleProximal: [0, -2, -2],
    MiddleIntermediate: [0, 0, -3],
    MiddleDistal: [0, 0, -2],
    RingProximal: [0, 7, -3],
    RingIntermediate: [0, 0, -4],
    RingDistal: [0, 0, -2],
    LittleProximal: [0, 15, -4],
    LittleIntermediate: [0, 0, -5],
    LittleDistal: [0, 0, -3],
  },
  fist: {
    ThumbMetacarpal: [28, 32, -16],
    ThumbProximal: [18, 28, -14],
    ThumbDistal: [12, 24, -12],
    IndexProximal: [0, -2, -76],
    IndexIntermediate: [0, 0, -88],
    IndexDistal: [0, 0, -58],
    MiddleProximal: [0, 0, -80],
    MiddleIntermediate: [0, 0, -92],
    MiddleDistal: [0, 0, -60],
    RingProximal: [0, 2, -82],
    RingIntermediate: [0, 0, -94],
    RingDistal: [0, 0, -60],
    LittleProximal: [0, 4, -84],
    LittleIntermediate: [0, 0, -94],
    LittleDistal: [0, 0, -60],
  },
  point: {
    ThumbMetacarpal: [24, 30, -14],
    ThumbProximal: [14, 24, -12],
    ThumbDistal: [10, 20, -10],
    IndexProximal: [0, -3, -4],
    IndexIntermediate: [0, 0, -6],
    IndexDistal: [0, 0, -4],
    MiddleProximal: [0, 0, -78],
    MiddleIntermediate: [0, 0, -90],
    MiddleDistal: [0, 0, -56],
    RingProximal: [0, 2, -82],
    RingIntermediate: [0, 0, -92],
    RingDistal: [0, 0, -58],
    LittleProximal: [0, 4, -84],
    LittleIntermediate: [0, 0, -92],
    LittleDistal: [0, 0, -58],
  },
  peace: {
    ThumbMetacarpal: [26, 32, -16],
    ThumbProximal: [16, 26, -12],
    ThumbDistal: [10, 22, -10],
    IndexProximal: [0, -12, -4],
    IndexIntermediate: [0, 0, -5],
    IndexDistal: [0, 0, -3],
    MiddleProximal: [0, 10, -4],
    MiddleIntermediate: [0, 0, -5],
    MiddleDistal: [0, 0, -3],
    RingProximal: [0, 4, -80],
    RingIntermediate: [0, 0, -92],
    RingDistal: [0, 0, -58],
    LittleProximal: [0, 6, -84],
    LittleIntermediate: [0, 0, -92],
    LittleDistal: [0, 0, -58],
  },
  pinch: {
    ThumbMetacarpal: [24, 26, -14],
    ThumbProximal: [14, 18, -10],
    ThumbDistal: [8, 12, -8],
    IndexProximal: [0, -6, -42],
    IndexIntermediate: [0, 0, -52],
    IndexDistal: [0, 0, -36],
    MiddleProximal: [0, 2, -24],
    MiddleIntermediate: [0, 0, -28],
    MiddleDistal: [0, 0, -16],
    RingProximal: [0, 4, -30],
    RingIntermediate: [0, 0, -34],
    RingDistal: [0, 0, -20],
    LittleProximal: [0, 6, -34],
    LittleIntermediate: [0, 0, -38],
    LittleDistal: [0, 0, -22],
  },
  heart: {
    // Half-heart C-shape: upper four fingers arch up then curve down smoothly to meet
    // at the top cleft, while the abducted thumb drops cleanly downward into the lower V.
    ThumbMetacarpal: [10, 2, -46],
    ThumbProximal: [0, 4, -22],
    ThumbDistal: [0, 0, -14],
    IndexProximal: [0, -2, -20],
    IndexIntermediate: [0, 0, -46],
    IndexDistal: [0, 0, -44],
    MiddleProximal: [0, 0, -22],
    MiddleIntermediate: [0, 0, -48],
    MiddleDistal: [0, 0, -46],
    RingProximal: [0, 2, -24],
    RingIntermediate: [0, 0, -50],
    RingDistal: [0, 0, -48],
    LittleProximal: [0, 4, -26],
    LittleIntermediate: [0, 0, -52],
    LittleDistal: [0, 0, -50],
  },
};

function getPresetBoneQuat(
  side: 'left' | 'right',
  suffix: LeftFingerSuffix,
  preset: ActiveHandPresetId,
  strength: number,
  out = new THREE.Quaternion(),
): THREE.Quaternion {
  const [rx, ry, rz] = LEFT_HAND_PRESET_EULERS[preset][suffix];
  const s = Math.max(0, Math.min(1, strength));
  const euler = new THREE.Euler(
    rx * s * DEG2RAD,
    (side === 'left' ? ry : -ry) * s * DEG2RAD,
    (side === 'left' ? rz : -rz) * s * DEG2RAD,
    'XYZ',
  );
  out.setFromEuler(euler).normalize();
  if (out.w < 0) out.set(-out.x, -out.y, -out.z, -out.w);
  return out;
}

/**
 * Returns canonical VRM 1.0 local Euler XYZ angles (degrees) for all 15 finger bones
 * of the requested hand preset.
 */
export function getHandPresetCanonicalEulers(
  side: 'left' | 'right' | 'both',
  preset: ActiveHandPresetId,
  strength = 1,
): Partial<Record<VrmHumanBoneName, [number, number, number]>> {
  const s = Math.max(0, Math.min(1, strength));
  const out: Partial<Record<VrmHumanBoneName, [number, number, number]>> = {};
  const sides: Array<'left' | 'right'> = side === 'both' ? ['left', 'right'] : [side];
  for (const curSide of sides) {
    for (const suffix of FINGER_SUFFIXES) {
      const [rx, ry, rz] = LEFT_HAND_PRESET_EULERS[preset][suffix];
      const boneName = `${curSide}${suffix}` as VrmHumanBoneName;
      out[boneName] = [
        Math.round(rx * s * 10) / 10,
        Math.round((curSide === 'left' ? ry : -ry) * s * 10) / 10,
        Math.round((curSide === 'left' ? rz : -rz) * s * 10) / 10,
      ];
    }
  }
  return out;
}

function applyEase(u: number, ease: PoseTweakEase): number {
  const c = Math.max(0, Math.min(1, u));
  if (ease === 'linear') return c;
  if (ease === 'easeInOut') return 0.5 - 0.5 * Math.cos(Math.PI * c);
  return c * c * (3 - 2 * c);
}

function evaluateWindowWeight(
  t: number,
  startSec: number,
  endSec: number,
  fadeInSec: number,
  fadeOutSec: number,
  ease: PoseTweakEase,
): number {
  const start = Math.min(startSec, endSec);
  const end = Math.max(startSec, endSec);
  const span = end - start;
  if (span <= 1e-6) return 0;
  if (t < start - 1e-6 || t > end + 1e-6) return 0;

  let fi = Math.max(0, fadeInSec);
  let fo = Math.max(0, fadeOutSec);
  if (fi + fo > span) {
    const scale = span / (fi + fo);
    fi *= scale;
    fo *= scale;
  }

  let wIn = 1;
  if (fi > 1e-6) {
    if (t <= start) return 0;
    if (t < start + fi) wIn = applyEase((t - start) / fi, ease);
  }
  let wOut = 1;
  if (fo > 1e-6) {
    if (t >= end) return 0;
    if (t > end - fo) wOut = applyEase((end - t) / fo, ease);
  }
  return Math.max(0, Math.min(1, Math.min(wIn, wOut)));
}

/**
 * Applies base hand presets and time-windowed hand pose switches onto dense per-bone
 * quaternion arrays, creating missing finger bone tracks when requested.
 * Returns the list of newly created finger bone names.
 */
export function applyHandSynthesisToTracks(
  times: Float32Array,
  boneRotations: Map<VrmHumanBoneName, Float32Array>,
  hands: HandsConfig,
): VrmHumanBoneName[] {
  const frameCount = times.length;
  if (frameCount === 0) return [];

  const enabledWindows = hands.windows.filter((w) => w.enabled);
  const needsLeft =
    hands.leftPreset !== 'original' ||
    enabledWindows.some((w) => w.hand === 'left' || w.hand === 'both');
  const needsRight =
    hands.rightPreset !== 'original' ||
    enabledWindows.some((w) => w.hand === 'right' || w.hand === 'both');

  if (!needsLeft && !needsRight) return [];

  const createdBones: VrmHumanBoneName[] = [];
  const qTarget = new THREE.Quaternion();
  const qCur = new THREE.Quaternion();

  const processSide = (side: 'left' | 'right') => {
    const basePreset = side === 'left' ? hands.leftPreset : hands.rightPreset;
    const sideWindows = enabledWindows.filter((w) => w.hand === side || w.hand === 'both');
    if (basePreset === 'original' && sideWindows.length === 0) return;

    const handBone: VrmHumanBoneName = side === 'left' ? 'leftHand' : 'rightHand';
    if (!boneRotations.has(handBone)) return;

    for (const suffix of FINGER_SUFFIXES) {
      const boneName = `${side}${suffix}` as VrmHumanBoneName;
      const existed = boneRotations.has(boneName);

      // Skip existing finger bones for base preset if overrideExisting is false; explicit windows always apply
      const applyBase =
        basePreset !== 'original' && (!existed || hands.overrideExisting);
      const applyWindows = sideWindows.length > 0;

      if (!applyBase && !applyWindows) continue;

      let quats = boneRotations.get(boneName);
      if (!quats) {
        quats = new Float32Array(frameCount * 4);
        for (let f = 0; f < frameCount; f++) {
          quats[f * 4 + 3] = 1;
        }
        boneRotations.set(boneName, quats);
        createdBones.push(boneName);
      }

      if (applyBase) {
        getPresetBoneQuat(side, suffix, basePreset, hands.strength, qTarget);
        for (let f = 0; f < frameCount; f++) {
          const o = f * 4;
          if (!existed || hands.overrideExisting) {
            quats[o] = qTarget.x;
            quats[o + 1] = qTarget.y;
            quats[o + 2] = qTarget.z;
            quats[o + 3] = qTarget.w;
          }
        }
      }

      for (const win of sideWindows) {
        getPresetBoneQuat(side, suffix, win.preset, win.strength, qTarget);
        for (let f = 0; f < frameCount; f++) {
          const w = evaluateWindowWeight(
            times[f],
            win.startSec,
            win.endSec,
            win.fadeInSec,
            win.fadeOutSec,
            win.ease,
          );
          if (w <= 1e-4) continue;
          const o = f * 4;
          qCur.set(quats[o], quats[o + 1], quats[o + 2], quats[o + 3]).normalize();
          if (qCur.dot(qTarget) < 0) {
            qCur.set(-qCur.x, -qCur.y, -qCur.z, -qCur.w);
          }
          qCur.slerp(qTarget, w).normalize();
          quats[o] = qCur.x;
          quats[o + 1] = qCur.y;
          quats[o + 2] = qCur.z;
          quats[o + 3] = qCur.w;
        }
      }

      enforceQuaternionContinuity(quats, frameCount);
    }
  };

  if (needsLeft) processSide('left');
  if (needsRight) processSide('right');

  void IDENTITY_QUAT;
  return createdBones;
}

function hashSeed(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function nextDeterministicRand(state: { s: number }): number {
  state.s = (Math.imul(state.s, 1664525) + 1013904223) >>> 0;
  return state.s / 0xffffffff;
}

/**
 * Generates deterministic auto-blink and merges user-defined facial expression windows
 * with any preserved source expression tracks on the dense timeline `times`.
 */
export function synthesizeFaceExpressions(
  times: Float32Array,
  sourceExpressions: Map<string, Float32Array>,
  face: FaceConfig,
  seedKey: string,
): Map<string, Float32Array> {
  const frameCount = times.length;
  const out = new Map<string, Float32Array>();

  // Copy preserved source expressions first
  for (const [name, vals] of sourceExpressions.entries()) {
    if (vals.length === frameCount) {
      out.set(name, vals.slice());
    }
  }

  if (frameCount < 2) return out;
  const duration = times[frameCount - 1];

  // Deterministic Auto-Blink
  if (face.autoBlink && duration >= 0.4) {
    const interval = Math.max(0.8, face.blinkIntervalSec);
    const blinkDur = Math.max(0.06, Math.min(0.45, face.blinkDurationSec));
    const closeFrac = 0.36; // fast close, slightly gentler open
    const rng = { s: hashSeed(`${seedKey}:${duration.toFixed(2)}`) || 1337 };

    const blinkCenters: number[] = [];
    // Start first blink slightly after t=0 to avoid seam pops
    let cursor = Math.min(duration * 0.45, Math.max(0.45, interval * (0.35 + 0.4 * nextDeterministicRand(rng))));
    while (cursor < duration - Math.max(0.3, blinkDur)) {
      blinkCenters.push(cursor);
      // 18% chance of a natural quick double-blink if room permits
      if (nextDeterministicRand(rng) < 0.18 && cursor + blinkDur * 2.4 < duration - 0.35) {
        blinkCenters.push(cursor + blinkDur * 1.9);
      }
      const jitter = 0.78 + 0.44 * nextDeterministicRand(rng);
      cursor += interval * jitter;
    }

    if (blinkCenters.length > 0) {
      let blinkArr = out.get('blink');
      if (!blinkArr) {
        blinkArr = new Float32Array(frameCount);
        out.set('blink', blinkArr);
      }

      const halfClose = blinkDur * closeFrac;
      const halfOpen = blinkDur * (1 - closeFrac);

      for (let f = 0; f < frameCount; f++) {
        const t = times[f];
        let wBlink = 0;
        for (let b = 0; b < blinkCenters.length; b++) {
          const center = blinkCenters[b];
          const dt = t - center;
          if (dt < -halfClose || dt > halfOpen) continue;
          let u: number;
          if (dt <= 0) {
            u = 1 - Math.abs(dt) / Math.max(1e-4, halfClose);
          } else {
            u = 1 - dt / Math.max(1e-4, halfOpen);
          }
          const smooth = u * u * (3 - 2 * u);
          if (smooth > wBlink) wBlink = smooth;
        }
        if (wBlink > blinkArr[f]) {
          blinkArr[f] = Math.min(1, wBlink);
        }
      }
    }
  }

  // Windowed facial expression tracks
  for (const win of face.expressions) {
    if (!win.enabled || win.peakWeight <= 1e-4) continue;
    let arr = out.get(win.expression);
    if (!arr) {
      arr = new Float32Array(frameCount);
      out.set(win.expression, arr);
    }
    for (let f = 0; f < frameCount; f++) {
      const env = evaluateWindowWeight(
        times[f],
        win.startSec,
        win.endSec,
        win.fadeInSec,
        win.fadeOutSec,
        win.ease,
      );
      if (env <= 1e-5) continue;
      const val = Math.max(0, Math.min(1, env * win.peakWeight));
      if (val > arr[f]) {
        arr[f] = val;
      }
    }
  }

  return out;
}

export type { HandPoseWindow, ExpressionTrackWindow };
