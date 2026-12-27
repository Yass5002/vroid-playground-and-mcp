import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
  buildCase4Report,
  closestPointOnEllipse2D,
  closestPointsSegments,
  decaySpringDamperExactVec3,
  decomposeSwingTwist,
  DEFAULT_AUTO_CLEANUP_CONFIG,
  runAutoCleanupPipeline,
  runCase1FloorContact,
  runCase2AntiSkate,
  runCase3SelfCollision,
  runCase5JointLimits,
  runCase6Denoise,
  runCase7Balance,
  runCase8Proportions,
  runCase9LoopSeam,
  runFloorRecheck,
  type RetargetedBoneNode,
  type RigMappingReport,
  type VrmHumanBoneName,
} from '../src/core/retarget';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

function quatFromEulerDeg(rx: number, ry: number, rz: number): THREE.Quaternion {
  return new THREE.Quaternion().setFromEuler(
    new THREE.Euler(rx * DEG2RAD, ry * DEG2RAD, rz * DEG2RAD, 'XYZ'),
  );
}

function makeTestRig(frameCount: number, fps = 30): {
  times: Float32Array;
  bones: RetargetedBoneNode[];
  boneRotations: Map<VrmHumanBoneName, Float32Array>;
  hipsPositions: Float32Array;
  expressions: Map<string, Float32Array>;
  mappingReport: RigMappingReport;
} {
  const times = new Float32Array(frameCount);
  for (let i = 0; i < frameCount; i++) times[i] = i / fps;

  const defs: Array<[VrmHumanBoneName, VrmHumanBoneName | null, [number, number, number]]> = [
    ['hips', null, [0, 0.9, 0]],
    ['spine', 'hips', [0, 0.14, 0]],
    ['chest', 'spine', [0, 0.16, 0]],
    ['neck', 'chest', [0, 0.18, 0]],
    ['head', 'neck', [0, 0.10, 0]],
    ['leftUpperArm', 'chest', [0.16, 0.14, 0]],
    ['leftLowerArm', 'leftUpperArm', [0.26, 0, 0]],
    ['leftHand', 'leftLowerArm', [0.24, 0, 0]],
    ['rightUpperArm', 'chest', [-0.16, 0.14, 0]],
    ['rightLowerArm', 'rightUpperArm', [-0.26, 0, 0]],
    ['rightHand', 'rightLowerArm', [-0.24, 0, 0]],
    ['leftUpperLeg', 'hips', [0.10, -0.05, 0]],
    ['leftLowerLeg', 'leftUpperLeg', [0, -0.40, 0]],
    ['leftFoot', 'leftLowerLeg', [0, -0.40, 0]],
    ['leftToes', 'leftFoot', [0, -0.05, 0.12]],
    ['rightUpperLeg', 'hips', [-0.10, -0.05, 0]],
    ['rightLowerLeg', 'rightUpperLeg', [0, -0.40, 0]],
    ['rightFoot', 'rightLowerLeg', [0, -0.40, 0]],
    ['rightToes', 'rightFoot', [0, -0.05, 0.12]],
  ];

  const boneRotations = new Map<VrmHumanBoneName, Float32Array>();
  const bones: RetargetedBoneNode[] = [];

  for (const [name, parent, rest] of defs) {
    const rots = new Float32Array(frameCount * 4);
    for (let f = 0; f < frameCount; f++) rots[f * 4 + 3] = 1;
    boneRotations.set(name, rots);
    bones.push({
      vrmBone: name,
      parentVrmBone: parent,
      childrenVrmBones: [],
      restTranslation: rest,
      rotations: rots,
    });
  }

  const hipsPositions = new Float32Array(frameCount * 3);
  for (let f = 0; f < frameCount; f++) {
    hipsPositions[f * 3 + 1] = 0.9;
  }

  const mappingReport: RigMappingReport = {
    profileId: 'test',
    profileName: 'Test',
    sourceBoneCount: defs.length,
    matchedCount: defs.length,
    unmappedCount: 0,
    matched: [],
    unmapped: [],
    missingCore: [],
    missingOptional: [],
    coreValid: true,
  };

  return {
    times,
    bones,
    boneRotations,
    hipsPositions,
    expressions: new Map<string, Float32Array>(),
    mappingReport,
  };
}

function setBoneFrameQuat(
  boneRotations: Map<VrmHumanBoneName, Float32Array>,
  bone: VrmHumanBoneName,
  frame: number,
  q: THREE.Quaternion,
): void {
  const arr = boneRotations.get(bone)!;
  const o = frame * 4;
  arr[o] = q.x;
  arr[o + 1] = q.y;
  arr[o + 2] = q.z;
  arr[o + 3] = q.w;
}

