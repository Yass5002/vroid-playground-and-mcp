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

const SKELETON_EDGES: ReadonlyArray<[VRMHumanBoneName, VRMHumanBoneName, 'center' | 'left' | 'right']> = [
  ['hips', 'spine', 'center'],
  ['spine', 'chest', 'center'],
  ['chest', 'upperChest', 'center'],
  ['chest', 'neck', 'center'],
  ['upperChest', 'neck', 'center'],
  ['neck', 'head', 'center'],
  ['chest', 'leftShoulder', 'left'],
  ['leftShoulder', 'leftUpperArm', 'left'],
  ['leftUpperArm', 'leftLowerArm', 'left'],
  ['leftLowerArm', 'leftHand', 'left'],
  ['leftHand', 'leftMiddleProximal', 'left'],
  ['leftMiddleProximal', 'leftMiddleDistal', 'left'],
  ['chest', 'rightShoulder', 'right'],
  ['rightShoulder', 'rightUpperArm', 'right'],
  ['rightUpperArm', 'rightLowerArm', 'right'],
  ['rightLowerArm', 'rightHand', 'right'],
  ['rightHand', 'rightMiddleProximal', 'right'],
  ['rightMiddleProximal', 'rightMiddleDistal', 'right'],
  ['hips', 'leftUpperLeg', 'left'],
  ['leftUpperLeg', 'leftLowerLeg', 'left'],
  ['leftLowerLeg', 'leftFoot', 'left'],
  ['leftFoot', 'leftToes', 'left'],
  ['hips', 'rightUpperLeg', 'right'],
  ['rightUpperLeg', 'rightLowerLeg', 'right'],
  ['rightLowerLeg', 'rightFoot', 'right'],
  ['rightFoot', 'rightToes', 'right'],
];

const _pA = new THREE.Vector3();
const _pB = new THREE.Vector3();

function getBoneWorldPos(vrm: VRM, bone: VRMHumanBoneName, out: THREE.Vector3): boolean {
  const node =
    vrm.humanoid?.getRawBoneNode(bone) ?? vrm.humanoid?.getNormalizedBoneNode(bone) ?? null;
  if (!node) return false;
  node.getWorldPosition(out);
  return true;
}

function buildSkeletonOverlayGroup(vrm: VRM): { group: THREE.Group; dispose: () => void } {
  const group = new THREE.Group();
  group.name = 'DiagnosticSkeletonOverlay';
  const disposables: Array<{ dispose: () => void }> = [];

  const buckets: Record<'center' | 'left' | 'right', number[]> = {
    center: [],
    left: [],
    right: [],
  };

  const hasUpperChest = Boolean(
    vrm.humanoid?.getRawBoneNode('upperChest') ?? vrm.humanoid?.getNormalizedBoneNode('upperChest'),
  );
  const jointPositions = new Map<VRMHumanBoneName, THREE.Vector3>();

  for (const [from, to, side] of SKELETON_EDGES) {
    if (from === 'chest' && to === 'neck' && hasUpperChest) continue;
    if ((from === 'upperChest' || to === 'upperChest') && !hasUpperChest) continue;
    if (!getBoneWorldPos(vrm, from, _pA) || !getBoneWorldPos(vrm, to, _pB)) continue;

    buckets[side].push(_pA.x, _pA.y, _pA.z, _pB.x, _pB.y, _pB.z);
    if (!jointPositions.has(from)) jointPositions.set(from, _pA.clone());
    if (!jointPositions.has(to)) jointPositions.set(to, _pB.clone());
  }

  const sideColors: Record<'center' | 'left' | 'right', number> = {
    center: 0xf1f5f9, // Clean light neutral
    left: 0x3b82f6, // Standard Cobalt Blue (zero teal)
    right: 0xf59e0b, // Warm Amber
  };

  for (const side of ['center', 'left', 'right'] as const) {
    if (buckets[side].length === 0) continue;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(buckets[side], 3));
    const mat = new THREE.LineBasicMaterial({
      color: sideColors[side],
      depthTest: false,
      depthWrite: false,
    });
    const segs = new THREE.LineSegments(geo, mat);
    segs.renderOrder = 998;
    group.add(segs);
    disposables.push(geo, mat);
  }

  const jointGeo = new THREE.SphereGeometry(0.016, 10, 10);
  const normalJointMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    depthTest: false,
    depthWrite: false,
  });
  const clippedJointMat = new THREE.MeshBasicMaterial({
    color: 0xef233c,
    depthTest: false,
    depthWrite: false,
  });
  disposables.push(jointGeo, normalJointMat, clippedJointMat);

  for (const [, pos] of jointPositions) {
    const sphere = new THREE.Mesh(jointGeo, pos.y < -0.002 ? clippedJointMat : normalJointMat);
    sphere.position.copy(pos);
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
      // Solid muted base with polygon offset + crisp light wireframe overlay on top
      const solidBaseMat = new THREE.MeshBasicMaterial({
        color: 0x2d3239,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
        side: THREE.DoubleSide,
      });
      const wireMat = new THREE.MeshBasicMaterial({
        color: 0xe6edf5,
        wireframe: true,
        side: THREE.DoubleSide,
      });
      tempMaterials.push(solidBaseMat, wireMat);

      for (const mesh of avatarMeshes) {
        savedMaterials.push({ mesh, material: mesh.material });
        mesh.material = solidBaseMat;

        // Add skinned/non-skinned wireframe twin bound to the same skeleton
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
      skeletonOverlay = buildSkeletonOverlayGroup(vrm);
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
