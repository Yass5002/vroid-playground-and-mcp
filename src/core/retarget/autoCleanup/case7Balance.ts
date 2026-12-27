/**
 * Case 7: Dynamic Zero-Moment Point (ZMP) Balance & Ballistic Jump Arcs.
 *
 * Implements:
 *  - Savitzky & Golay (1964) exact 7-point polynomial smoothing differentiation (1st & 2nd
 *    derivatives) so finite-difference noise never explodes accelerations at 30–60 fps
 *    (Winter 2009, Ch. 3 *Biomechanics and Motor Control of Human Movement*).
 *  - True multi-point oriented foot contact hull support polygon (not single ankle dots).
 *  - Newton-Euler multi-segment dynamic ZMP (Tak & Ko 2005 ACM TOG; Vukobratović & Borovac 2004).
 *  - Runs BEFORE Case 2 (Anti-Skate) with smooth Gaussian-filtered shifts and smooth speed
 *    fade-out so planted feet stay locked cleanly without sliding or buzzing.
 */
import type {
  AutoCleanupCaseIssue,
  AutoCleanupCaseReport,
  RetargetedBoneNode,
  TargetVrmRetargetHints,
  VrmHumanBoneName,
} from '../types';
import type { FloorPostureAnalysis } from './case1FloorContact';
import {
  collectGroundedFootHullXZ,
  createCleanupFkRig,
  evaluateCleanupFkFrame,
  round,
} from './skeletonFk';

const ALGORITHM =
  'Savitzky-Golay (1964) Smooth Derivatives; Tak & Ko (2005) ACM TOG Multi-Body Dynamic ZMP; Vukobratović & Borovac (2004); Winter (2009); Newtonian Ballistics (g = 9.81 m/s²)';
const LICENSE = 'Published academic papers & classical mechanics (unencumbered)';
const CAVEAT =
  'Dynamic ZMP stabilizes slow/static stance imbalance using smooth root shifts before foot locking; dynamic dance/athletic momentum smoothly fades out so choreography is never distorted.';

const WINTER_SEGMENTS: ReadonlyArray<{
  bone: VrmHumanBoneName;
  childBone: VrmHumanBoneName | null;
  mass: number;
}> = [
  { bone: 'hips', childBone: 'spine', mass: 0.142 },
  { bone: 'spine', childBone: 'chest', mass: 0.155 },
  { bone: 'chest', childBone: 'neck', mass: 0.200 },
  { bone: 'head', childBone: null, mass: 0.081 },
  { bone: 'leftUpperArm', childBone: 'leftLowerArm', mass: 0.028 },
  { bone: 'leftLowerArm', childBone: 'leftHand', mass: 0.016 },
  { bone: 'leftHand', childBone: null, mass: 0.006 },
  { bone: 'rightUpperArm', childBone: 'rightLowerArm', mass: 0.028 },
  { bone: 'rightLowerArm', childBone: 'rightHand', mass: 0.016 },
  { bone: 'rightHand', childBone: null, mass: 0.006 },
  { bone: 'leftUpperLeg', childBone: 'leftLowerLeg', mass: 0.100 },
  { bone: 'leftLowerLeg', childBone: 'leftFoot', mass: 0.0465 },
  { bone: 'leftFoot', childBone: 'leftToes', mass: 0.0145 },
  { bone: 'rightUpperLeg', childBone: 'rightLowerLeg', mass: 0.100 },
  { bone: 'rightLowerLeg', childBone: 'rightFoot', mass: 0.0465 },
  { bone: 'rightFoot', childBone: 'rightToes', mass: 0.0145 },
];

// Exact Savitzky-Golay 7-point quadratic smoothing derivative weights
const SG7_D1 = [-3, -2, -1, 0, 1, 2, 3];
const SG7_D1_DENOM = 28;
const SG7_D2 = [5, 0, -3, -4, -3, 0, 5];
const SG7_D2_DENOM = 42;

