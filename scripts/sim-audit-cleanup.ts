/**
 * Ground-truth 3D Skinned-Mesh Simulation & Telemetry Audit for Animation Auto-Polish / Auto-Cleanup.
 *
 * Loads real VRM avatars (including Crocs/heeled/tall/petite/SpringBone rigs) + real Mixamo binary FBX
 * clips + torture-test motion scenarios, binds them via the exact production `bindAnimationSourceToVrm`
 * + `THREE.AnimationMixer` + `vrm.update(dt)` playback loop at 60 fps, and measures:
 *   1. True SkinnedMesh vertex floor penetration (feet/shoes & full body)
 *   2. True vibration / jitter / popping metrics (hips Y/XZ acceleration & jerk, sign-flip buzz,
 *      bone angular acceleration spikes, forearm twist pops)
 *   3. True planted-foot sliding speed (anti-skate)
 *   4. True jump apex preservation (no slamming jumps into floor)
 *   5. True loop seam C0/C1 continuity (both at wrap seam AND inside blend window)
 *   6. True SpringBone stability with Case 4 guard enabled
 */
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils, type VRM } from '@pixiv/three-vrm';
import {
  analyzeMotionClip,
  DEFAULT_AUTO_CLEANUP_CONFIG,
  DEFAULT_RETARGET_CONFIG,
  detachSpringBoneGuard,
  normalizeRetargetConfig,
  parseFbxToSourceMotion,
  profileVrmAvatar,
  retargetSourceMotion,
  syncSpringBoneGuard,
  type RetargetConfig,
  type SourceMotion,
  type VrmHumanBoneName,
} from '../src/core/retarget';
import {
  bindAnimationSourceToVrm,
  extractTargetVrmRetargetHints,
  type ParsedAnimationSource,
} from '../src/engine/animationLoader';
import { measureRestSoleBaseline, type RestSoleBaseline } from '../src/engine/poseTelemetry';
import { createSkinnedSoleGrounder, sampleLiveSoleMinY } from '../src/engine/soleGrounder';

(globalThis as Record<string, unknown>).self = globalThis;
(globalThis as Record<string, unknown>).createImageBitmap = async () => ({
  width: 1,
  height: 1,
  close() {},
});

interface LoadedAvatar {
  name: string;
  vrm: VRM;
  root: THREE.Group;
  restSoleBaseline: RestSoleBaseline;
  soleGrounder: ReturnType<typeof createSkinnedSoleGrounder>;
  geometryProfile: ReturnType<typeof profileVrmAvatar>;
  bodyVertSamples: Array<{ mesh: THREE.SkinnedMesh; posAttr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute; idx: number }>;
}

async function loadRealAvatar(filePath: string): Promise<LoadedAvatar> {
  const buf = fs.readFileSync(filePath);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));
  const gltf = await loader.parseAsync(ab, '');
  const vrm = gltf.userData.vrm as VRM;
  VRMUtils.removeUnnecessaryVertices(gltf.scene);
  VRMUtils.combineSkeletons(gltf.scene);
  VRMUtils.rotateVRM0(vrm);

  const root = new THREE.Group();
  root.add(vrm.scene);
  root.updateMatrixWorld(true);
  vrm.update(0);
  root.updateMatrixWorld(true);

  let restSoleBaseline = measureRestSoleBaseline(vrm, root);
  const soleGrounder = createSkinnedSoleGrounder(vrm, root);
  if (soleGrounder.samples.length > 0 && Number.isFinite(soleGrounder.restMinY)) {
    const tmp = new THREE.Vector3();
    const getBoneY = (name: VrmHumanBoneName): number | null => {
      const node =
        vrm.humanoid?.getRawBoneNode(name) ?? vrm.humanoid?.getNormalizedBoneNode(name) ?? null;
      if (!node) return null;
      node.getWorldPosition(tmp);
      return Math.max(0, Math.min(0.25, tmp.y - soleGrounder.restMinY));
    };
    restSoleBaseline = {
      leftFootOffsetY: getBoneY('leftFoot') ?? restSoleBaseline.leftFootOffsetY,
      rightFootOffsetY: getBoneY('rightFoot') ?? restSoleBaseline.rightFootOffsetY,
      leftToesOffsetY: getBoneY('leftToes') ?? restSoleBaseline.leftToesOffsetY,
      rightToesOffsetY: getBoneY('rightToes') ?? restSoleBaseline.rightToesOffsetY,
    };
  }
  const geometryProfile = profileVrmAvatar(vrm);

  // Sample ~600 body skinned vertices across meshes for full-body floor penetration checks
  const bodyVertSamples: LoadedAvatar['bodyVertSamples'] = [];
  vrm.scene.traverse((obj) => {
    const sm = obj as THREE.SkinnedMesh;
    if (!sm.isSkinnedMesh || !sm.geometry || !sm.skeleton) return;
    const posAttr = sm.geometry.getAttribute('position') as
      | THREE.BufferAttribute
      | THREE.InterleavedBufferAttribute
      | undefined;
    if (!posAttr || posAttr.count === 0) return;
    const stride = Math.max(1, Math.floor(posAttr.count / 180));
    for (let i = 0; i < posAttr.count; i += stride) {
      bodyVertSamples.push({ mesh: sm, posAttr, idx: i });
    }
  });

  return {
    name: path.basename(filePath),
    vrm,
    root,
    restSoleBaseline,
    soleGrounder,
    geometryProfile,
    bodyVertSamples,
  };
}