test('Case 8 rotates backwards clip to face +Z but leaves 360 spin alone', () => {
  const back = makeTestRig(30);
  const q180 = quatFromEulerDeg(0, 175, 0);
  for (let f = 0; f < 30; f++) setBoneFrameQuat(back.boneRotations, 'hips', f, q180);

  const rBack = runCase8Proportions({
    times: back.times,
    boneRotations: back.boneRotations,
    hipsPositions: back.hipsPositions,
    bones: back.bones,
    sourceHipsHeight: 0.9,
    restHipsHeight: 0.9,
    appliedHipsScale: 1,
    aPoseAlignedBones: [],
    foldedUpperChest: false,
    mappingReport: back.mappingReport,
    alreadyAppliedRootYawDeg: 0,
  });
  assert.equal(rBack.report.status, 'fixed');
  assert.equal(Math.abs(rBack.autoYawAppliedDeg), 180);

  // Full 360° spin should NOT be rotated
  const spin = makeTestRig(60);
  for (let f = 0; f < 60; f++) {
    setBoneFrameQuat(spin.boneRotations, 'hips', f, quatFromEulerDeg(0, (f / 60) * 360, 0));
  }
  const rSpin = runCase8Proportions({
    times: spin.times,
    boneRotations: spin.boneRotations,
    hipsPositions: spin.hipsPositions,
    bones: spin.bones,
    sourceHipsHeight: 0.9,
    restHipsHeight: 0.9,
    appliedHipsScale: 1,
    aPoseAlignedBones: [],
    foldedUpperChest: false,
    mappingReport: spin.mappingReport,
    alreadyAppliedRootYawDeg: 0,
  });
  assert.equal(rSpin.autoYawAppliedDeg, 0);
});

test('Case 1 fixes sinking & linear drift while preserving airborne jump arcs', () => {
  const rig = makeTestRig(60);
  for (let f = 0; f < 60; f++) {
    // Gradual downward drift of -12 cm across clip
    const drift = -(f / 59) * 0.12;
    // Brief jump between frames 25..35
    const jump = f >= 25 && f <= 35 ? Math.sin(((f - 25) / 10) * Math.PI) * 0.35 : 0;
    rig.hipsPositions[f * 3 + 1] = 0.9 + drift + jump;
  }

  const r1 = runCase1FloorContact(
    rig.times,
    rig.bones,
    rig.boneRotations,
    rig.hipsPositions,
    1,
    0.9,
  );
  assert.equal(r1.report.status, 'fixed');
  assert.ok(r1.driftRemovedM > 0.08, `Expected drift removed > 0.08, got ${r1.driftRemovedM}`);
  assert.ok(r1.posture.airborneFrames > 0, 'Expected jump arc preserved as airborne frames');
  assert.ok(rig.hipsPositions[30 * 3 + 1] > 1.15, 'Jump apex should stay high');
  assert.ok(Math.abs(rig.hipsPositions[59 * 3 + 1] - 0.9) < 0.04, 'End stance should return near 0.9m');
});

test('Case 2 detects and locks sliding planted feet via 2-bone IK', () => {
  const rig = makeTestRig(30);
  // Slight natural stance crouch so knees have reach margin to lock horizontally
  for (let f = 0; f < 30; f++) {
    rig.hipsPositions[f * 3 + 1] = 0.87;
    // Slide hips slightly horizontally so feet skate at ~0.12 m/s while planted on floor
    rig.hipsPositions[f * 3] = (f / 29) * 0.12;
  }
  const r2 = runCase2AntiSkate(rig.times, rig.bones, rig.boneRotations, rig.hipsPositions, 1);
  assert.equal(r2.report.status, 'fixed');
  assert.ok(Number(r2.report.metrics['footIntervals']) >= 2);
});

