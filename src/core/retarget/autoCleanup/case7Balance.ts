/**
 * Case 7: Dynamic Zero-Moment Point (ZMP) Balance & Ballistic Jump Arcs.
 *
 * Implements the exact Newton-Euler multi-segment ZMP equation (in Three.js Y-up frame,
 * gravity g = (0, -9.81, 0)):
 *   x_zmp = [ sum_i m_i (x_i (y''_i + g) - y_i x''_i) - L'_z ] / [ sum_i m_i (y''_i + g) ]
 *   z_zmp = [ sum_i m_i (z_i (y''_i + g) - y_i z''_i) + L'_x ] / [ sum_i m_i (y''_i + g) ]
 *
 * References:
 *  - Tak & Ko (2005), *A Physically-Based Motion Retargeting Filter*, ACM TOG 24(1)
 *  - Vukobratović & Borovac (2004), *Zero-Moment Point — Thirty Five Years of Its Life*, IJHR
 *  - Winter (2009), *Biomechanics and Motor Control of Human Movement* (segment mass fractions)
 */
import type {
  AutoCleanupCaseIssue,
  AutoCleanupCaseReport,
  RetargetedBoneNode,
  TargetVrmRetargetHints,
  VrmHumanBoneName,
} from '../types';
import type { FloorPostureAnalysis } from './case1FloorContact';
import { createCleanupFkRig, evaluateCleanupFkFrame, round } from './skeletonFk';

const ALGORITHM =
  'Tak & Ko (2005) ACM TOG multi-body dynamic ZMP (linear accel + angular momentum rate L̇); Vukobratović & Borovac (2004); Winter (2009) segment masses; Newtonian Ballistics (g = 9.81 m/s²)';
const LICENSE = 'Published academic papers & classical mechanics (unencumbered)';
const CAVEAT =
  'Dynamic ZMP corrects mild slow/static imbalance only; full torque-driven dynamic physics requires RL/physics engines (e.g., MuJoCo) that rewrite choreography and exceed lightweight CPU browser budgets. Severe stylized leans are capped conservatively and flagged.';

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

const GRAVITY = 9.81;
const MAX_ZMP_SHIFT_M = 0.065;
const SUPPORT_MARGIN_M = 0.075;
const DYNAMIC_SKIP_SPEED_MPS = 0.65;