function loadFbxSource(filePath: string, name: string): ParsedAnimationSource {
  const buf = fs.readFileSync(filePath);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const sourceMotion = parseFbxToSourceMotion(ab, path.basename(filePath));
  return {
    format: 'fbx',
    name,
    fileName: path.basename(filePath),
    sizeBytes: buf.byteLength,
    duration: sourceMotion.duration,
    boneCount: Object.keys(sourceMotion.nodes).length,
    expressionCount: 0,
    sourceMotion,
    retargetConfig: normalizeRetargetConfig(DEFAULT_RETARGET_CONFIG),
  };
}

/**
 * Builds synthetic native-VRM torture motion clips to test extreme edge cases
 * (toe-roll walk, jump arc, crouching/floorwork, heavy foot skate, deep arm-torso clip,
 * backward-facing + drift + spikes + jitter + loop seam).
 */
function buildTortureClip(
  kind: 'walk_skate_sink' | 'jump_arc' | 'arm_clip_and_jitter' | 'floor_work_kneel' | 'loop_seam_walk',
): ParsedAnimationSource {
  const fps = 30;
  const n = 90; // 3.0s
  const times = new Float64Array(n);
  for (let i = 0; i < n; i++) times[i] = i / fps;

  const restHipsY = 0.9;
  const boneNames: VrmHumanBoneName[] = [
    'hips', 'spine', 'chest', 'neck', 'head',
    'leftUpperArm', 'leftLowerArm', 'leftHand',
    'rightUpperArm', 'rightLowerArm', 'rightHand',
    'leftUpperLeg', 'leftLowerLeg', 'leftFoot', 'leftToes',
    'rightUpperLeg', 'rightLowerLeg', 'rightFoot', 'rightToes',
  ];
  const parentMap: Record<string, string | null> = {
    hips: null, spine: 'hips', chest: 'spine', neck: 'chest', head: 'neck',
    leftUpperArm: 'chest', leftLowerArm: 'leftUpperArm', leftHand: 'leftLowerArm',
    rightUpperArm: 'chest', rightLowerArm: 'rightUpperArm', rightHand: 'rightLowerArm',
    leftUpperLeg: 'hips', leftLowerLeg: 'leftUpperLeg', leftFoot: 'leftLowerLeg', leftToes: 'leftFoot',
    rightUpperLeg: 'hips', rightLowerLeg: 'rightUpperLeg', rightFoot: 'rightLowerLeg', rightToes: 'rightFoot',
  };
  const restOff: Record<string, [number, number, number]> = {
    hips: [0, 0.9, 0], spine: [0, 0.12, 0], chest: [0, 0.15, 0], neck: [0, 0.14, 0], head: [0, 0.08, 0],
    leftUpperArm: [0.16, 0.1, 0], leftLowerArm: [0.26, 0, 0], leftHand: [0.24, 0, 0],
    rightUpperArm: [-0.16, 0.1, 0], rightLowerArm: [-0.26, 0, 0], rightHand: [-0.24, 0, 0],
    leftUpperLeg: [0.09, -0.05, 0], leftLowerLeg: [0, -0.4, 0], leftFoot: [0, -0.38, 0], leftToes: [0, -0.05, 0.12],
    rightUpperLeg: [-0.09, -0.05, 0], rightLowerLeg: [0, -0.4, 0], rightFoot: [0, -0.38, 0], rightToes: [0, -0.05, 0.12],
  };

  const rotTracks = new Map<VrmHumanBoneName, Float32Array>();
  for (const b of boneNames) {
    const arr = new Float32Array(n * 4);
    for (let f = 0; f < n; f++) arr[f * 4 + 3] = 1;
    rotTracks.set(b, arr);
  }
  const hipsPos = new Float32Array(n * 3);
  const qTmp = new THREE.Quaternion();
  const eTmp = new THREE.Euler(0, 0, 0, 'XYZ');
  const setQ = (b: VrmHumanBoneName, f: number, rx: number, ry: number, rz: number) => {
    eTmp.set((rx * Math.PI) / 180, (ry * Math.PI) / 180, (rz * Math.PI) / 180, 'XYZ');
    qTmp.setFromEuler(eTmp);
    const arr = rotTracks.get(b)!;
    arr[f * 4] = qTmp.x;
    arr[f * 4 + 1] = qTmp.y;
    arr[f * 4 + 2] = qTmp.z;
    arr[f * 4 + 3] = qTmp.w;
  };

  for (let f = 0; f < n; f++) {
    const u = f / (n - 1);
    const phase = u * Math.PI * 4; // 2 cycles
    hipsPos[f * 3] = 0;
    hipsPos[f * 3 + 1] = restHipsY;
    hipsPos[f * 3 + 2] = 0;

    // Natural arms down at sides
    setQ('leftUpperArm', f, 0, 0, -68);
    setQ('rightUpperArm', f, 0, 0, 68);
    setQ('leftLowerArm', f, 0, -15, 0);
    setQ('rightLowerArm', f, 0, 15, 0);

    if (kind === 'walk_skate_sink') {
      // Striding walk with ankle pitch (heel-strike / toe-off!), gradual sink -4cm, and foot skating
      const stride = Math.sin(phase);
      const liftL = Math.max(0, Math.sin(phase));
      const liftR = Math.max(0, -Math.sin(phase));
      hipsPos[f * 3 + 1] = restHipsY - 0.03 - u * 0.045 + Math.abs(stride) * 0.015;
      hipsPos[f * 3 + 2] = u * 0.35; // forward slide
      setQ('leftUpperLeg', f, -stride * 22, 0, 0);
      setQ('leftLowerLeg', f, 8 + liftL * 42, 0, 0);
      setQ('leftFoot', f, stride * 24, 0, 0); // heel/toe pitch!
      setQ('rightUpperLeg', f, stride * 22, 0, 0);
      setQ('rightLowerLeg', f, 8 + liftR * 42, 0, 0);
      setQ('rightFoot', f, -stride * 24, 0, 0);
    } else if (kind === 'jump_arc') {
      // Standing -> crouch -> high jump (40cm) -> land
      if (f >= 20 && f < 30) {
        const c = Math.sin(((f - 20) / 10) * Math.PI);
        hipsPos[f * 3 + 1] = restHipsY - c * 0.14;
        setQ('leftUpperLeg', f, -c * 40, 0, 0);
        setQ('leftLowerLeg', f, c * 75, 0, 0);
        setQ('rightUpperLeg', f, -c * 40, 0, 0);
        setQ('rightLowerLeg', f, c * 75, 0, 0);
      } else if (f >= 30 && f <= 52) {
        const j = Math.sin(((f - 30) / 22) * Math.PI);
        hipsPos[f * 3 + 1] = restHipsY + j * 0.42;
        setQ('leftUpperLeg', f, -j * 25, 0, 0);
        setQ('leftLowerLeg', f, j * 55, 0, 0);
        setQ('rightUpperLeg', f, -j * 25, 0, 0);
        setQ('rightLowerLeg', f, j * 55, 0, 0);
      }
    } else if (kind === 'arm_clip_and_jitter') {
      // Arm sweeps through torso with forearm pronation + 2 glitches + micro jitter
      const sweep = Math.sin(u * Math.PI * 2);
      const jitter = ((f % 2 === 0 ? 1 : -1) * 1.4);
      const spike = f === 35 ? 48 : 0;
      hipsPos[f * 3 + 1] = restHipsY - 0.015;
      // Brush near & into chest around u = 0.25..0.55
      setQ('leftUpperArm', f, -15 + jitter, -45 - 35 * Math.max(0, sweep) + spike, -72 + jitter);
      setQ('leftLowerArm', f, 45, -75 - 40 * Math.max(0, sweep), 0); // 45° pronation twist!
      setQ('rightUpperArm', f, jitter, 10, 68 + jitter);
      setQ('rightLowerArm', f, -30, 20, 0);
      // Slight backward knee hyperextension at f=50
      if (f >= 48 && f <= 54) setQ('leftLowerLeg', f, -18, 0, 0);
    } else if (kind === 'floor_work_kneel') {
      // Smooth transition to kneeling on floor
      const k = Math.sin(Math.min(1, u * 1.5) * Math.PI * 0.5);
      hipsPos[f * 3 + 1] = restHipsY - k * 0.46; // dips knees near/below floor
      setQ('leftUpperLeg', f, -k * 15, 0, 0);
      setQ('leftLowerLeg', f, k * 110, 0, 0);
      setQ('rightUpperLeg', f, -k * 15, 0, 0);
      setQ('rightLowerLeg', f, k * 110, 0, 0);
      setQ('spine', f, k * 25, 0, 0);
    } else if (kind === 'loop_seam_walk') {
      // Almost-cyclic idle sway with 20° seam gap at end
      const s = Math.sin(u * Math.PI * 2);
      const drift = u * 18;
      setQ('spine', f, 4 + s * 6 + drift * 0.5, s * 8 + drift, 0);
      setQ('chest', f, s * 4, drift * 0.6, 0);
      hipsPos[f * 3] = s * 0.04 + u * 0.06;
      hipsPos[f * 3 + 1] = restHipsY - 0.008;
    }
  }

  const nodes: SourceMotion['nodes'] = {};
  for (const b of boneNames) {
    nodes[b] = {
      id: b,
      name: b,
      parentId: parentMap[b],
      childrenIds: boneNames.filter((c) => parentMap[c] === b),
      restLocalTranslation: restOff[b],
      restLocalRotationDeg: [0, 0, 0],
      preRotationDeg: [0, 0, 0],
      postRotationDeg: [0, 0, 0],
      rotationOrder: 'XYZ',
      nativeQuatTrack: { times: Float32Array.from(times), values: rotTracks.get(b)! },
      ...(b === 'hips' ? { nativePosTrack: { times: Float32Array.from(times), values: hipsPos } } : {}),
    };
  }

  const sourceMotion: SourceMotion = {
    format: 'vrma',
    name: kind,
    fileName: `${kind}.vrma`,
    isNativeVrm: true,
    restHipsHeight: restHipsY,
    unitScale: 1,
    coordBasisMatrix: [1, 0, 0, 0, 1, 0, 0, 0, 1],
    times,
    duration: times[n - 1],
    fpsEstimate: fps,
    rootNodeIds: ['hips'],
    nodes,
    orderedNodeIds: boneNames,
    hasAnimationCurves: true,
    curveCount: boneNames.length + 1,
  };

  return {
    format: 'vrma',
    name: kind,
    fileName: `${kind}.vrma`,
    sizeBytes: 0,
    duration: sourceMotion.duration,
    boneCount: boneNames.length,
    expressionCount: 0,
    sourceMotion,
    retargetConfig: normalizeRetargetConfig(DEFAULT_RETARGET_CONFIG),
  };
}

