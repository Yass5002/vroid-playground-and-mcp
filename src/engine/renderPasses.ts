import * as THREE from 'three';
import type { VRM, VRMHumanBoneName } from '@pixiv/three-vrm';
import type { ScreenshotPass } from '../core';

const CLEARANCE_VERTEX_SHADER = /* glsl */ `
#include <common>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>

varying vec3 vWorldPos;
varying vec3 vWorldNormal;

void main() {
  #include <beginnormal_vertex>
  #include <morphnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>

  #include <begin_vertex>
  #include <morphtarget_vertex>
  #include <skinning_vertex>

  vec4 wp = modelMatrix * vec4(transformed, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const CLEARANCE_FRAGMENT_SHADER = /* glsl */ `
uniform vec4 uClipSphereA;
uniform vec4 uClipSphereB;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

void main() {
  vec3 n = normalize(vWorldNormal);
  // Flat even hemisphere shade so anatomy remains clearly readable
  float hemi = 0.55 + 0.45 * clamp(n.y * 0.5 + 0.5, 0.0, 1.0);
  float rim = 0.82 + 0.18 * abs(n.z);

  vec3 baseCol = vec3(0.56, 0.60, 0.65) * hemi * rim;
  vec3 warnCol = vec3(0.95, 0.62, 0.12) * (0.75 + 0.25 * hemi);
  vec3 redCol = vec3(0.95, 0.16, 0.22);

  float y = vWorldPos.y;
  vec3 col = baseCol;

  if (y < -0.001) {
    // Under floor: bright red with 2 cm depth contour bands
    float band = step(0.5, fract(abs(y) / 0.02));
    col = mix(redCol, vec3(1.0, 0.38, 0.38), band * 0.25);
  } else if (y < 0.04) {
    // Near floor clearance zone (0..4 cm)
    float t = smoothstep(0.0, 0.04, y);
    col = mix(warnCol, baseCol, t);
  }

  // Highlight active self-clipping zones (e.g. hand penetrating torso core)
  if (uClipSphereA.w > 0.001) {
    float dA = length(vWorldPos - uClipSphereA.xyz);
    if (dA < uClipSphereA.w) {
      float f = 1.0 - smoothstep(uClipSphereA.w * 0.45, uClipSphereA.w, dA);
      col = mix(col, redCol, clamp(0.65 + 0.35 * f, 0.0, 1.0));
    }
  }
  if (uClipSphereB.w > 0.001) {
    float dB = length(vWorldPos - uClipSphereB.xyz);
    if (dB < uClipSphereB.w) {
      float f = 1.0 - smoothstep(uClipSphereB.w * 0.45, uClipSphereB.w, dB);
      col = mix(col, redCol, clamp(0.65 + 0.35 * f, 0.0, 1.0));
    }
  }

  gl_FragColor = vec4(col, 1.0);
}
`;

// Full humanoid skeleton edges including shoulders, clavicles, and all finger chains
// so shoulders, fingers, and skirts can be inspected accurately in Wireframe & Skeleton modes.
const SKELETON_EDGES: ReadonlyArray<[VRMHumanBoneName, VRMHumanBoneName, 'center' | 'left' | 'right']> = [
  ['hips', 'spine', 'center'],
  ['spine', 'chest', 'center'],
  ['chest', 'upperChest', 'center'],
  ['chest', 'neck', 'center'],
  ['upperChest', 'neck', 'center'],
  ['neck', 'head', 'center'],

  // Left arm + shoulder + full finger chains
  ['chest', 'leftShoulder', 'left'],
  ['upperChest', 'leftShoulder', 'left'],
  ['leftShoulder', 'leftUpperArm', 'left'],
  ['leftUpperArm', 'leftLowerArm', 'left'],
  ['leftLowerArm', 'leftHand', 'left'],
  ['leftHand', 'leftThumbMetacarpal', 'left'],
  ['leftThumbMetacarpal', 'leftThumbProximal', 'left'],
  ['leftThumbProximal', 'leftThumbDistal', 'left'],
  ['leftHand', 'leftIndexProximal', 'left'],
  ['leftIndexProximal', 'leftIndexIntermediate', 'left'],
  ['leftIndexIntermediate', 'leftIndexDistal', 'left'],
  ['leftHand', 'leftMiddleProximal', 'left'],
  ['leftMiddleProximal', 'leftMiddleIntermediate', 'left'],
  ['leftMiddleIntermediate', 'leftMiddleDistal', 'left'],
  ['leftHand', 'leftRingProximal', 'left'],
  ['leftRingProximal', 'leftRingIntermediate', 'left'],
  ['leftRingIntermediate', 'leftRingDistal', 'left'],
  ['leftHand', 'leftLittleProximal', 'left'],
  ['leftLittleProximal', 'leftLittleIntermediate', 'left'],
  ['leftLittleIntermediate', 'leftLittleDistal', 'left'],

  // Right arm + shoulder + full finger chains
  ['chest', 'rightShoulder', 'right'],
  ['upperChest', 'rightShoulder', 'right'],
  ['rightShoulder', 'rightUpperArm', 'right'],
  ['rightUpperArm', 'rightLowerArm', 'right'],
  ['rightLowerArm', 'rightHand', 'right'],
  ['rightHand', 'rightThumbMetacarpal', 'right'],
  ['rightThumbMetacarpal', 'rightThumbProximal', 'right'],
  ['rightThumbProximal', 'rightThumbDistal', 'right'],
  ['rightHand', 'rightIndexProximal', 'right'],
  ['rightIndexProximal', 'rightIndexIntermediate', 'right'],
  ['rightIndexIntermediate', 'rightIndexDistal', 'right'],
  ['rightHand', 'rightMiddleProximal', 'right'],
  ['rightMiddleProximal', 'rightMiddleIntermediate', 'right'],
  ['rightMiddleIntermediate', 'rightMiddleDistal', 'right'],
  ['rightHand', 'rightRingProximal', 'right'],
  ['rightRingProximal', 'rightRingIntermediate', 'right'],
  ['rightRingIntermediate', 'rightRingDistal', 'right'],
  ['rightHand', 'rightLittleProximal', 'right'],
  ['rightLittleProximal', 'rightLittleIntermediate', 'right'],
  ['rightLittleIntermediate', 'rightLittleDistal', 'right'],

  // Legs
  ['hips', 'leftUpperLeg', 'left'],
  ['leftUpperLeg', 'leftLowerLeg', 'left'],
  ['leftLowerLeg', 'leftFoot', 'left'],
  ['leftFoot', 'leftToes', 'left'],
  ['hips', 'rightUpperLeg', 'right'],
  ['rightUpperLeg', 'rightLowerLeg', 'right'],
  ['rightLowerLeg', 'rightFoot', 'right'],
  ['rightFoot', 'rightToes', 'right'],
];

const FINGER_BONES = new Set<VRMHumanBoneName>([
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
]);

const _pA = new THREE.Vector3();
const _pB = new THREE.Vector3();
const _dummyMatrix = new THREE.Matrix4();
const _dummyQuat = new THREE.Quaternion();
const _dummyScale = new THREE.Vector3();

function getBoneWorldPos(vrm: VRM, bone: VRMHumanBoneName, out: THREE.Vector3): boolean {
  const node =
    vrm.humanoid?.getRawBoneNode(bone) ?? vrm.humanoid?.getNormalizedBoneNode(bone) ?? null;
  if (!node) return false;
  node.getWorldPosition(out);
  return true;
}

function getActiveSkeletonEdges(
  vrm: VRM,
): Array<[VRMHumanBoneName, VRMHumanBoneName, 'center' | 'left' | 'right']> {
  const hasUpperChest = Boolean(
    vrm.humanoid?.getRawBoneNode('upperChest') ?? vrm.humanoid?.getNormalizedBoneNode('upperChest'),
  );
  const edges: Array<[VRMHumanBoneName, VRMHumanBoneName, 'center' | 'left' | 'right']> = [];
  for (const edge of SKELETON_EDGES) {
    const [from, to] = edge;
    if (
      hasUpperChest &&
      from === 'chest' &&
      (to === 'neck' || to === 'leftShoulder' || to === 'rightShoulder')
    ) {
      continue;
    }
    if (!hasUpperChest && (from === 'upperChest' || to === 'upperChest')) continue;
    if (getBoneWorldPos(vrm, from, _pA) && getBoneWorldPos(vrm, to, _pB)) {
      edges.push(edge);
    }
  }
  return edges;
}

function buildSkeletonOverlayGroup(
  vrm: VRM,
  style: 'skeleton' | 'wireframe' = 'skeleton',
): { group: THREE.Group; dispose: () => void } {
  const group = new THREE.Group();
  group.name = 'DiagnosticSkeletonOverlay';
  const disposables: Array<{ dispose: () => void }> = [];

  const buckets: Record<'center' | 'left' | 'right', number[]> = {
    center: [],
    left: [],
    right: [],
  };

  const jointPositions = new Map<VRMHumanBoneName, THREE.Vector3>();
  const activeEdges = getActiveSkeletonEdges(vrm);

  for (const [from, to, side] of activeEdges) {
    if (!getBoneWorldPos(vrm, from, _pA) || !getBoneWorldPos(vrm, to, _pB)) continue;
    buckets[side].push(_pA.x, _pA.y, _pA.z, _pB.x, _pB.y, _pB.z);
    if (!jointPositions.has(from)) jointPositions.set(from, _pA.clone());
    if (!jointPositions.has(to)) jointPositions.set(to, _pB.clone());
  }

  // Zero amber in 3D skeleton — amber (#FFB547) is reserved exclusively for EYE/MOUTH tag
  const sideColors: Record<'center' | 'left' | 'right', number> =
    style === 'wireframe'
      ? {
          center: 0x4fd1c5,
          left: 0x4fd1c5,
          right: 0x4fd1c5,
        }
      : {
          center: 0xf1f5f9,
          left: 0x4fd1c5,
          right: 0x94a3b8,
        };

  for (const side of ['center', 'left', 'right'] as const) {
    if (buckets[side].length === 0) continue;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(buckets[side], 3));
    const mat = new THREE.LineBasicMaterial({
      color: sideColors[side],
      transparent: true,
      opacity: style === 'wireframe' ? 0.88 : 0.96,
      depthTest: false,
      depthWrite: false,
    });
    const segs = new THREE.LineSegments(geo, mat);
    segs.renderOrder = 998;
    group.add(segs);
    disposables.push(geo, mat);
  }

  const jointGeo = new THREE.SphereGeometry(1, 8, 8);
  const normalJointMat = new THREE.MeshBasicMaterial({
    color: style === 'wireframe' ? 0x4fd1c5 : 0xf1f5f9,
    depthTest: false,
    depthWrite: false,
  });
  const clippedJointMat = new THREE.MeshBasicMaterial({
    color: 0xef4444,
    depthTest: false,
    depthWrite: false,
  });
  disposables.push(jointGeo, normalJointMat, clippedJointMat);

  for (const [bone, pos] of jointPositions) {
    const r = FINGER_BONES.has(bone) ? 0.0055 : style === 'wireframe' ? 0.011 : 0.014;
    const sphere = new THREE.Mesh(jointGeo, pos.y < -0.002 ? clippedJointMat : normalJointMat);
    sphere.position.copy(pos);
    sphere.scale.setScalar(r);
    sphere.renderOrder = 999;
    group.add(sphere);
  }

  return {
    group,
    dispose() {
      for (const item of disposables) item.dispose();
    },
  };
}

/**
 * Persistent zero-allocation live wireframe + joint structure overlay controller
 * so toggling the floating Wireframe button stays silky smooth at 60fps during playback.
 */
export class LiveWireframeController {
  private active = false;
  private boundVrm: VRM | null = null;
  private savedMaterials: Array<{ mesh: THREE.Mesh; material: THREE.Material | THREE.Material[] }> = [];
  private wireTwins: Array<{ source: THREE.Mesh; twin: THREE.Mesh }> = [];
  private solidBaseMat: THREE.MeshBasicMaterial | null = null;
  private wireMat: THREE.MeshBasicMaterial | null = null;

  private jointGroup: THREE.Group | null = null;
  private boneEdges: Array<[VRMHumanBoneName, VRMHumanBoneName]> = [];
  private jointBones: VRMHumanBoneName[] = [];
  private boneLines: THREE.LineSegments | null = null;
  private bonePosAttr: THREE.BufferAttribute | null = null;
  private boneLineMat: THREE.LineBasicMaterial | null = null;
  private jointInstances: THREE.InstancedMesh | null = null;
  private jointGeo: THREE.SphereGeometry | null = null;
  private jointMat: THREE.MeshBasicMaterial | null = null;

  public isActive(): boolean {
    return this.active;
  }

  public sync(scene: THREE.Scene, avatarRoot: THREE.Object3D, vrm: VRM | null, enabled: boolean): void {
    if (!enabled || !vrm) {
      if (this.active) this.detach(scene);
      return;
    }
    if (!this.active || this.boundVrm !== vrm) {
      if (this.active) this.detach(scene);
      this.attach(scene, avatarRoot, vrm);
    }
    this.updateFrame(vrm);
  }

  private attach(scene: THREE.Scene, avatarRoot: THREE.Object3D, vrm: VRM): void {
    this.active = true;
    this.boundVrm = vrm;

    this.solidBaseMat = new THREE.MeshBasicMaterial({
      color: 0x232830,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
      side: THREE.DoubleSide,
    });
    this.wireMat = new THREE.MeshBasicMaterial({
      color: 0xd8e2ee,
      wireframe: true,
      transparent: true,
      opacity: 0.44,
      side: THREE.DoubleSide,
    });

    const avatarMeshes: THREE.Mesh[] = [];
    avatarRoot.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        avatarMeshes.push(obj as THREE.Mesh);
      }
    });

    for (const mesh of avatarMeshes) {
      this.savedMaterials.push({ mesh, material: mesh.material });
      mesh.material = this.solidBaseMat;

      let twin: THREE.Mesh;
      if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) {
        const sm = mesh as THREE.SkinnedMesh;
        const skinnedWire = new THREE.SkinnedMesh(sm.geometry, this.wireMat);
        skinnedWire.bind(sm.skeleton, sm.bindMatrix);
        skinnedWire.morphTargetInfluences = sm.morphTargetInfluences;
        skinnedWire.morphTargetDictionary = sm.morphTargetDictionary;
        twin = skinnedWire;
      } else {
        twin = new THREE.Mesh(mesh.geometry, this.wireMat);
        twin.morphTargetInfluences = mesh.morphTargetInfluences;
        twin.morphTargetDictionary = mesh.morphTargetDictionary;
      }
      twin.matrixAutoUpdate = false;
      twin.matrix.copy(mesh.matrix);
      twin.matrixWorld.copy(mesh.matrixWorld);
      twin.frustumCulled = false;
      twin.renderOrder = 20;
      if (mesh.parent) {
        mesh.parent.add(twin);
        this.wireTwins.push({ source: mesh, twin });
      }
    }

    // Build reusable joint structure lines + instanced joint spheres
    const edges = getActiveSkeletonEdges(vrm);
    this.boneEdges = edges.map(([a, b]) => [a, b]);
    const boneSet = new Set<VRMHumanBoneName>();
    for (const [a, b] of this.boneEdges) {
      boneSet.add(a);
      boneSet.add(b);
    }
    this.jointBones = Array.from(boneSet);

    this.jointGroup = new THREE.Group();
    this.jointGroup.name = 'LiveWireframeJoints';

    if (this.boneEdges.length > 0) {
      const arr = new Float32Array(this.boneEdges.length * 6);
      this.bonePosAttr = new THREE.BufferAttribute(arr, 3);
      this.bonePosAttr.setUsage(THREE.DynamicDrawUsage);
      const lineGeo = new THREE.BufferGeometry();
      lineGeo.setAttribute('position', this.bonePosAttr);
      this.boneLineMat = new THREE.LineBasicMaterial({
        color: 0x4fd1c5,
        transparent: true,
        opacity: 0.88,
        depthTest: false,
        depthWrite: false,
      });
      this.boneLines = new THREE.LineSegments(lineGeo, this.boneLineMat);
      this.boneLines.frustumCulled = false;
      this.boneLines.renderOrder = 998;
      this.jointGroup.add(this.boneLines);
    }

    if (this.jointBones.length > 0) {
      this.jointGeo = new THREE.SphereGeometry(1, 8, 8);
      this.jointMat = new THREE.MeshBasicMaterial({
        color: 0x4fd1c5,
        depthTest: false,
        depthWrite: false,
      });
      this.jointInstances = new THREE.InstancedMesh(
        this.jointGeo,
        this.jointMat,
        this.jointBones.length,
      );
      this.jointInstances.frustumCulled = false;
      this.jointInstances.renderOrder = 999;
      this.jointGroup.add(this.jointInstances);
    }

    scene.add(this.jointGroup);
  }

  public updateFrame(vrm: VRM | null): void {
    if (!this.active || !vrm) return;

    for (const { source, twin } of this.wireTwins) {
      twin.visible = source.visible;
      twin.matrix.copy(source.matrix);
      twin.matrixWorld.copy(source.matrixWorld);
      twin.morphTargetInfluences = source.morphTargetInfluences;
    }

    if (this.bonePosAttr && this.boneEdges.length > 0) {
      const arr = this.bonePosAttr.array as Float32Array;
      for (let i = 0; i < this.boneEdges.length; i++) {
        const [from, to] = this.boneEdges[i];
        const okA = getBoneWorldPos(vrm, from, _pA);
        const okB = getBoneWorldPos(vrm, to, _pB);
        const base = i * 6;
        if (okA && okB) {
          arr[base] = _pA.x;
          arr[base + 1] = _pA.y;
          arr[base + 2] = _pA.z;
          arr[base + 3] = _pB.x;
          arr[base + 4] = _pB.y;
          arr[base + 5] = _pB.z;
        }
      }
      this.bonePosAttr.needsUpdate = true;
    }

    if (this.jointInstances && this.jointBones.length > 0) {
      for (let i = 0; i < this.jointBones.length; i++) {
        const bone = this.jointBones[i];
        if (getBoneWorldPos(vrm, bone, _pA)) {
          const r = FINGER_BONES.has(bone) ? 0.0055 : 0.011;
          _dummyScale.setScalar(r);
          _dummyMatrix.compose(_pA, _dummyQuat, _dummyScale);
        } else {
          _dummyScale.setScalar(0);
          _dummyMatrix.compose(_pA, _dummyQuat, _dummyScale);
        }
        this.jointInstances.setMatrixAt(i, _dummyMatrix);
      }
      this.jointInstances.instanceMatrix.needsUpdate = true;
    }
  }

  public detach(scene: THREE.Scene): void {
    for (const entry of this.savedMaterials) {
      entry.mesh.material = entry.material;
    }
    this.savedMaterials = [];

    for (const { twin } of this.wireTwins) {
      twin.parent?.remove(twin);
    }
    this.wireTwins = [];

    if (this.jointGroup) {
      scene.remove(this.jointGroup);
      this.jointGroup = null;
    }
    if (this.boneLines) {
      this.boneLines.geometry.dispose();
      this.boneLines = null;
    }
    this.bonePosAttr = null;
    this.boneLineMat?.dispose();
    this.boneLineMat = null;

    this.jointInstances?.dispose();
    this.jointInstances = null;
    this.jointGeo?.dispose();
    this.jointGeo = null;
    this.jointMat?.dispose();
    this.jointMat = null;

    this.solidBaseMat?.dispose();
    this.solidBaseMat = null;
    this.wireMat?.dispose();
    this.wireMat = null;

    this.boneEdges = [];
    this.jointBones = [];
    this.boundVrm = null;
    this.active = false;
  }
}

/**
 * Computes optional self-clipping spheres for the clearance pass if either hand
 * is penetrating close inside the torso core (chest/spine/hips).
 */
function computeSelfClipSpheres(vrm: VRM | null): [THREE.Vector4, THREE.Vector4] {
  const zeroA = new THREE.Vector4(0, 0, 0, 0);
  const zeroB = new THREE.Vector4(0, 0, 0, 0);
  if (!vrm) return [zeroA, zeroB];

  const torsoCenters: THREE.Vector3[] = [];
  for (const b of ['spine', 'chest', 'upperChest', 'hips'] as const) {
    if (getBoneWorldPos(vrm, b, _pA)) {
      torsoCenters.push(_pA.clone());
    }
  }
  if (torsoCenters.length === 0) return [zeroA, zeroB];

  const checkHand = (handBone: VRMHumanBoneName, out: THREE.Vector4) => {
    if (!getBoneWorldPos(vrm, handBone, _pB)) return;
    for (const tc of torsoCenters) {
      const dist = _pB.distanceTo(tc);
      // Flag severe core penetration (< 9 cm from spine/chest centerline)
      if (dist < 0.09) {
        out.set(_pB.x, _pB.y, _pB.z, 0.085);
        return;
      }
    }
  };

  checkHand('leftHand', zeroA);
  checkHand('rightHand', zeroB);
  return [zeroA, zeroB];
}

/**
 * Executes a single identically framed render of the scene in the requested
 * diagnostic pass (`beauty`, `wireframe`, `normals`, `skeleton`, or `clearance`),
 * guaranteeing complete restoration of every avatar material and scene flag.
 */
export function renderSceneForPass(params: {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.Camera;
  avatarRoot: THREE.Object3D;
  vrm: VRM | null;
  pass: ScreenshotPass;
  hideTransformHelper?: THREE.Object3D | null;
}): void {
  const { renderer, scene, camera, avatarRoot, vrm, pass, hideTransformHelper } = params;

  const prevHelperVis = hideTransformHelper ? hideTransformHelper.visible : false;
  if (hideTransformHelper) hideTransformHelper.visible = false;

  if (pass === 'beauty' || !vrm) {
    try {
      renderer.render(scene, camera);
    } finally {
      if (hideTransformHelper) hideTransformHelper.visible = prevHelperVis;
    }
    return;
  }

  const savedMaterials: Array<{ mesh: THREE.Mesh; material: THREE.Material | THREE.Material[] }> = [];
  const tempObjects: THREE.Object3D[] = [];
  const tempMaterials: THREE.Material[] = [];
  let skeletonOverlay: { group: THREE.Group; dispose: () => void } | null = null;

  try {
    const avatarMeshes: THREE.Mesh[] = [];
    avatarRoot.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        avatarMeshes.push(obj as THREE.Mesh);
      }
    });

    if (pass === 'normals') {
      const normalMat = new THREE.MeshNormalMaterial({
        side: THREE.DoubleSide,
      });
      tempMaterials.push(normalMat);
      for (const mesh of avatarMeshes) {
        savedMaterials.push({ mesh, material: mesh.material });
        mesh.material = normalMat;
      }
      renderer.render(scene, camera);
    } else if (pass === 'wireframe') {
      // Dark muted solid base + crisp wireframe mesh + full joint structure (shoulders, fingers, skirts)
      const solidBaseMat = new THREE.MeshBasicMaterial({
        color: 0x232830,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
        side: THREE.DoubleSide,
      });
      const wireMat = new THREE.MeshBasicMaterial({
        color: 0xd8e2ee,
        wireframe: true,
        transparent: true,
        opacity: 0.44,
        side: THREE.DoubleSide,
      });
      tempMaterials.push(solidBaseMat, wireMat);

      for (const mesh of avatarMeshes) {
        savedMaterials.push({ mesh, material: mesh.material });
        mesh.material = solidBaseMat;

        let wireOverlay: THREE.Mesh;
        if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) {
          const sm = mesh as THREE.SkinnedMesh;
          const skinnedWire = new THREE.SkinnedMesh(sm.geometry, wireMat);
          skinnedWire.bind(sm.skeleton, sm.bindMatrix);
          skinnedWire.morphTargetInfluences = sm.morphTargetInfluences;
          skinnedWire.morphTargetDictionary = sm.morphTargetDictionary;
          wireOverlay = skinnedWire;
        } else {
          wireOverlay = new THREE.Mesh(mesh.geometry, wireMat);
          wireOverlay.morphTargetInfluences = mesh.morphTargetInfluences;
          wireOverlay.morphTargetDictionary = mesh.morphTargetDictionary;
        }
        wireOverlay.matrixAutoUpdate = false;
        wireOverlay.matrix.copy(mesh.matrix);
        wireOverlay.matrixWorld.copy(mesh.matrixWorld);
        wireOverlay.frustumCulled = false;
        wireOverlay.renderOrder = 20;
        if (mesh.parent) {
          mesh.parent.add(wireOverlay);
          tempObjects.push(wireOverlay);
        }
      }
      skeletonOverlay = buildSkeletonOverlayGroup(vrm, 'wireframe');
      scene.add(skeletonOverlay.group);
      renderer.render(scene, camera);
    } else if (pass === 'skeleton') {
      const ghostMat = new THREE.MeshBasicMaterial({
        color: 0x2b3038,
        transparent: true,
        opacity: 0.28,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      tempMaterials.push(ghostMat);
      for (const mesh of avatarMeshes) {
        savedMaterials.push({ mesh, material: mesh.material });
        mesh.material = ghostMat;
      }
      skeletonOverlay = buildSkeletonOverlayGroup(vrm, 'skeleton');
      scene.add(skeletonOverlay.group);
      renderer.render(scene, camera);
    } else if (pass === 'clearance') {
      const [clipA, clipB] = computeSelfClipSpheres(vrm);
      const clearanceMat = new THREE.ShaderMaterial({
        vertexShader: CLEARANCE_VERTEX_SHADER,
        fragmentShader: CLEARANCE_FRAGMENT_SHADER,
        side: THREE.DoubleSide,
        uniforms: {
          uClipSphereA: { value: clipA },
          uClipSphereB: { value: clipB },
        },
      });
      tempMaterials.push(clearanceMat);
      for (const mesh of avatarMeshes) {
        savedMaterials.push({ mesh, material: mesh.material });
        mesh.material = clearanceMat;
      }
      renderer.render(scene, camera);
    }
  } finally {
    for (const entry of savedMaterials) {
      entry.mesh.material = entry.material;
    }
    for (const obj of tempObjects) {
      obj.parent?.remove(obj);
    }
    if (skeletonOverlay) {
      scene.remove(skeletonOverlay.group);
      skeletonOverlay.dispose();
    }
    for (const mat of tempMaterials) {
      mat.dispose();
    }
    if (hideTransformHelper) hideTransformHelper.visible = prevHelperVis;
  }
}