test('Case 5 clamps backwards knee hyper-extension & extreme forearm twist while keeping deep squat', () => {
  const rig = makeTestRig(20);
  // Frame 5: impossible backwards knee bend (-45° on X)
  setBoneFrameQuat(rig.boneRotations, 'leftLowerLeg', 5, quatFromEulerDeg(-45, 0, 0));
  // Frame 8: valid deep squat knee flexion (+135° on X) — must remain untouched!
  setBoneFrameQuat(rig.boneRotations, 'rightLowerLeg', 8, quatFromEulerDeg(135, 0, 0));
  // Frame 10: impossible corkscrew forearm twist (+160° on X)
  setBoneFrameQuat(rig.boneRotations, 'leftLowerArm', 10, quatFromEulerDeg(160, 0, 0));

  // Verify swing-twist helper identity
  const qTest = quatFromEulerDeg(45, 20, -15);
  const swing = new THREE.Quaternion();
  const twist = new THREE.Quaternion();
  decomposeSwingTwist(qTest, new THREE.Vector3(1, 0, 0), swing, twist);
  const recon = swing.clone().multiply(twist);
  assert.ok(Math.abs(recon.dot(qTest)) > 0.9999);

  const r5 = runCase5JointLimits(rig.times, rig.boneRotations);
  assert.equal(r5.report.status, 'fixed');

  // Verify backwards knee clamped to >= -3.5°
  const lArr = rig.boneRotations.get('leftLowerLeg')!;
  const qKnee = new THREE.Quaternion(lArr[20], lArr[21], lArr[22], lArr[23]);
  const kneeAngle = new THREE.Euler().setFromQuaternion(qKnee, 'XYZ').x * RAD2DEG;
  assert.ok(kneeAngle >= -4, `Knee hyper-extension should be clamped, got ${kneeAngle}`);

  // Verify deep squat rightLowerLeg stayed ~135°
  const rArr = rig.boneRotations.get('rightLowerLeg')!;
  const qSquat = new THREE.Quaternion(rArr[32], rArr[33], rArr[34], rArr[35]);
  const squatDeg = 2 * Math.acos(Math.min(1, Math.abs(qSquat.w))) * RAD2DEG;
  assert.ok(Math.abs(squatDeg - 135) < 2, `Valid deep squat should stay ~135°, got ${squatDeg}`);
});

test('Case 3 capsule closest-point math is exact and pushes penetrating forearm outward', () => {
  const c1 = new THREE.Vector3();
  const c2 = new THREE.Vector3();
  const res = closestPointsSegments(
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(1, 0, 0),
    new THREE.Vector3(0.5, 0.25, -1),
    new THREE.Vector3(0.5, 0.25, 1),
    c1,
    c2,
  );
  assert.ok(Math.abs(Math.sqrt(res.distSq) - 0.25) < 1e-5);

  const rig = makeTestRig(10);
  // Arm hanging down (-90° Z) then forearm bent straight inward (-90° Z) through torso center (x=0)
  for (let f = 0; f < 10; f++) {
    setBoneFrameQuat(rig.boneRotations, 'leftUpperArm', f, quatFromEulerDeg(0, 0, -90));
    setBoneFrameQuat(rig.boneRotations, 'leftLowerArm', f, quatFromEulerDeg(0, 0, -90));
  }
  const r3 = runCase3SelfCollision(rig.times, rig.bones, rig.boneRotations, rig.hipsPositions, 1);
  assert.ok(Number(r3.report.metrics['detectedFrames']) > 0, 'Expected deep torso penetration detected');
  assert.ok(r3.modified, 'Expected DLS repulsion to modify arm rotations');
});

test('Case 6 removes isolated Hampel spike without touching clean clips', () => {
  const clean = makeTestRig(30);
  const rClean = runCase6Denoise(clean.times, clean.boneRotations, clean.hipsPositions, 30);
  assert.equal(rClean.status, 'clean');

  const spiky = makeTestRig(30);
  // Inject a single 55° tracking glitch on frame 14
  setBoneFrameQuat(spiky.boneRotations, 'rightUpperArm', 14, quatFromEulerDeg(0, 0, 55));
  const rSpiky = runCase6Denoise(spiky.times, spiky.boneRotations, spiky.hipsPositions, 30);
  assert.equal(rSpiky.status, 'fixed');
  assert.ok(Number(rSpiky.metrics['spikesRemoved']) >= 1);
  const arr = spiky.boneRotations.get('rightUpperArm')!;
  const qFixed = new THREE.Quaternion(arr[14 * 4], arr[14 * 4 + 1], arr[14 * 4 + 2], arr[14 * 4 + 3]);
  const remDeg = 2 * Math.acos(Math.min(1, Math.abs(qFixed.w))) * RAD2DEG;
  assert.ok(remDeg < 5, `Spike should be interpolated away, got ${remDeg}°`);
});

test('Case 9 inertializes cyclic loop seams and skips one-shot clips', () => {
  const cyclic = makeTestRig(40);
  for (let f = 0; f < 40; f++) {
    // Small 18° seam gap at end
    const angle = f === 39 ? 18 : (f / 39) * 16 + Math.sin((f / 39) * Math.PI * 2) * 8;
    setBoneFrameQuat(cyclic.boneRotations, 'spine', f, quatFromEulerDeg(angle * 0.6, 0, 0));
  }
  const rCyc = runCase9LoopSeam(
    cyclic.times,
    cyclic.boneRotations,
    cyclic.hipsPositions,
    cyclic.expressions,
    'auto',
  );
  assert.equal(rCyc.cyclicDetected, true);
  assert.equal(rCyc.report.status, 'fixed');
  assert.ok(Number(rCyc.report.metrics['postMaxBoneDeg']) < 1);

  // One-shot clip (standing -> bent 90° flat) must be skipped honestly
  const oneShot = makeTestRig(40);
  for (let f = 0; f < 40; f++) {
    setBoneFrameQuat(oneShot.boneRotations, 'spine', f, quatFromEulerDeg((f / 39) * 90, 0, 0));
  }
  const rOne = runCase9LoopSeam(
    oneShot.times,
    oneShot.boneRotations,
    oneShot.hipsPositions,
    oneShot.expressions,
    'auto',
  );
  assert.equal(rOne.cyclicDetected, false);
  assert.equal(rOne.report.status, 'skipped');
});