interface SimMetrics {
  minSoleMm: number;
  maxSoleMm: number;
  medianSoleMm: number;
  sinkFramesPct: number;
  minBodyMm: number;
  hipsYMaxAccMps2: number;
  hipsYRmsJerk: number;
  hipsYBuzzFlips: number;
  hipsXZMaxAccMps2: number;
  hipsXZRmsJerk: number;
  maxBoneAngAccDegPerFrame2: number;
  boneSnapCount: number; // frames where any bone angular accel > 8 deg/f^2
  worstSnapBone: string;
  forearmMaxTwistStepDeg: number;
  plantedFootSlideMps: number;
  maxHipsY: number;
  seamMaxDeg: number;
  seamInternalMaxStepDeg: number;
  springMaxJumpCm: number;
}

function simulateClipOnAvatar(
  avatar: LoadedAvatar,
  baseSource: ParsedAnimationSource,
  config: RetargetConfig,
): { metrics: SimMetrics; reportSummary: string } {
  const source: ParsedAnimationSource = {
    ...baseSource,
    retargetConfig: normalizeRetargetConfig(config),
    lastRetargeted: undefined,
  };

  // Reset pose & springbones
  avatar.vrm.humanoid?.resetNormalizedPose();
  avatar.vrm.scene.position.set(0, 0, 0);
  avatar.vrm.scene.rotation.set(0, 0, 0);
  avatar.root.updateMatrixWorld(true);
  avatar.vrm.update(0);
  avatar.vrm.springBoneManager?.reset();

  const case4Active = config.autoCleanup.enabled && config.autoCleanup.cases.case4SpringBones && !config.bypassRaw;
  syncSpringBoneGuard(avatar.vrm, avatar.geometryProfile, case4Active);

  const bound = bindAnimationSourceToVrm(
    source,
    avatar.vrm,
    source.name,
    avatar.restSoleBaseline,
    avatar.geometryProfile,
  );

  const mixer = new THREE.AnimationMixer(avatar.vrm.scene);
  const action = mixer.clipAction(bound.clip);
  action.setLoop(THREE.LoopRepeat, Infinity);
  action.play();

  const simFps = 60;
  const dt = 1 / simFps;
  const duration = Math.max(0.1, bound.duration);
  const steps = Math.min(360, Math.max(10, Math.round(duration * simFps)));

  const soleYs: number[] = [];
  const leftSoleYs: number[] = [];
  const rightSoleYs: number[] = [];
  const leftFootPos: THREE.Vector3[] = [];
  const rightFootPos: THREE.Vector3[] = [];
  const hipsYs: number[] = [];
  const hipsXs: number[] = [];
  const hipsZs: number[] = [];
  let minBodyY = Infinity;

  const trackedBones: VrmHumanBoneName[] = [
    'hips', 'spine', 'chest', 'leftUpperArm', 'leftLowerArm', 'rightUpperArm', 'rightLowerArm',
    'leftUpperLeg', 'leftLowerLeg', 'leftFoot', 'rightUpperLeg', 'rightLowerLeg', 'rightFoot',
  ];
  const boneQuatHist = new Map<VrmHumanBoneName, THREE.Quaternion[]>();
  for (const b of trackedBones) boneQuatHist.set(b, []);

  // Track springbone tip positions to detect explosion/jitter
  const springJoints = avatar.vrm.springBoneManager ? Array.from(avatar.vrm.springBoneManager.joints).slice(0, 24) : [];
  const prevSpringPos: THREE.Vector3[] = [];
  let springMaxJump = 0;

  const vTmp = new THREE.Vector3();
  const qTmp = new THREE.Quaternion();

  for (let s = 0; s <= steps; s++) {
    const t = Math.min(duration, s * dt);
    mixer.setTime(t);
    avatar.vrm.update(s === 0 ? 0 : dt);
    avatar.root.updateMatrixWorld(true);

    const sole = sampleLiveSoleMinY(avatar.soleGrounder);
    soleYs.push(sole.minY);
    leftSoleYs.push(sole.leftMinY);
    rightSoleYs.push(sole.rightMinY);

    const lfNode = avatar.vrm.humanoid?.getRawBoneNode('leftFoot');
    const rfNode = avatar.vrm.humanoid?.getRawBoneNode('rightFoot');
    const hipsNode = avatar.vrm.humanoid?.getRawBoneNode('hips') ?? avatar.vrm.humanoid?.getNormalizedBoneNode('hips');

    leftFootPos.push(lfNode ? lfNode.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3());
    rightFootPos.push(rfNode ? rfNode.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3());
    if (hipsNode) {
      hipsNode.getWorldPosition(vTmp);
      hipsXs.push(vTmp.x);
      hipsYs.push(vTmp.y);
      hipsZs.push(vTmp.z);
    } else {
      hipsXs.push(0);
      hipsYs.push(0);
      hipsZs.push(0);
    }

    // Full body skinned vertex min Y (sample every 2nd step for speed)
    if (s % 2 === 0) {
      for (let i = 0; i < avatar.bodyVertSamples.length; i++) {
        const bv = avatar.bodyVertSamples[i];
        vTmp.fromBufferAttribute(bv.posAttr, bv.idx);
        bv.mesh.applyBoneTransform(bv.idx, vTmp);
        vTmp.applyMatrix4(bv.mesh.matrixWorld);
        if (vTmp.y < minBodyY) minBodyY = vTmp.y;
      }
    }

    for (const b of trackedBones) {
      const node = avatar.vrm.humanoid?.getNormalizedBoneNode(b);
      if (node) {
        qTmp.copy(node.quaternion).normalize();
        boneQuatHist.get(b)!.push(qTmp.clone());
      }
    }

    // SpringBone stability after warmup (> 10 frames)
    for (let ji = 0; ji < springJoints.length; ji++) {
      const jNode = springJoints[ji].child ?? springJoints[ji].bone;
      jNode.getWorldPosition(vTmp);
      if (s > 12 && prevSpringPos[ji]) {
        const jump = vTmp.distanceTo(prevSpringPos[ji]);
        if (jump > springMaxJump) springMaxJump = jump;
      }
      prevSpringPos[ji] = vTmp.clone();
    }
  }

  detachSpringBoneGuard(avatar.vrm);

  // Compute sole stats
  const sortedSoles = [...soleYs].sort((a, b) => a - b);
  const minSoleM = sortedSoles[0] ?? 0;
  const maxSoleM = sortedSoles[sortedSoles.length - 1] ?? 0;
  const medianSoleM = sortedSoles[Math.floor(sortedSoles.length / 2)] ?? 0;
  const sinkCount = soleYs.filter((y) => y < -0.005).length;

  // Compute hips Y/XZ acceleration, jerk, and sign-flip buzz (at 60fps)
  let hipsYMaxAcc = 0;
  let hipsYJerkSq = 0;
  let hipsYJerkN = 0;
  let hipsYBuzzFlips = 0;
  let hipsXZMaxAcc = 0;
  let hipsXZJerkSq = 0;

  const dy: number[] = [];
  const ay: number[] = [];
  const axz: number[] = [];
  for (let i = 1; i < hipsYs.length; i++) dy.push(hipsYs[i] - hipsYs[i - 1]);
  for (let i = 1; i < dy.length; i++) {
    // Sign flip with non-trivial amplitude (> 0.4mm per 60fps step = 2.4cm/s reversal)
    if (dy[i] * dy[i - 1] < 0 && Math.min(Math.abs(dy[i]), Math.abs(dy[i - 1])) > 0.0004) {
      hipsYBuzzFlips++;
    }
  }
  for (let i = 1; i < hipsYs.length - 1; i++) {
    const accY = (hipsYs[i + 1] - 2 * hipsYs[i] + hipsYs[i - 1]) / (dt * dt);
    ay.push(accY);
    if (Math.abs(accY) > hipsYMaxAcc) hipsYMaxAcc = Math.abs(accY);

    const accX = (hipsXs[i + 1] - 2 * hipsXs[i] + hipsXs[i - 1]) / (dt * dt);
    const accZ = (hipsZs[i + 1] - 2 * hipsZs[i] + hipsZs[i - 1]) / (dt * dt);
    const magXZ = Math.hypot(accX, accZ);
    axz.push(magXZ);
    if (magXZ > hipsXZMaxAcc) hipsXZMaxAcc = magXZ;
  }
  for (let i = 1; i < ay.length; i++) {
    const jy = (ay[i] - ay[i - 1]) / dt;
    hipsYJerkSq += jy * jy;
    const jxz = (axz[i] - axz[i - 1]) / dt;
    hipsXZJerkSq += jxz * jxz;
    hipsYJerkN++;
  }

  // Bone angular acceleration & snapping + forearm twist step
  let maxBoneAngAcc = 0;
  let boneSnapCount = 0;
  let worstSnapBone = '-';
  let forearmMaxTwistStep = 0;
  let seamMaxDeg = 0;
  let seamInternalMaxStep = 0;

  const qDiff = new THREE.Quaternion();
  const qInv = new THREE.Quaternion();
  const quatDeg = (a: THREE.Quaternion, b: THREE.Quaternion) =>
    (2 * Math.acos(Math.min(1, Math.abs(a.dot(b)))) * 180) / Math.PI;

  for (const [b, hist] of boneQuatHist.entries()) {
    if (hist.length < 4) continue;
    const seamD = quatDeg(hist[0], hist[hist.length - 1]);
    if (seamD > seamMaxDeg) seamMaxDeg = seamD;

    const stepsDeg: number[] = [];
    for (let i = 1; i < hist.length; i++) {
      const sd = quatDeg(hist[i - 1], hist[i]);
      stepsDeg.push(sd);
      if (i > hist.length * 0.55 && sd > seamInternalMaxStep) seamInternalMaxStep = sd;
    }
    for (let i = 1; i < stepsDeg.length; i++) {
      // Signed-direction change via relative quaternion acceleration
      qInv.copy(hist[i]).invert();
      qDiff.multiplyQuaternions(hist[i + 1], qInv).normalize();
      const qStep1 = new THREE.Quaternion().copy(hist[i - 1]).invert().premultiply(hist[i]).normalize();
      const accDeg = quatDeg(qStep1, qDiff);
      if (accDeg > maxBoneAngAcc) {
        maxBoneAngAcc = accDeg;
        worstSnapBone = b;
      }
      if (accDeg > 5.0) boneSnapCount++;
    }

    if (b === 'leftLowerArm' || b === 'rightLowerArm') {
      const axis = b === 'leftLowerArm' ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(-1, 0, 0);
      const getTwistDeg = (q: THREE.Quaternion) => {
        const dot = q.x * axis.x + q.y * axis.y + q.z * axis.z;
        const len = Math.hypot(dot, q.w);
        if (len < 1e-6) return 0;
        let a = (2 * Math.atan2(dot / len, q.w / len) * 180) / Math.PI;
        if (a > 180) a -= 360;
        if (a < -180) a += 360;
        return a;
      };
      let prevT = getTwistDeg(hist[0]);
      for (let i = 1; i < hist.length; i++) {
        const curT = getTwistDeg(hist[i]);
        let dT = Math.abs(curT - prevT);
        if (dT > 180) dT = 360 - dT;
        if (dT > forearmMaxTwistStep) forearmMaxTwistStep = dT;
        prevT = curT;
      }
    }
  }

  // Planted foot slide speed (where actual skinned sole is within 2cm of floor)
  let slideSum = 0;
  let slideN = 0;
  for (let i = 1; i < soleYs.length; i++) {
    if (leftSoleYs[i] < 0.02 && leftSoleYs[i - 1] < 0.02) {
      const spd = Math.hypot(leftFootPos[i].x - leftFootPos[i - 1].x, leftFootPos[i].z - leftFootPos[i - 1].z) / dt;
      if (spd < 1.0) {
        slideSum += spd;
        slideN++;
      }
    }
    if (rightSoleYs[i] < 0.02 && rightSoleYs[i - 1] < 0.02) {
      const spd = Math.hypot(rightFootPos[i].x - rightFootPos[i - 1].x, rightFootPos[i].z - rightFootPos[i - 1].z) / dt;
      if (spd < 1.0) {
        slideSum += spd;
        slideN++;
      }
    }
  }

  const ac = bound.retargeted?.autoCleanupReport;
  const reportSummary = ac && ac.enabled
    ? ac.cases.map((c) => `${c.id}:${c.status}`).join(' ')
    : 'autoCleanup=off';

  return {
    reportSummary,
    metrics: {
      minSoleMm: Math.round(minSoleM * 10000) / 10,
      maxSoleMm: Math.round(maxSoleM * 10000) / 10,
      medianSoleMm: Math.round(medianSoleM * 10000) / 10,
      sinkFramesPct: Math.round((sinkCount / soleYs.length) * 1000) / 10,
      minBodyMm: Math.round(minBodyY * 10000) / 10,
      hipsYMaxAccMps2: Math.round(hipsYMaxAcc * 10) / 10,
      hipsYRmsJerk: Math.round(Math.sqrt(hipsYJerkSq / Math.max(1, hipsYJerkN)) * 10) / 10,
      hipsYBuzzFlips,
      hipsXZMaxAccMps2: Math.round(hipsXZMaxAcc * 10) / 10,
      hipsXZRmsJerk: Math.round(Math.sqrt(hipsXZJerkSq / Math.max(1, hipsYJerkN)) * 10) / 10,
      maxBoneAngAccDegPerFrame2: Math.round(maxBoneAngAcc * 100) / 100,
      boneSnapCount,
      worstSnapBone,
      forearmMaxTwistStepDeg: Math.round(forearmMaxTwistStep * 100) / 100,
      plantedFootSlideMps: Math.round((slideSum / Math.max(1, slideN)) * 1000) / 1000,
      maxHipsY: Math.round(Math.max(...hipsYs) * 1000) / 1000,
      seamMaxDeg: Math.round(seamMaxDeg * 10) / 10,
      seamInternalMaxStepDeg: Math.round(seamInternalMaxStep * 100) / 100,
      springMaxJumpCm: Math.round(springMaxJump * 1000) / 10,
    },
  };
}