interface Pt2 {
  x: number;
  z: number;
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
 * Case 7: Dynamic Multi-Body ZMP Balance & Newtonian Ballistic Jump Shaping.
 */
export function runCase7Balance(
  times: Float32Array,
  bones: readonly RetargetedBoneNode[],
  boneRotations: Map<VrmHumanBoneName, Float32Array>,
  hipsPositions: Float32Array,
  limbScaleFactor: number,
  posture: FloorPostureAnalysis,
  targetVrmHints?: TargetVrmRetargetHints | null,
): AutoCleanupCaseReport {
  const n = times.length;
  const issues: AutoCleanupCaseIssue[] = [];
  if (n < 5) {
    return {
      id: 'case7',
      order: 10,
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
    };
  }

  // Pass A: Newtonian ballistic parabola shaping on detected airborne jump arcs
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
    if (T > 1.8) continue;

    const y0 = hipsPositions[f0 * 3 + 1];
    const y1 = hipsPositions[f1 * 3 + 1];
    let actualPeakY = -Infinity;
    for (let k = start; k <= end; k++) {
      if (hipsPositions[k * 3 + 1] > actualPeakY) actualPeakY = hipsPositions[k * 3 + 1];
    }
    const v0 = (y1 - y0) / T + 0.5 * GRAVITY * T;
    const expectedMidY = y0 + v0 * (T * 0.5) - 0.5 * GRAVITY * (T * 0.5) * (T * 0.5);

    let errSq = 0;
    for (let k = start; k <= end; k++) {
      const tau = times[k] - t0;
      const yPar = y0 + v0 * tau - 0.5 * GRAVITY * tau * tau;
      const diff = yPar - hipsPositions[k * 3 + 1];
      errSq += diff * diff;
    }
    const rmse = Math.sqrt(errSq / len);

    if (rmse > 0.025 && expectedMidY > Math.max(y0, y1) + 0.02 && actualPeakY > Math.max(y0, y1) + 0.02) {
      for (let k = start; k <= end; k++) {
        const tau = times[k] - t0;
        const yPar = y0 + v0 * tau - 0.5 * GRAVITY * tau * tau;
        const curY = hipsPositions[k * 3 + 1];
        hipsPositions[k * 3 + 1] = curY + (yPar - curY) * 0.45;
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

  // Pass B: Precompute per-frame segment world CoM positions for exact dynamic ZMP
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

    const pts: Pt2[] = [];
    const checkSup = (bone: VrmHumanBoneName, height: number) => {
      if (height < 0.05 && fk.worldPos.has(bone)) {
        const p = fk.worldPos.get(bone)!;
        pts.push({ x: p.x, z: p.z });
      }
    };
    checkSup('leftFoot', posture.leftFootSoleY[f]);
    checkSup('rightFoot', posture.rightFootSoleY[f]);
    checkSup('leftHand', posture.leftHandY[f]);
    checkSup('rightHand', posture.rightHandY[f]);
    supportList[f] = pts;
  }

  // Compute whole-body angular momentum vector L(f) about system CoM:
  // L = sum_i (r_i - c) x m_i (v_i - v_c)
  const L = new Float32Array(n * 3);
  for (let f = 1; f < n - 1; f++) {
    const dt = Math.max(1e-3, times[f + 1] - times[f - 1]);
    const vcx = (comArr[(f + 1) * 3] - comArr[(f - 1) * 3]) / dt;
    const vcy = (comArr[(f + 1) * 3 + 1] - comArr[(f - 1) * 3 + 1]) / dt;
    const vcz = (comArr[(f + 1) * 3 + 2] - comArr[(f - 1) * 3 + 2]) / dt;
    const cx = comArr[f * 3];
    const cy = comArr[f * 3 + 1];
    const cz = comArr[f * 3 + 2];

    let lx = 0;
    let ly = 0;
    let lz = 0;
    for (let si = 0; si < segCount; si++) {
      const m = activeSegs[si].mass;
      const op = ((f - 1) * segCount + si) * 3;
      const o = (f * segCount + si) * 3;
      const on = ((f + 1) * segCount + si) * 3;

      const rx = segPos[o] - cx;
      const ry = segPos[o + 1] - cy;
      const rz = segPos[o + 2] - cz;
      const dvx = (segPos[on] - segPos[op]) / dt - vcx;
      const dvy = (segPos[on + 1] - segPos[op + 1]) / dt - vcy;
      const dvz = (segPos[on + 2] - segPos[op + 2]) / dt - vcz;

      lx += m * (ry * dvz - rz * dvy);
      ly += m * (rz * dvx - rx * dvz);
      lz += m * (rx * dvy - ry * dvx);
    }
    L[f * 3] = lx;
    L[f * 3 + 1] = ly;
    L[f * 3 + 2] = lz;
  }

  // Evaluate exact Newton-Euler dynamic ZMP per standing frame (Y-up: gravity = -g on Y)
  const rawShiftX = new Float32Array(n);
  const rawShiftZ = new Float32Array(n);
  let balanceFramesAdjusted = 0;
  let severeLeanFrames = 0;
  let maxOutsideM = 0;
  let worstLeanTime = 0;

  for (let f = 2; f < n - 2; f++) {
    if (posture.frameKinds[f] !== 'standing') continue;
    const pts = supportList[f];
    if (pts.length === 0) continue;

    const dt = Math.max(1e-3, times[f + 1] - times[f - 1]);
    const dtHalf = dt * 0.5;
    const hSpeed =
      Math.hypot(
        hipsPositions[(f + 1) * 3] - hipsPositions[(f - 1) * 3],
        hipsPositions[(f + 1) * 3 + 2] - hipsPositions[(f - 1) * 3 + 2],
      ) / dt;
    if (hSpeed > DYNAMIC_SKIP_SPEED_MPS) continue;

    // Rate of change of angular momentum L'(f)
    const lDotX = (L[(f + 1) * 3] - L[(f - 1) * 3]) / dt;
    const lDotZ = (L[(f + 1) * 3 + 2] - L[(f - 1) * 3 + 2]) / dt;

    let numX = 0;
    let numZ = 0;
    let denom = 0;
    for (let si = 0; si < segCount; si++) {
      const m = activeSegs[si].mass;
      const op = ((f - 1) * segCount + si) * 3;
      const o = (f * segCount + si) * 3;
      const on = ((f + 1) * segCount + si) * 3;

      const x = segPos[o];
      const y = segPos[o + 1];
      const z = segPos[o + 2];
      const invDt2 = 1.0 / (dtHalf * dtHalf);
      const ax = (segPos[on] - 2 * x + segPos[op]) * invDt2;
      const ay = (segPos[on + 1] - 2 * y + segPos[op + 1]) * invDt2;
      const az = (segPos[on + 2] - 2 * z + segPos[op + 2]) * invDt2;

      const effG = Math.max(1.5, ay + GRAVITY);
      numX += m * (x * effG - y * ax);
      numZ += m * (z * effG - y * az);
      denom += m * effG;
    }

    if (denom < 0.2) continue;
    // Exact Y-up Newton-Euler ZMP: (r_c - p) x m*(r'' - g_vec) + L' = 0 (g_vec = (0, -g, 0))
    // Z-component => p_x = (sum m_i*(x_i*(y''+g) - y_i*x'') + L'_z) / sum m_i*(y''+g)
    // X-component => p_z = (sum m_i*(z_i*(y''+g) - y_i*z'') - L'_x) / sum m_i*(y''+g)
    const zmpX = (numX + lDotZ) / denom;
    const zmpZ = (numZ - lDotX) / denom;

    const poly = supportPolygonSignedDistance(pts, zmpX, zmpZ, SUPPORT_MARGIN_M);
    if (poly.outsideDist > 0.015) {
      if (poly.outsideDist > maxOutsideM) {
        maxOutsideM = poly.outsideDist;
        worstLeanTime = times[f];
      }
      const scale = Math.min(1, MAX_ZMP_SHIFT_M / poly.outsideDist) * 0.65;
      rawShiftX[f] = poly.shiftX * scale;
      rawShiftZ[f] = poly.shiftZ * scale;
      balanceFramesAdjusted++;
      if (poly.outsideDist > 0.14) severeLeanFrames++;
    }
  }

  if (balanceFramesAdjusted > 0) {
    for (let f = 0; f < n; f++) {
      const f0 = Math.max(0, f - 2);
      const f1 = Math.min(n - 1, f + 2);
      let sx = 0;
      let sz = 0;
      let cnt = 0;
      for (let k = f0; k <= f1; k++) { sx += rawShiftX[k]; sz += rawShiftZ[k]; cnt++; }
      hipsPositions[f * 3] += sx / cnt;
      hipsPositions[f * 3 + 2] += sz / cnt;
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
    fixedParts.push(`Applied bounded dynamic ZMP shift on ${balanceFramesAdjusted} frame(s)`);
  }

  return {
    id: 'case7',
    order: 10,
    title: 'Dynamic ZMP Balance & Ballistic Jump Arcs',
    status:
      severeLeanFrames > 0
        ? 'unresolved'
        : jumpArcsShaped > 0 || balanceFramesAdjusted > 0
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
  };
}