test('Case 4 reports static cloth meshes as unresolved honestly', () => {
  const r4 = buildCase4Report(
    {
      hasSpringBones: true,
      springChainCount: 4,
      jointCount: 16,
      existingColliderCount: 1,
      hasFloorCollider: false,
      coveredBodyBones: ['head'],
      missingBodyBones: ['chest', 'hips'],
      staticClothingMeshNames: ['Skirt_Static'],
    },
    true,
    { addedBodyColliders: ['chest', 'hips'], addedFloorCollider: true },
  );
  assert.equal(r4.status, 'unresolved');
  assert.match(r4.unresolved, /Skirt_Static/);
  assert.match(r4.fixed, /2 body capsule/);
});

test('Case 7 shapes floaty jump arcs and stabilizes static CoM drift', () => {
  const rig = makeTestRig(45, 30);
  for (let f = 0; f < 45; f++) {
    if (f >= 15 && f <= 30) {
      // Triangular linear floaty jump (very non-parabolic)
      const u = (f - 15) / 15;
      const tri = u < 0.5 ? u * 2 : (1 - u) * 2;
      rig.hipsPositions[f * 3 + 1] = 0.9 + tri * 0.4;
    }
  }
  const r1 = runCase1FloorContact(rig.times, rig.bones, rig.boneRotations, rig.hipsPositions, 1, 0.9);
  const r7 = runCase7Balance(
    rig.times,
    rig.bones,
    rig.boneRotations,
    rig.hipsPositions,
    1,
    r1.posture,
  );
  assert.equal(r7.report.status, 'fixed');
  assert.ok(Number(r7.report.metrics['jumpArcsShaped']) >= 1);
});

test('Full pipeline runs in true dependency order (8->6->1->7->2->3->9->5->Recheck->4) within CPU budget', () => {
  const rig = makeTestRig(300, 30); // 10-second 30fps clip
  assert.equal(DEFAULT_AUTO_CLEANUP_CONFIG.enabled, false, 'Auto cleanup defaults to opt-in (false)');
  const res = runAutoCleanupPipeline({
    times: rig.times,
    bones: rig.bones,
    boneRotations: rig.boneRotations,
    hipsPositions: rig.hipsPositions,
    expressions: rig.expressions,
    limbScaleFactor: 1,
    sourceHipsHeight: 0.9,
    restHipsHeight: 0.9,
    appliedHipsScale: 1,
    aPoseAlignedBones: [],
    foldedUpperChest: false,
    mappingReport: rig.mappingReport,
    alreadyAppliedRootYawDeg: 0,
    config: { ...DEFAULT_AUTO_CLEANUP_CONFIG, enabled: true },
    bypassRaw: false,
  });

  const ids = res.report.cases.map((c) => c.id);
  assert.deepEqual(ids, [
    'case8',
    'case6',
    'case1',
    'case7',
    'case2',
    'case3',
    'case9',
    'case5',
    'floorRecheck',
    'case4',
  ]);
  assert.ok(res.report.computeMs < 500, `Expected fast CPU run, took ${res.report.computeMs}ms`);
  console.log(`300-frame full cleanup pipeline completed in ${res.report.computeMs} ms`);
});

test('Exact upstream ports: Eberly ellipse projection & Holden critically damped decay', () => {
  // 1. David Eberly DistPointHyperellipsoid.h (BSL-1.0)
  const [ex, ey] = closestPointOnEllipse2D(2.0, 1.5, 1.2, 0.6);
  const norm = (ex / 1.2) ** 2 + (ey / 0.6) ** 2;
  assert.ok(Math.abs(norm - 1) < 1e-9, `Projected point must lie strictly on ellipse boundary, got ${norm}`);
  assert.ok(ex > 0 && ey > 0);

  // 2. Daniel Holden spring.h (MIT): exact pose + velocity decay toward zero
  const x = new THREE.Vector3(1.0, -0.5, 0.25);
  const v = new THREE.Vector3(2.0, 0.5, -1.0);
  for (let i = 0; i < 60; i++) {
    decaySpringDamperExactVec3(x, v, 0.08, 1 / 60);
  }
  assert.ok(x.length() < 0.01, `Position offset should decay to ~0, got ${x.length()}`);
  assert.ok(v.length() < 0.05, `Velocity offset should decay to ~0, got ${v.length()}`);
});