async function main() {
  const avatarPaths = [
    '/srv/workspace/projects/vr-avatars/avatars/yani-neko/exports/Yani_Neko.vrm',
    '/srv/workspace/projects/vr-avatars/library/bases/base_female_petite_slender_113cm.vrm',
  ];
  const avatars = await Promise.all(avatarPaths.map(loadRealAvatar));

  const clips: ParsedAnimationSource[] = [
    loadFbxSource('fixtures/Blow_A_Kiss_09d28cea.txt', 'Blow_A_Kiss'),
    loadFbxSource('fixtures/Sad_Idle_3bd88ec7.txt', 'Sad_Idle'),
    buildTortureClip('walk_skate_sink'),
    buildTortureClip('jump_arc'),
    buildTortureClip('arm_clip_and_jitter'),
    buildTortureClip('floor_work_kneel'),
    buildTortureClip('loop_seam_walk'),
  ];

  for (const av of avatars) {
    console.log(`\n==================== AVATAR: ${av.name} (hipsY=${av.geometryProfile.restHipsY}m, soleL=${(av.restSoleBaseline.leftFootOffsetY ?? 0).toFixed(3)}m) ====================`);
    for (const clip of clips) {
      const rawCfg = normalizeRetargetConfig({ ...DEFAULT_RETARGET_CONFIG, bypassRaw: true });
      const cleanCfg = normalizeRetargetConfig({
        ...DEFAULT_RETARGET_CONFIG,
        autoCleanup: { ...DEFAULT_AUTO_CLEANUP_CONFIG, enabled: true },
      });

      // Also simulate clicking "Auto-Polish"
      const hints = extractTargetVrmRetargetHints(av.vrm, av.restSoleBaseline, av.geometryProfile);
      const rawRetargeted = retargetSourceMotion(clip.sourceMotion!, rawCfg, hints);
      const diag = analyzeMotionClip(rawRetargeted, { format: clip.format, evaluatedAs: 'raw', targetVrmHints: hints });
      const autoPolishCfg = normalizeRetargetConfig({
        ...DEFAULT_RETARGET_CONFIG,
        ...diag.recommendedPatch,
        bypassRaw: false,
      });

      const rRaw = simulateClipOnAvatar(av, clip, rawCfg);
      const rPolish = simulateClipOnAvatar(av, clip, autoPolishCfg);
      const rClean = simulateClipOnAvatar(av, clip, cleanCfg);

      const fmt = (tag: string, m: SimMetrics) =>
        `  ${tag.padEnd(11)} sole=[${String(m.minSoleMm).padStart(6)}..${String(m.maxSoleMm).padStart(6)}]mm (sink=${String(m.sinkFramesPct).padStart(4)}%, bodyMin=${String(m.minBodyMm).padStart(6)}mm) | hipsYAcc=${String(m.hipsYMaxAccMps2).padStart(5)} jerk=${String(m.hipsYRmsJerk).padStart(5)} flips=${String(m.hipsYBuzzFlips).padStart(2)} | XZAcc=${String(m.hipsXZMaxAccMps2).padStart(5)} | boneAcc=${String(m.maxBoneAngAccDegPerFrame2).padStart(5)}°(${m.worstSnapBone}, snaps=${m.boneSnapCount}) twist=${m.forearmMaxTwistStepDeg}° | slide=${m.plantedFootSlideMps}m/s | seam=${m.seamMaxDeg}° | spring=${m.springMaxJumpCm}cm`;

      console.log(`\n[CLIP] ${clip.name}`);
      console.log(fmt('RAW', rRaw.metrics));
      console.log(fmt('AUTO-POLISH', rPolish.metrics));
      console.log(fmt('AUTOCLEAN', rClean.metrics));
      console.log(`  CASES: ${rClean.reportSummary}`);
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