const GRAVITY = 9.81;
const MAX_ZMP_SHIFT_M = 0.045;
const SUPPORT_MARGIN_M = 0.045;
const SPEED_FADE_START_MPS = 0.25;
const SPEED_FADE_END_MPS = 0.60;
const ACCEL_FADE_START_MPS2 = 2.5;
const ACCEL_FADE_END_MPS2 = 5.5;

interface Pt2 {
  x: number;
  z: number;
}

function smoothstep01(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-6, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function cross2(o: Pt2, a: Pt2, b: Pt2): number {
  return (a.x - o.x) * (b.z - o.z) - (a.z - o.z) * (b.x - o.x);
}

function supportPolygonSignedDistance(
  pts: Pt2[],
  px: number,
  pz: number,
  margin: number,
): { outsideDist: number; shiftX: number; shiftZ: number } {
  if (pts.length === 0) return { outsideDist: 0, shiftX: 0, shiftZ: 0 };
  if (pts.length === 1) {
    const dx = pts[0].x - px;
    const dz = pts[0].z - pz;
    const d = Math.hypot(dx, dz);
    if (d <= margin) return { outsideDist: 0, shiftX: 0, shiftZ: 0 };
    const excess = d - margin;
    return { outsideDist: excess, shiftX: (dx / d) * excess, shiftZ: (dz / d) * excess };
  }

  const sorted = [...pts].sort((a, b) => (a.x === b.x ? a.z - b.z : a.x - b.x));
  const lower: Pt2[] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross2(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: Pt2[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross2(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  const hull = lower.slice(0, -1).concat(upper.slice(0, -1));
  if (hull.length < 2) return supportPolygonSignedDistance([pts[0]], px, pz, margin);

  if (hull.length >= 3) {
    let inside = true;
    for (let i = 0; i < hull.length; i++) {
      if (cross2(hull[i], hull[(i + 1) % hull.length], { x: px, z: pz }) < -1e-6) {
        inside = false;
        break;
      }
    }
    if (inside) return { outsideDist: 0, shiftX: 0, shiftZ: 0 };
  }

  let bestDistSq = Infinity;
  let bestCx = hull[0].x;
  let bestCz = hull[0].z;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i];
    const b = hull[(i + 1) % hull.length];
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const lenSq = abx * abx + abz * abz;
    const t = lenSq > 1e-8 ? Math.max(0, Math.min(1, ((px - a.x) * abx + (pz - a.z) * abz) / lenSq)) : 0;
    const cx = a.x + abx * t;
    const cz = a.z + abz * t;
    const dSq = (px - cx) * (px - cx) + (pz - cz) * (pz - cz);
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestCx = cx;
      bestCz = cz;
    }
  }
  const d = Math.sqrt(bestDistSq);
  if (d <= margin) return { outsideDist: 0, shiftX: 0, shiftZ: 0 };
  const excess = d - margin;
  return { outsideDist: excess, shiftX: ((bestCx - px) / d) * excess, shiftZ: ((bestCz - pz) / d) * excess };
}

/**
 * Case 7: Savitzky-Golay Dynamic Multi-Body ZMP Balance & Newtonian Ballistic Jump Shaping.
 */
export function runCase7Balance(
  times: Float32Array,
  bones: readonly RetargetedBoneNode[],
  boneRotations: Map<VrmHumanBoneName, Float32Array>,
  hipsPositions: Float32Array,
  limbScaleFactor: number,
  posture: FloorPostureAnalysis,
  targetVrmHints?: TargetVrmRetargetHints | null,
  targetFloorY = 0,
): { modified: boolean; report: AutoCleanupCaseReport } {
  const n = times.length;
  const issues: AutoCleanupCaseIssue[] = [];
  if (n < 7) {
    return {
      modified: false,
      report: {
        id: 'case7',
        order: 4,
        title: 'Dynamic ZMP Balance & Ballistic Jump Arcs',
        status: 'clean',
        algorithmSource: ALGORITHM,
        licenseNote: LICENSE,
        found: 'Clip too short for dynamic ZMP analysis',
        fixed: 'None',
        unresolved: 'None',
        metrics: { jumpArcsShaped: 0, balanceFramesAdjusted: 0, severeLeanFrames: 0 },
        issues,
        caveat: CAVEAT,
      },
    };
  }

  // Pass A: Newtonian ballistic parabola shaping on genuine airborne jump arcs with smooth C¹ envelope
  let jumpArcsShaped = 0;
  let i = 0;
  while (i < n) {
    if (posture.frameKinds[i] !== 'airborne') { i++; continue; }
    const start = i;
    while (i < n && posture.frameKinds[i] === 'airborne') i++;
    const end = i - 1;
    const len = end - start + 1;
    if (len < 4 || start === 0 || end >= n - 1) continue;

    const f0 = start - 1;
    const f1 = end + 1;
    const t0 = times[f0];
    const T = Math.max(0.08, times[f1] - t0);
    // Realistic human vertical jump airtime is <= 1.05s (~1.35m apex); longer spans are stylized hovers/multi-hops
    if (T > 1.05) continue;

    const y0 = hipsPositions[f0 * 3 + 1];
    const y1 = hipsPositions[f1 * 3 + 1];
    const baseY = Math.max(y0, y1);
    let actualPeakY = -Infinity;
    for (let k = start; k <= end; k++) {
      if (hipsPositions[k * 3 + 1] > actualPeakY) actualPeakY = hipsPositions[k * 3 + 1];
    }
    const actualRise = actualPeakY - baseY;
    const v0 = (y1 - y0) / T + 0.5 * GRAVITY * T;
    const expectedMidY = y0 + v0 * (T * 0.5) - 0.5 * GRAVITY * (T * 0.5) * (T * 0.5);
    const expectedRise = expectedMidY - baseY;

    // Never launch a small hop/dance bounce into a massive parabola when expected rise wildly exceeds actual rise
    if (actualRise < 0.04 || expectedRise < 0.04 || expectedRise > Math.max(0.45, actualRise * 1.85)) {
      continue;
    }

    let errSq = 0;
    for (let k = start; k <= end; k++) {
      const tau = times[k] - t0;
      const yPar = y0 + v0 * tau - 0.5 * GRAVITY * tau * tau;
      const diff = yPar - hipsPositions[k * 3 + 1];
      errSq += diff * diff;
    }
    const rmse = Math.sqrt(errSq / len);

    if (rmse > 0.025) {
      for (let k = start; k <= end; k++) {
        const tau = times[k] - t0;
        const u = tau / T;
        // Raised-cosine envelope = 0 at takeoff/landing so velocity transitions smoothly
        const env = Math.sin(Math.PI * u);
        const w = 0.45 * env * env;
        const yPar = y0 + v0 * tau - 0.5 * GRAVITY * tau * tau;
        const curY = hipsPositions[k * 3 + 1];
        hipsPositions[k * 3 + 1] = curY + (yPar - curY) * w;
      }
      jumpArcsShaped++;
      issues.push({
        timeSec: round(t0, 3),
        endTimeSec: round(times[f1], 3),
        bone: 'hips',
        severity: 'info',
        message: `Shaped jump arc (${round(T, 2)}s, floatiness RMSE ${round(rmse * 100, 1)} cm) toward g = 9.81 m/s² parabola.`,
      });
    }
  }

  // Pass B: Precompute per-frame segment world CoM positions and exact foot-hull support polygons
  const fk = createCleanupFkRig(bones, limbScaleFactor, targetVrmHints);
  const activeSegs = WINTER_SEGMENTS.filter((s) => fk.hasBone(s.bone));
  const segCount = activeSegs.length;
  const segPos = new Float32Array(n * segCount * 3);
  const totalMass = activeSegs.reduce((acc, s) => acc + s.mass, 0);
  const comArr = new Float32Array(n * 3);
  const supportList: Pt2[][] = new Array(n);

  for (let f = 0; f < n; f++) {
    evaluateCleanupFkFrame(fk, boneRotations, hipsPositions, f);
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (let si = 0; si < segCount; si++) {
      const seg = activeSegs[si];
      const p0 = fk.worldPos.get(seg.bone)!;
      let sx = p0.x;
      let sy = p0.y;
      let sz = p0.z;
      if (seg.childBone && fk.worldPos.has(seg.childBone)) {
        const p1 = fk.worldPos.get(seg.childBone)!;
        sx = (p0.x + p1.x) * 0.5;
        sy = (p0.y + p1.y) * 0.5;
        sz = (p0.z + p1.z) * 0.5;
      }
      const o = (f * segCount + si) * 3;
      segPos[o] = sx;
      segPos[o + 1] = sy;
      segPos[o + 2] = sz;
      cx += sx * seg.mass;
      cy += sy * seg.mass;
      cz += sz * seg.mass;
    }
    if (totalMass > 0.1) {
      comArr[f * 3] = cx / totalMass;
      comArr[f * 3 + 1] = cy / totalMass;
      comArr[f * 3 + 2] = cz / totalMass;
    }

    // Build true multi-point oriented foot hull support polygon (not single ankle dots!)
    const pts: Pt2[] = [];
    collectGroundedFootHullXZ(fk, 'left', targetFloorY + 0.048, pts);
    collectGroundedFootHullXZ(fk, 'right', targetFloorY + 0.048, pts);
    if (posture.leftHandY[f] - targetFloorY < 0.045 && fk.worldPos.has('leftHand')) {
      const p = fk.worldPos.get('leftHand')!;
      pts.push({ x: p.x, z: p.z });
    }
    if (posture.rightHandY[f] - targetFloorY < 0.045 && fk.worldPos.has('rightHand')) {
      const p = fk.worldPos.get('rightHand')!;
      pts.push({ x: p.x, z: p.z });
    }
    supportList[f] = pts;
  }

  // Savitzky-Golay 7-point smooth velocities for angular momentum L(f) about system CoM
  const L = new Float32Array(n * 3);
  for (let f = 0; f < n; f++) {
    const fLo = Math.max(0, f - 3);
    const fHi = Math.min(n - 1, f + 3);
    const dtAvg = Math.max(1e-3, (times[fHi] - times[fLo]) / Math.max(1, fHi - fLo));
    const invD1 = 1 / (SG7_D1_DENOM * dtAvg);

    let vcx = 0;
    let vcy = 0;
    let vcz = 0;
    for (let k = -3; k <= 3; k++) {
      const idx = Math.max(0, Math.min(n - 1, f + k));
      const w = SG7_D1[k + 3] * invD1;
      vcx += comArr[idx * 3] * w;
      vcy += comArr[idx * 3 + 1] * w;
      vcz += comArr[idx * 3 + 2] * w;
    }

    const cx = comArr[f * 3];
    const cy = comArr[f * 3 + 1];
    const cz = comArr[f * 3 + 2];

    let lx = 0;
    let ly = 0;
    let lz = 0;
    for (let si = 0; si < segCount; si++) {
      const m = activeSegs[si].mass;
      const o = (f * segCount + si) * 3;
      const rx = segPos[o] - cx;
      const ry = segPos[o + 1] - cy;
      const rz = segPos[o + 2] - cz;

      let vsx = 0;
      let vsy = 0;
      let vsz = 0;
      for (let k = -3; k <= 3; k++) {
        const idx = Math.max(0, Math.min(n - 1, f + k));
        const so = (idx * segCount + si) * 3;
        const w = SG7_D1[k + 3] * invD1;
        vsx += segPos[so] * w;
        vsy += segPos[so + 1] * w;
        vsz += segPos[so + 2] * w;
      }
      const dvx = vsx - vcx;
      const dvy = vsy - vcy;
      const dvz = vsz - vcz;

      lx += m * (ry * dvz - rz * dvy);
      ly += m * (rz * dvx - rx * dvz);
      lz += m * (rx * dvy - ry * dvx);
    }
    L[f * 3] = lx;
    L[f * 3 + 1] = ly;
    L[f * 3 + 2] = lz;
  }

  // Evaluate Savitzky-Golay smoothed Newton-Euler dynamic ZMP per quiet standing frame
  const rawShiftX = new Float32Array(n);
  const rawShiftZ = new Float32Array(n);
  let balanceFramesAdjusted = 0;
  let severeLeanFrames = 0;
  let maxOutsideM = 0;
  let worstLeanTime = 0;

  for (let f = 3; f < n - 3; f++) {
    if (posture.frameKinds[f] !== 'standing') continue;
    const pts = supportList[f];
    if (pts.length === 0) continue;

    const dtAvg = Math.max(1e-3, (times[f + 3] - times[f - 3]) / 6);
    const invD1 = 1 / (SG7_D1_DENOM * dtAvg);
    const invD2 = 1 / (SG7_D2_DENOM * dtAvg * dtAvg);

    let hvx = 0;
    let hvz = 0;
    let cax = 0;
    let caz = 0;
    for (let k = -3; k <= 3; k++) {
      const idx = f + k;
      const w1 = SG7_D1[k + 3] * invD1;
      const w2 = SG7_D2[k + 3] * invD2;
      hvx += hipsPositions[idx * 3] * w1;
      hvz += hipsPositions[idx * 3 + 2] * w1;
      cax += comArr[idx * 3] * w2;
      caz += comArr[idx * 3 + 2] * w2;
    }

    const hSpeed = Math.hypot(hvx, hvz);
    const hAccel = Math.hypot(cax, caz);
    const speedW = 1 - smoothstep01(SPEED_FADE_START_MPS, SPEED_FADE_END_MPS, hSpeed);
    const accelW = 1 - smoothstep01(ACCEL_FADE_START_MPS2, ACCEL_FADE_END_MPS2, hAccel);
    const quietWeight = speedW * accelW;
    if (quietWeight < 0.05) continue;

    // Savitzky-Golay rate of change of angular momentum L'(f)
    let lDotX = 0;
    let lDotZ = 0;
    for (let k = -3; k <= 3; k++) {
      const idx = f + k;
      const w1 = SG7_D1[k + 3] * invD1;
      lDotX += L[idx * 3] * w1;
      lDotZ += L[idx * 3 + 2] * w1;
    }

    let numX = 0;
    let numZ = 0;
    let denom = 0;
    for (let si = 0; si < segCount; si++) {
      const m = activeSegs[si].mass;
      const o = (f * segCount + si) * 3;
      const x = segPos[o];
      const y = segPos[o + 1] - targetFloorY;
      const z = segPos[o + 2];

      let ax = 0;
      let ay = 0;
      let az = 0;
      for (let k = -3; k <= 3; k++) {
        const so = ((f + k) * segCount + si) * 3;
        const w2 = SG7_D2[k + 3] * invD2;
        ax += segPos[so] * w2;
        ay += segPos[so + 1] * w2;
        az += segPos[so + 2] * w2;
      }

      const effG = Math.max(3.5, ay + GRAVITY);
      numX += m * (x * effG - y * ax);
      numZ += m * (z * effG - y * az);
      denom += m * effG;
    }

    if (denom < 0.2) continue;
    const zmpX = (numX + lDotZ) / denom;
    const zmpZ = (numZ - lDotX) / denom;

    const poly = supportPolygonSignedDistance(pts, zmpX, zmpZ, SUPPORT_MARGIN_M);
    if (poly.outsideDist > 0.02) {
      if (poly.outsideDist > maxOutsideM) {
        maxOutsideM = poly.outsideDist;
        worstLeanTime = times[f];
      }
      // Smooth onset from 2 cm -> 5 cm so borderline frames never jump
      const onset = smoothstep01(0.02, 0.05, poly.outsideDist);
      const scale = Math.min(1, MAX_ZMP_SHIFT_M / poly.outsideDist) * 0.55 * quietWeight * onset;
      rawShiftX[f] = poly.shiftX * scale;
      rawShiftZ[f] = poly.shiftZ * scale;
      if (Math.hypot(rawShiftX[f], rawShiftZ[f]) > 0.002) {
        balanceFramesAdjusted++;
      }
      if (poly.outsideDist > 0.18 && quietWeight > 0.5) severeLeanFrames++;
    }
  }

  // Smooth Gaussian temporal filter (~120ms sigma) on horizontal ZMP shifts -> zero vibration!
  if (balanceFramesAdjusted > 0) {
    const dur = n >= 2 ? times[n - 1] - times[0] : 0;
    const fps = n >= 2 && dur > 1e-4 ? (n - 1) / dur : 30;
    const sigma = Math.max(1.5, Math.min(6, fps * 0.12));
    const radius = Math.max(2, Math.ceil(sigma * 2.2));
    const kernel = new Float32Array(radius * 2 + 1);
    let kSum = 0;
    for (let k = -radius; k <= radius; k++) {
      const w = Math.exp(-0.5 * (k / sigma) * (k / sigma));
      kernel[k + radius] = w;
      kSum += w;
    }
    for (let k = 0; k < kernel.length; k++) kernel[k] /= kSum;

    for (let f = 0; f < n; f++) {
      let sx = 0;
      let sz = 0;
      for (let k = -radius; k <= radius; k++) {
        const j = Math.max(0, Math.min(n - 1, f + k));
        const kw = kernel[k + radius];
        sx += rawShiftX[j] * kw;
        sz += rawShiftZ[j] * kw;
      }
      hipsPositions[f * 3] += sx;
      hipsPositions[f * 3 + 2] += sz;
    }
  }

  if (severeLeanFrames > 0) {
    issues.push({
      timeSec: round(worstLeanTime, 3),
      bone: 'hips',
      severity: 'warn',
      message: `${severeLeanFrames} frame(s) dynamic ZMP far outside support (up to ${round(maxOutsideM * 100, 1)} cm); capped conservatively.`,
    });
  } else if (balanceFramesAdjusted > 0) {
    issues.push({
      timeSec: round(worstLeanTime, 3),
      bone: 'hips',
      severity: 'info',
      message: `Stabilized dynamic ZMP on ${balanceFramesAdjusted} stance frame(s).`,
    });
  }

  const foundParts: string[] = [];
  const fixedParts: string[] = [];
  if (jumpArcsShaped > 0) {
    foundParts.push(`${jumpArcsShaped} floaty jump arc(s)`);
    fixedParts.push(`Shaped ${jumpArcsShaped} jump(s) toward 9.81 m/s² parabola`);
  }
  if (balanceFramesAdjusted > 0) {
    foundParts.push(`${balanceFramesAdjusted} off-balance dynamic ZMP frame(s) (max ${round(maxOutsideM * 100, 1)} cm)`);
    fixedParts.push(`Applied smooth dynamic ZMP shift on ${balanceFramesAdjusted} frame(s)`);
  }

  const modified = jumpArcsShaped > 0 || balanceFramesAdjusted > 0;
  return {
    modified,
    report: {
      id: 'case7',
      order: 4,
      title: 'Dynamic ZMP Balance & Ballistic Jump Arcs',
      status:
        severeLeanFrames > 0
          ? 'unresolved'
          : modified
            ? 'fixed'
            : 'clean',
      algorithmSource: ALGORITHM,
      licenseNote: LICENSE,
      found: foundParts.length > 0 ? foundParts.join(', ') : 'Dynamic ZMP inside support polygon',
      fixed: fixedParts.length > 0 ? fixedParts.join('; ') : 'No adjustment needed',
      unresolved:
        severeLeanFrames > 0
          ? `${severeLeanFrames} severe lean frame(s) capped conservatively (advisory)`
          : 'None',
      metrics: {
        jumpArcsShaped,
        balanceFramesAdjusted,
        severeLeanFrames,
        maxOutsideSupportCm: round(maxOutsideM * 100, 2),
      },
      issues: issues.slice(0, 12),
      caveat: CAVEAT,
    },
  };
}
