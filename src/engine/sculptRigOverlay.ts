import * as THREE from 'three';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import type { VRM } from '@pixiv/three-vrm';
import {
  PBIK_EFFECTOR_IDS,
  PBIK_POLE_IDS,
  type PbikComReport,
  type PbikEffectorId,
  type PbikHandleId,
  type PbikPinMap,
  type PbikPoleId,
  type PoseSculptAids,
  type PoseSculptGizmoMode,
  type PoseSculptGizmoSpace,
  type PoseSculptMode,
  type VrmHumanBoneName,
} from '../core';

export interface SculptRigCallbacks {
  onSelectHandle: (handle: PbikHandleId | null) => void;
  onSelectFkBone: (bone: VrmHumanBoneName | null) => void;
  onDragStart: (handle: PbikHandleId) => void;
  onDragMove: (
    handle: PbikHandleId,
    worldPos: [number, number, number],
    worldQuat?: [number, number, number, number],
  ) => void;
  onDragEnd: (handle: PbikHandleId) => void;
  onFkBoneRotateStart: (bone: VrmHumanBoneName) => void;
  onFkBoneRotateChange: (bone: VrmHumanBoneName) => void;
  onFkBoneRotateEnd: (bone: VrmHumanBoneName) => void;
  onOrbitLockChange: (locked: boolean) => void;
  onRequestRender: () => void;
}

const EFFECTOR_TO_BONE: Record<PbikEffectorId, VrmHumanBoneName> = {
  hips: 'hips',
  chest: 'chest',
  head: 'head',
  leftHand: 'leftHand',
  rightHand: 'rightHand',
  leftFoot: 'leftFoot',
  rightFoot: 'rightFoot',
};

const POLE_TO_JOINT_BONE: Record<PbikPoleId, VrmHumanBoneName> = {
  leftKneePole: 'leftLowerLeg',
  rightKneePole: 'rightLowerLeg',
  leftElbowPole: 'leftLowerArm',
  rightElbowPole: 'rightLowerArm',
};

const SKELETON_EDGES: ReadonlyArray<readonly [VrmHumanBoneName, VrmHumanBoneName]> = [
  ['hips', 'spine'],
  ['spine', 'chest'],
  ['chest', 'upperChest'],
  ['chest', 'neck'],
  ['upperChest', 'neck'],
  ['neck', 'head'],
  ['upperChest', 'leftShoulder'],
  ['chest', 'leftShoulder'],
  ['leftShoulder', 'leftUpperArm'],
  ['leftUpperArm', 'leftLowerArm'],
  ['leftLowerArm', 'leftHand'],
  ['upperChest', 'rightShoulder'],
  ['chest', 'rightShoulder'],
  ['rightShoulder', 'rightUpperArm'],
  ['rightUpperArm', 'rightLowerArm'],
  ['rightLowerArm', 'rightHand'],
  ['hips', 'leftUpperLeg'],
  ['leftUpperLeg', 'leftLowerLeg'],
  ['leftLowerLeg', 'leftFoot'],
  ['hips', 'rightUpperLeg'],
  ['rightUpperLeg', 'rightLowerLeg'],
  ['rightLowerLeg', 'rightFoot'],
];

const FK_PICKABLE_BONES: readonly VrmHumanBoneName[] = [
  'hips',
  'spine',
  'chest',
  'upperChest',
  'neck',
  'head',
  'leftShoulder',
  'leftUpperArm',
  'leftLowerArm',
  'leftHand',
  'rightShoulder',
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

const COLOR_ACCENT = 0xe11d48; // Studio rose
const COLOR_PINNED = 0xd97706; // Warm amber pin
const COLOR_IDLE_FILL = 0xf8fafc; // Pure light core
const COLOR_IDLE_RIM = 0x111827; // High-contrast dark rim
const COLOR_HOVER = 0xf43f5e;
const COLOR_POLE = 0x0ea5e9;
const COLOR_BALANCED = 0x10b981;
const COLOR_UNBALANCED = 0xf59e0b;
const COLOR_TRAIL = 0xe11d48;
const COLOR_GHOST_PREV = 0x38bdf8;
const COLOR_GHOST_NEXT = 0xfb7185;

// Scratch objects to keep render/drag loop allocation-free
const _raycaster = new THREE.Raycaster();
const _ndc = new THREE.Vector2();
const _plane = new THREE.Plane();
const _camDir = new THREE.Vector3();
const _hitPoint = new THREE.Vector3();
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vFwd = new THREE.Vector3();
const _qWorld = new THREE.Quaternion();

interface HandleVisual {
  id: PbikHandleId;
  group: THREE.Group;
  fillMesh: THREE.Mesh;
  rimMesh: THREE.Mesh;
  hitMesh: THREE.Mesh;
  pinRing?: THREE.Mesh;
  fillMat: THREE.MeshBasicMaterial;
  rimMat: THREE.MeshBasicMaterial;
  pinMat?: THREE.MeshBasicMaterial;
}

export interface GhostSkeletonFrame {
  kind: 'prev' | 'next';
  points: Float32Array; // pairs of [x, y, z] matching SKELETON_EDGES
}

export class SculptRigOverlay {
  public readonly root = new THREE.Group();
  private readonly scene: THREE.Scene;
  private readonly domElement: HTMLElement;
  private readonly callbacks: SculptRigCallbacks;
  private camera: THREE.Camera;
  private isCoarse: boolean;

  private readonly transformControls: TransformControls;
  private readonly transformHelper: THREE.Object3D;
  private readonly gizmoProxy = new THREE.Object3D();

  private readonly handles = new Map<PbikHandleId, HandleVisual>();
  private readonly hitMeshes: THREE.Mesh[] = [];
  private readonly poleTethers = new Map<PbikPoleId, THREE.Line>();
  private readonly headTether: THREE.Line;

  // FK bone picking visuals
  private readonly fkGroup = new THREE.Group();
  private readonly fkNodes = new Map<
    VrmHumanBoneName,
    { group: THREE.Group; fillMat: THREE.MeshBasicMaterial; hitMesh: THREE.Mesh }
  >();
  private readonly fkHitMeshes: THREE.Mesh[] = [];

  // Subtle skeleton wireframe
  private readonly skeletonLine: THREE.LineSegments;
  private readonly skeletonPositions: Float32Array;

  // Center-of-Mass (CoM) plumb line + floor disc + support polygon
  private readonly comGroup = new THREE.Group();
  private readonly comPlumbLine: THREE.Line;
  private readonly comFloorDot: THREE.Mesh;
  private readonly comFloorDotMat: THREE.MeshBasicMaterial;
  private readonly comFloorRing: THREE.Mesh;
  private readonly comSupportLoop: THREE.LineLoop;
  private readonly comSupportMat: THREE.LineBasicMaterial;

  // 3D Motion Arc ribbon + keyframe beads
  private readonly trailGroup = new THREE.Group();
  private readonly trailLine: THREE.Line;
  private readonly trailBeadGroup = new THREE.Group();
  private readonly trailBeadGeo: THREE.SphereGeometry;
  private readonly trailBeadMat: THREE.MeshBasicMaterial;

  // Onion-skin ghost skeletons (prev & next)
  private readonly ghostGroup = new THREE.Group();
  private readonly ghostPrevLine: THREE.LineSegments;
  private readonly ghostNextLine: THREE.LineSegments;

  // Interactive drag state
  private active = false;
  private mode: PoseSculptMode = 'ik';
  private gizmoMode: PoseSculptGizmoMode = 'translate';
  private gizmoSpace: PoseSculptGizmoSpace = 'world';
  private selectedHandle: PbikHandleId | null = null;
  private selectedBone: VrmHumanBoneName | null = null;
  private hoveredHandle: PbikHandleId | null = null;
  private hoveredFkBone: VrmHumanBoneName | null = null;
  private pins: PbikPinMap = {
    hips: false,
    chest: false,
    head: false,
    leftHand: false,
    rightHand: false,
    leftFoot: true,
    rightFoot: true,
  };
  private aids: PoseSculptAids = {
    floorLock: true,
    showCom: true,
    autoBalance: false,
    symmetry: false,
    showTrail: true,
    showGhost: false,
    chainStiffness: 0.28,
  };

  private directDragHandle: PbikHandleId | null = null;
  private directDragOffset = new THREE.Vector3();
  private directDragMoved = false;
  private isTransformDragging = false;
  private gizmoSyncGuard = false;
  private activeVrm: VRM | null = null;
  private activeAvatarRoot: THREE.Object3D | null = null;
  private gizmoAttachedBoneNode: THREE.Object3D | null = null;

  // Shared geometries for disposal
  private readonly disposableGeos: THREE.BufferGeometry[] = [];
  private readonly disposableMats: THREE.Material[] = [];

  constructor(
    scene: THREE.Scene,
    camera: THREE.Camera,
    domElement: HTMLElement,
    isCoarse: boolean,
    callbacks: SculptRigCallbacks,
  ) {
    this.scene = scene;
    this.camera = camera;
    this.domElement = domElement;
    this.isCoarse = isCoarse;
    this.callbacks = callbacks;

    this.root.name = 'SculptRigOverlay';
    this.root.visible = false;
    this.scene.add(this.root);

    this.gizmoProxy.name = 'SculptGizmoProxy';
    this.scene.add(this.gizmoProxy);

    // Dedicated sculpt TransformControls
    this.transformControls = new TransformControls(camera, domElement);
    this.transformControls.setSpace('world');
    this.transformControls.setMode('translate');
    this.transformControls.setSize(isCoarse ? 1.05 : 0.78);
    this.transformHelper = this.transformControls.getHelper();
    this.transformHelper.visible = false;
    this.scene.add(this.transformHelper);

    this.transformControls.addEventListener('dragging-changed', (ev) => {
      const dragging = Boolean(ev.value);
      this.isTransformDragging = dragging;
      this.callbacks.onOrbitLockChange(dragging);
      if (this.mode === 'ik' && this.selectedHandle) {
        if (dragging) {
          this.callbacks.onDragStart(this.selectedHandle);
        } else {
          this.callbacks.onDragEnd(this.selectedHandle);
        }
      } else if (this.mode === 'fk' && this.selectedBone) {
        if (dragging) {
          this.callbacks.onFkBoneRotateStart(this.selectedBone);
        } else {
          this.callbacks.onFkBoneRotateEnd(this.selectedBone);
        }
      }
    });

    this.transformControls.addEventListener('objectChange', () => {
      if (this.gizmoSyncGuard || !this.active) return;
      if (this.mode === 'ik' && this.selectedHandle) {
        const p = this.gizmoProxy.position;
        const q = this.gizmoProxy.quaternion;
        const rot: [number, number, number, number] | undefined =
          this.gizmoMode === 'rotate' ? [q.x, q.y, q.z, q.w] : undefined;
        this.callbacks.onDragMove(this.selectedHandle, [p.x, p.y, p.z], rot);
      } else if (this.mode === 'fk' && this.selectedBone) {
        this.callbacks.onFkBoneRotateChange(this.selectedBone);
      }
    });

    // Build skeleton wireframe
    this.skeletonPositions = new Float32Array(SKELETON_EDGES.length * 6);
    const skelGeo = new THREE.BufferGeometry();
    skelGeo.setAttribute('position', new THREE.BufferAttribute(this.skeletonPositions, 3));
    const skelMat = new THREE.LineBasicMaterial({
      color: 0x94a3b8,
      transparent: true,
      opacity: 0.48,
      depthTest: false,
      depthWrite: false,
    });
    this.disposableGeos.push(skelGeo);
    this.disposableMats.push(skelMat);
    this.skeletonLine = new THREE.LineSegments(skelGeo, skelMat);
    this.skeletonLine.renderOrder = 992;
    this.skeletonLine.frustumCulled = false;
    this.root.add(this.skeletonLine);

    // Build IK effectors & pole handles
    this.buildHandles();

    // Head gaze tether line
    const headTetherGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(),
      new THREE.Vector3(),
    ]);
    const headTetherMat = new THREE.LineBasicMaterial({
      color: 0x94a3b8,
      transparent: true,
      opacity: 0.65,
      depthTest: false,
      depthWrite: false,
    });
    this.disposableGeos.push(headTetherGeo);
    this.disposableMats.push(headTetherMat);
    this.headTether = new THREE.Line(headTetherGeo, headTetherMat);
    this.headTether.renderOrder = 994;
    this.headTether.frustumCulled = false;
    this.root.add(this.headTether);

    // Build FK bone selector dots
    this.buildFkNodes();
    this.fkGroup.visible = false;
    this.root.add(this.fkGroup);

    // Build CoM visual group
    const plumbGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(0, 0.002, 0),
    ]);
    const plumbMat = new THREE.LineBasicMaterial({
      color: COLOR_BALANCED,
      transparent: true,
      opacity: 0.78,
      depthTest: false,
      depthWrite: false,
    });
    this.comPlumbLine = new THREE.Line(plumbGeo, plumbMat);
    this.comPlumbLine.renderOrder = 993;
    this.comPlumbLine.frustumCulled = false;
    this.comGroup.add(this.comPlumbLine);

    const dotGeo = new THREE.CircleGeometry(0.032, 24);
    dotGeo.rotateX(-Math.PI / 2);
    this.comFloorDotMat = new THREE.MeshBasicMaterial({
      color: COLOR_BALANCED,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.comFloorDot = new THREE.Mesh(dotGeo, this.comFloorDotMat);
    this.comFloorDot.position.y = 0.004;
    this.comFloorDot.renderOrder = 994;
    this.comGroup.add(this.comFloorDot);

    const ringGeo = new THREE.RingGeometry(0.038, 0.048, 24);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: COLOR_IDLE_RIM,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.comFloorRing = new THREE.Mesh(ringGeo, ringMat);
    this.comFloorRing.position.y = 0.003;
    this.comFloorRing.renderOrder = 993;
    this.comGroup.add(this.comFloorRing);

    const supportGeo = new THREE.BufferGeometry();
    supportGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(12), 3));
    this.comSupportMat = new THREE.LineBasicMaterial({
      color: COLOR_BALANCED,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    });
    this.comSupportLoop = new THREE.LineLoop(supportGeo, this.comSupportMat);
    this.comSupportLoop.renderOrder = 992;
    this.comSupportLoop.frustumCulled = false;
    this.comGroup.add(this.comSupportLoop);
    this.disposableGeos.push(plumbGeo, dotGeo, ringGeo, supportGeo);
    this.disposableMats.push(plumbMat, this.comFloorDotMat, ringMat, this.comSupportMat);
    this.root.add(this.comGroup);

    // Build 3D Motion Arc trail
    const trailGeo = new THREE.BufferGeometry();
    const trailMat = new THREE.LineBasicMaterial({
      color: COLOR_TRAIL,
      transparent: true,
      opacity: 0.82,
      depthTest: false,
      depthWrite: false,
    });
    this.trailLine = new THREE.Line(trailGeo, trailMat);
    this.trailLine.renderOrder = 996;
    this.trailLine.frustumCulled = false;
    this.trailGroup.add(this.trailLine);
    this.trailBeadGeo = new THREE.SphereGeometry(0.014, 12, 10);
    this.trailBeadMat = new THREE.MeshBasicMaterial({
      color: COLOR_ACCENT,
      depthTest: false,
      depthWrite: false,
    });
    this.trailGroup.add(this.trailBeadGroup);
    this.trailGroup.visible = false;
    this.disposableGeos.push(trailGeo, this.trailBeadGeo);
    this.disposableMats.push(trailMat, this.trailBeadMat);
    this.root.add(this.trailGroup);

    // Build Onion-Skin Ghost skeletons
    const prevGhostGeo = new THREE.BufferGeometry();
    const prevGhostMat = new THREE.LineBasicMaterial({
      color: COLOR_GHOST_PREV,
      transparent: true,
      opacity: 0.52,
      depthTest: false,
      depthWrite: false,
    });
    this.ghostPrevLine = new THREE.LineSegments(prevGhostGeo, prevGhostMat);
    this.ghostPrevLine.renderOrder = 991;
    this.ghostPrevLine.frustumCulled = false;
    this.ghostPrevLine.visible = false;

    const nextGhostGeo = new THREE.BufferGeometry();
    const nextGhostMat = new THREE.LineBasicMaterial({
      color: COLOR_GHOST_NEXT,
      transparent: true,
      opacity: 0.52,
      depthTest: false,
      depthWrite: false,
    });
    this.ghostNextLine = new THREE.LineSegments(nextGhostGeo, nextGhostMat);
    this.ghostNextLine.renderOrder = 991;
    this.ghostNextLine.frustumCulled = false;
    this.ghostNextLine.visible = false;

    this.ghostGroup.add(this.ghostPrevLine, this.ghostNextLine);
    this.ghostGroup.visible = false;
    this.disposableGeos.push(prevGhostGeo, nextGhostGeo);
    this.disposableMats.push(prevGhostMat, nextGhostMat);
    this.root.add(this.ghostGroup);
  }

  private buildHandles(): void {
    const hitScale = this.isCoarse ? 1.45 : 1.0;

    for (const id of PBIK_EFFECTOR_IDS) {
      const group = new THREE.Group();
      group.name = `SculptHandle_${id}`;

      let fillGeo: THREE.BufferGeometry;
      let rimGeo: THREE.BufferGeometry;
      let hitRadius = 0.08 * hitScale;

      if (id === 'hips') {
        fillGeo = new THREE.OctahedronGeometry(0.052, 0);
        rimGeo = new THREE.OctahedronGeometry(0.062, 0);
        hitRadius = 0.105 * hitScale;
      } else if (id === 'chest') {
        fillGeo = new THREE.TorusGeometry(0.064, 0.011, 10, 28);
        fillGeo.rotateX(Math.PI / 2);
        rimGeo = new THREE.TorusGeometry(0.064, 0.016, 10, 28);
        rimGeo.rotateX(Math.PI / 2);
        hitRadius = 0.095 * hitScale;
      } else if (id === 'head') {
        fillGeo = new THREE.SphereGeometry(0.032, 16, 12);
        rimGeo = new THREE.SphereGeometry(0.04, 16, 12);
        hitRadius = 0.085 * hitScale;
      } else if (id === 'leftFoot' || id === 'rightFoot') {
        fillGeo = new THREE.BoxGeometry(0.075, 0.016, 0.115);
        rimGeo = new THREE.BoxGeometry(0.088, 0.022, 0.128);
        hitRadius = 0.095 * hitScale;
      } else {
        // Hands
        fillGeo = new THREE.SphereGeometry(0.036, 16, 12);
        rimGeo = new THREE.SphereGeometry(0.045, 16, 12);
        hitRadius = 0.085 * hitScale;
      }

      const fillMat = new THREE.MeshBasicMaterial({
        color: id === 'hips' ? COLOR_ACCENT : COLOR_IDLE_FILL,
        depthTest: false,
        depthWrite: false,
      });
      const rimMat = new THREE.MeshBasicMaterial({
        color: COLOR_IDLE_RIM,
        side: THREE.BackSide,
        depthTest: false,
        depthWrite: false,
      });
      const fillMesh = new THREE.Mesh(fillGeo, fillMat);
      fillMesh.renderOrder = 1002;
      const rimMesh = new THREE.Mesh(rimGeo, rimMat);
      rimMesh.renderOrder = 1001;

      const hitGeo = new THREE.SphereGeometry(hitRadius, 10, 8);
      const hitMat = new THREE.MeshBasicMaterial({ visible: false });
      const hitMesh = new THREE.Mesh(hitGeo, hitMat);
      hitMesh.userData['sculptHandleId'] = id;

      group.add(rimMesh, fillMesh, hitMesh);

      let pinRing: THREE.Mesh | undefined;
      let pinMat: THREE.MeshBasicMaterial | undefined;
      if (id === 'leftFoot' || id === 'rightFoot' || id === 'leftHand' || id === 'rightHand') {
        const ringGeo = new THREE.RingGeometry(0.056, 0.072, 24);
        if (id === 'leftFoot' || id === 'rightFoot') {
          ringGeo.rotateX(-Math.PI / 2);
        }
        pinMat = new THREE.MeshBasicMaterial({
          color: COLOR_PINNED,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.92,
          depthTest: false,
          depthWrite: false,
        });
        pinRing = new THREE.Mesh(ringGeo, pinMat);
        pinRing.renderOrder = 1000;
        pinRing.visible = false;
        group.add(pinRing);
        this.disposableGeos.push(ringGeo);
        this.disposableMats.push(pinMat);
      }

      this.disposableGeos.push(fillGeo, rimGeo, hitGeo);
      this.disposableMats.push(fillMat, rimMat, hitMat);
      this.handles.set(id, { id, group, fillMesh, rimMesh, hitMesh, pinRing, fillMat, rimMat, pinMat });
      this.hitMeshes.push(hitMesh);
      this.root.add(group);
    }

    // Build Pole Vector diamonds (knees & elbows)
    for (const poleId of PBIK_POLE_IDS) {
      const group = new THREE.Group();
      group.name = `SculptPole_${poleId}`;
      group.visible = false;

      const fillGeo = new THREE.OctahedronGeometry(0.026, 0);
      const rimGeo = new THREE.OctahedronGeometry(0.033, 0);
      const hitGeo = new THREE.SphereGeometry(0.072 * hitScale, 10, 8);
      const fillMat = new THREE.MeshBasicMaterial({
        color: COLOR_POLE,
        depthTest: false,
        depthWrite: false,
      });
      const rimMat = new THREE.MeshBasicMaterial({
        color: COLOR_IDLE_RIM,
        side: THREE.BackSide,
        depthTest: false,
        depthWrite: false,
      });
      const hitMat = new THREE.MeshBasicMaterial({ visible: false });

      const fillMesh = new THREE.Mesh(fillGeo, fillMat);
      fillMesh.renderOrder = 1002;
      const rimMesh = new THREE.Mesh(rimGeo, rimMat);
      rimMesh.renderOrder = 1001;
      const hitMesh = new THREE.Mesh(hitGeo, hitMat);
      hitMesh.userData['sculptHandleId'] = poleId;

      group.add(rimMesh, fillMesh, hitMesh);
      this.disposableGeos.push(fillGeo, rimGeo, hitGeo);
      this.disposableMats.push(fillMat, rimMat, hitMat);
      this.handles.set(poleId, { id: poleId, group, fillMesh, rimMesh, hitMesh, fillMat, rimMat });
      this.hitMeshes.push(hitMesh);
      this.root.add(group);

      // Dashed-look tether from joint to pole
      const tetherGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(),
        new THREE.Vector3(),
      ]);
      const tetherMat = new THREE.LineBasicMaterial({
        color: COLOR_POLE,
        transparent: true,
        opacity: 0.72,
        depthTest: false,
        depthWrite: false,
      });
      const tether = new THREE.Line(tetherGeo, tetherMat);
      tether.renderOrder = 994;
      tether.frustumCulled = false;
      tether.visible = false;
      this.disposableGeos.push(tetherGeo);
      this.disposableMats.push(tetherMat);
      this.poleTethers.set(poleId, tether);
      this.root.add(tether);
    }
  }

  private buildFkNodes(): void {
    const hitScale = this.isCoarse ? 1.4 : 1.0;
    const sphereGeo = new THREE.SphereGeometry(0.024, 12, 10);
    const rimGeo = new THREE.SphereGeometry(0.031, 12, 10);
    const hitGeo = new THREE.SphereGeometry(0.068 * hitScale, 8, 6);
    const rimMat = new THREE.MeshBasicMaterial({
      color: COLOR_IDLE_RIM,
      side: THREE.BackSide,
      depthTest: false,
      depthWrite: false,
    });
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    this.disposableGeos.push(sphereGeo, rimGeo, hitGeo);
    this.disposableMats.push(rimMat, hitMat);

    for (const bone of FK_PICKABLE_BONES) {
      const group = new THREE.Group();
      const fillMat = new THREE.MeshBasicMaterial({
        color: COLOR_IDLE_FILL,
        depthTest: false,
        depthWrite: false,
      });
      this.disposableMats.push(fillMat);
      const fillMesh = new THREE.Mesh(sphereGeo, fillMat);
      fillMesh.renderOrder = 1002;
      const rimMesh = new THREE.Mesh(rimGeo, rimMat);
      rimMesh.renderOrder = 1001;
      const hitMesh = new THREE.Mesh(hitGeo, hitMat);
      hitMesh.userData['sculptFkBone'] = bone;
      group.add(rimMesh, fillMesh, hitMesh);
      this.fkNodes.set(bone, { group, fillMat, hitMesh });
      this.fkHitMeshes.push(hitMesh);
      this.fkGroup.add(group);
    }
  }

  public setCamera(camera: THREE.Camera): void {
    this.camera = camera;
    this.transformControls.camera = camera;
  }

  public setCoarsePointer(isCoarse: boolean): void {
    this.isCoarse = isCoarse;
    this.transformControls.setSize(isCoarse ? 1.05 : 0.78);
  }

  public isDragging(): boolean {
    return this.directDragHandle !== null || this.isTransformDragging;
  }

  public isActive(): boolean {
    return this.active;
  }

  public setActive(active: boolean, vrm: VRM | null, avatarRoot: THREE.Object3D | null): void {
    this.active = active;
    this.activeVrm = vrm;
    this.activeAvatarRoot = avatarRoot;
    this.root.visible = active && Boolean(vrm);

    if (!active || !vrm) {
      this.directDragHandle = null;
      this.hoveredHandle = null;
      this.hoveredFkBone = null;
      this.detachGizmo();
      this.domElement.style.cursor = '';
    } else {
      this.syncFromVrm(null);
    }
  }

  public setTemporaryHidden(hidden: boolean): void {
    if (!this.active) return;
    this.root.visible = !hidden && Boolean(this.activeVrm);
    this.transformHelper.visible = !hidden && Boolean(this.transformControls.object);
  }

  public updateConfig(config: {
    mode: PoseSculptMode;
    gizmoMode: PoseSculptGizmoMode;
    gizmoSpace: PoseSculptGizmoSpace;
    selectedHandle: PbikHandleId | null;
    selectedBone: VrmHumanBoneName | null;
    pins: PbikPinMap;
    aids: PoseSculptAids;
  }): void {
    this.mode = config.mode;
    this.gizmoMode = config.gizmoMode;
    this.gizmoSpace = config.gizmoSpace;
    this.selectedHandle = config.selectedHandle;
    this.selectedBone = config.selectedBone;
    this.pins = { ...config.pins };
    this.aids = { ...config.aids };

    const isIk = this.mode === 'ik';
    for (const h of this.handles.values()) {
      const isPole = (PBIK_POLE_IDS as readonly string[]).includes(h.id);
      h.group.visible = isIk && (!isPole || this.shouldShowPole(h.id as PbikPoleId));
    }
    this.headTether.visible = isIk;
    this.fkGroup.visible = !isIk;
    this.comGroup.visible = this.aids.showCom;
    this.trailGroup.visible = this.aids.showTrail && this.trailLine.geometry.attributes['position'] !== undefined;
    this.ghostGroup.visible = this.aids.showGhost;

    this.transformControls.setSpace(this.gizmoSpace);
    this.transformControls.setMode(isIk ? this.gizmoMode : 'rotate');
    this.updateGizmoAttachment();
    this.refreshHandleColors();
  }

  private shouldShowPole(poleId: PbikPoleId): boolean {
    if (this.selectedHandle === poleId || this.hoveredHandle === poleId) return true;
    if (this.selectedHandle === 'hips') {
      return poleId === 'leftKneePole' || poleId === 'rightKneePole';
    }
    if (poleId === 'leftKneePole') return this.selectedHandle === 'leftFoot';
    if (poleId === 'rightKneePole') return this.selectedHandle === 'rightFoot';
    if (poleId === 'leftElbowPole') return this.selectedHandle === 'leftHand';
    if (poleId === 'rightElbowPole') return this.selectedHandle === 'rightHand';
    return false;
  }

  private detachGizmo(): void {
    this.gizmoAttachedBoneNode = null;
    if (this.transformControls.object) {
      this.transformControls.detach();
    }
    this.transformHelper.visible = false;
  }

  private updateGizmoAttachment(): void {
    if (!this.active || !this.activeVrm) {
      this.detachGizmo();
      return;
    }

    if (this.mode === 'ik') {
      if (!this.selectedHandle) {
        this.detachGizmo();
        return;
      }
      const handle = this.handles.get(this.selectedHandle);
      if (!handle) {
        this.detachGizmo();
        return;
      }
      this.gizmoSyncGuard = true;
      this.gizmoProxy.position.copy(handle.group.position);
      this.gizmoProxy.quaternion.copy(handle.group.quaternion);
      this.gizmoSyncGuard = false;
      this.gizmoAttachedBoneNode = null;
      if (this.transformControls.object !== this.gizmoProxy) {
        this.transformControls.attach(this.gizmoProxy);
      }
      this.transformControls.setMode(this.gizmoMode);
      this.transformHelper.visible = true;
    } else {
      const bone = this.selectedBone;
      const node = bone ? this.activeVrm.humanoid?.getNormalizedBoneNode(bone) ?? null : null;
      if (!node) {
        this.detachGizmo();
        return;
      }
      this.gizmoAttachedBoneNode = node;
      if (this.transformControls.object !== node) {
        this.transformControls.attach(node);
      }
      this.transformControls.setMode('rotate');
      this.transformHelper.visible = true;
    }
  }

  public syncFromVrm(com: PbikComReport | null): void {
    if (!this.active || !this.activeVrm || !this.activeVrm.humanoid) return;
    this.activeAvatarRoot?.updateMatrixWorld(true);
    const humanoid = this.activeVrm.humanoid;

    // 1. Update skeleton lines
    let idx = 0;
    for (const [bA, bB] of SKELETON_EDGES) {
      const nA = humanoid.getNormalizedBoneNode(bA);
      const nB = humanoid.getNormalizedBoneNode(bB);
      if (nA && nB) {
        nA.getWorldPosition(_vA);
        nB.getWorldPosition(_vB);
        this.skeletonPositions[idx] = _vA.x;
        this.skeletonPositions[idx + 1] = _vA.y;
        this.skeletonPositions[idx + 2] = _vA.z;
        this.skeletonPositions[idx + 3] = _vB.x;
        this.skeletonPositions[idx + 4] = _vB.y;
        this.skeletonPositions[idx + 5] = _vB.z;
      } else {
        this.skeletonPositions[idx] = 0;
        this.skeletonPositions[idx + 1] = 0;
        this.skeletonPositions[idx + 2] = 0;
        this.skeletonPositions[idx + 3] = 0;
        this.skeletonPositions[idx + 4] = 0;
        this.skeletonPositions[idx + 5] = 0;
      }
      idx += 6;
    }
    (this.skeletonLine.geometry.attributes['position'] as THREE.BufferAttribute).needsUpdate = true;

    // 2. Update IK effector handle positions
    const isIk = this.mode === 'ik';
    for (const id of PBIK_EFFECTOR_IDS) {
      const vis = this.handles.get(id);
      if (!vis) continue;
      const boneName = EFFECTOR_TO_BONE[id];
      const node = humanoid.getNormalizedBoneNode(boneName);
      if (!node) {
        vis.group.visible = false;
        continue;
      }
      vis.group.visible = isIk;
      node.getWorldPosition(_vA);
      node.getWorldQuaternion(_qWorld);

      if (id === 'head') {
        // Float gaze orb cleanly above the crown so the face stays unobstructed
        const fwd = this.activeVrm.meta?.metaVersion === '0' ? -0.1 : 0.1;
        _vFwd.set(0, 0.25, fwd).applyQuaternion(_qWorld);
        vis.group.position.copy(_vA).add(_vFwd);
        vis.group.quaternion.copy(_qWorld);

        const attr = this.headTether.geometry.attributes['position'] as THREE.BufferAttribute;
        attr.setXYZ(0, _vA.x, _vA.y, _vA.z);
        attr.setXYZ(1, vis.group.position.x, vis.group.position.y, vis.group.position.z);
        attr.needsUpdate = true;
      } else {
        vis.group.position.copy(_vA);
        if (id === 'leftFoot' || id === 'rightFoot') {
          // Keep foot plate grounded cleanly parallel to floor
          vis.group.quaternion.identity();
          if (vis.pinRing) {
            vis.pinRing.visible = this.pins[id];
          }
        } else {
          vis.group.quaternion.copy(_qWorld);
          if (vis.pinRing) {
            vis.pinRing.visible = this.pins[id];
          }
        }
      }
    }

    // 3. Update Pole Vector diamonds & tethers
    // Both VRM 0.x (after VRMUtils.rotateVRM0) and VRM 1.0 face +Z in avatarRoot space.
    if (this.activeAvatarRoot) {
      this.activeAvatarRoot.getWorldQuaternion(_qWorld);
    } else {
      _qWorld.identity();
    }
    for (const poleId of PBIK_POLE_IDS) {
      const vis = this.handles.get(poleId);
      const tether = this.poleTethers.get(poleId);
      if (!vis || !tether) continue;
      const show = isIk && this.shouldShowPole(poleId);
      vis.group.visible = show;
      tether.visible = show;
      if (!show) continue;

      const jointNode = humanoid.getNormalizedBoneNode(POLE_TO_JOINT_BONE[poleId]);
      if (!jointNode) {
        vis.group.visible = false;
        tether.visible = false;
        continue;
      }
      jointNode.getWorldPosition(_vA);
      const isKnee = poleId === 'leftKneePole' || poleId === 'rightKneePole';
      const offsetZ = isKnee ? 0.28 : -0.26;
      const offsetX = poleId.startsWith('left') ? (isKnee ? 0.02 : 0.08) : (isKnee ? -0.02 : -0.08);
      // Only overwrite pole position when user isn't actively dragging that pole
      if (this.directDragHandle !== poleId && !(this.isTransformDragging && this.selectedHandle === poleId)) {
        _vFwd.set(offsetX, 0, offsetZ).applyQuaternion(_qWorld);
        vis.group.position.copy(_vA).add(_vFwd);
      }
      const attr = tether.geometry.attributes['position'] as THREE.BufferAttribute;
      attr.setXYZ(0, _vA.x, _vA.y, _vA.z);
      attr.setXYZ(1, vis.group.position.x, vis.group.position.y, vis.group.position.z);
      attr.needsUpdate = true;
    }

    // 4. Sync FK joint dots
    if (!isIk) {
      for (const [bone, nodeVis] of this.fkNodes) {
        const node = humanoid.getNormalizedBoneNode(bone);
        if (!node) {
          nodeVis.group.visible = false;
          continue;
        }
        nodeVis.group.visible = true;
        node.getWorldPosition(nodeVis.group.position);
      }
    }

    // 5. Sync gizmo proxy when not actively dragging TransformControls
    if (isIk && this.selectedHandle && !this.isTransformDragging) {
      const handle = this.handles.get(this.selectedHandle);
      if (handle) {
        this.gizmoSyncGuard = true;
        this.gizmoProxy.position.copy(handle.group.position);
        this.gizmoProxy.quaternion.copy(handle.group.quaternion);
        this.gizmoSyncGuard = false;
      }
    }

    // 6. Sync Center of Mass indicator
    if (this.aids.showCom && com) {
      this.comGroup.visible = true;
      const color = com.inSupport ? COLOR_BALANCED : COLOR_UNBALANCED;
      this.comFloorDotMat.color.setHex(color);
      (this.comPlumbLine.material as THREE.LineBasicMaterial).color.setHex(color);
      this.comSupportMat.color.setHex(color);

      const plumbAttr = this.comPlumbLine.geometry.attributes['position'] as THREE.BufferAttribute;
      plumbAttr.setXYZ(0, com.worldPos[0], com.worldPos[1], com.worldPos[2]);
      plumbAttr.setXYZ(1, com.floorProj[0], 0.004, com.floorProj[2]);
      plumbAttr.needsUpdate = true;

      this.comFloorDot.position.set(com.floorProj[0], 0.004, com.floorProj[2]);
      this.comFloorRing.position.set(com.floorProj[0], 0.003, com.floorProj[2]);

      const poly = com.supportPolygon;
      if (poly.length >= 3) {
        const pts = new Float32Array(poly.length * 3);
        for (let i = 0; i < poly.length; i++) {
          pts[i * 3] = poly[i][0];
          pts[i * 3 + 1] = 0.003;
          pts[i * 3 + 2] = poly[i][1];
        }
        this.comSupportLoop.geometry.setAttribute('position', new THREE.BufferAttribute(pts, 3));
        this.comSupportLoop.geometry.computeBoundingSphere();
        this.comSupportLoop.visible = true;
      } else {
        this.comSupportLoop.visible = false;
      }
    } else {
      this.comGroup.visible = false;
    }

    this.refreshHandleColors();
  }

  public setMotionTrail(
    points: ReadonlyArray<[number, number, number]>,
    keyframePoints: ReadonlyArray<[number, number, number]>,
  ): void {
    // Clear old beads
    while (this.trailBeadGroup.children.length > 0) {
      this.trailBeadGroup.remove(this.trailBeadGroup.children[0]);
    }

    if (!this.aids.showTrail || points.length < 2) {
      this.trailGroup.visible = false;
      return;
    }

    const posArr = new Float32Array(points.length * 3);
    for (let i = 0; i < points.length; i++) {
      posArr[i * 3] = points[i][0];
      posArr[i * 3 + 1] = points[i][1];
      posArr[i * 3 + 2] = points[i][2];
    }
    this.trailLine.geometry.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
    this.trailLine.geometry.computeBoundingSphere();

    for (const kp of keyframePoints) {
      const bead = new THREE.Mesh(this.trailBeadGeo, this.trailBeadMat);
      bead.position.set(kp[0], kp[1], kp[2]);
      bead.renderOrder = 1003;
      this.trailBeadGroup.add(bead);
    }

    this.trailGroup.visible = true;
  }

  public setGhostFrames(frames: readonly GhostSkeletonFrame[]): void {
    this.ghostPrevLine.visible = false;
    this.ghostNextLine.visible = false;
    if (!this.aids.showGhost || frames.length === 0) {
      this.ghostGroup.visible = false;
      return;
    }
    for (const frame of frames) {
      const targetLine = frame.kind === 'prev' ? this.ghostPrevLine : this.ghostNextLine;
      targetLine.geometry.setAttribute('position', new THREE.BufferAttribute(frame.points, 3));
      targetLine.geometry.computeBoundingSphere();
      targetLine.visible = true;
    }
    this.ghostGroup.visible = true;
  }

  public getSkeletonEdgePairs(): ReadonlyArray<readonly [VrmHumanBoneName, VrmHumanBoneName]> {
    return SKELETON_EDGES;
  }

  private refreshHandleColors(): void {
    for (const [id, vis] of this.handles) {
      const isPole = (PBIK_POLE_IDS as readonly string[]).includes(id);
      const isSelected = this.selectedHandle === id;
      const isHovered = this.hoveredHandle === id;
      const isPinned = !isPole && this.pins[id as PbikEffectorId];

      let color = isPole ? COLOR_POLE : id === 'hips' ? COLOR_ACCENT : COLOR_IDLE_FILL;
      if (isPinned) color = COLOR_PINNED;
      if (isHovered) color = COLOR_HOVER;
      if (isSelected) color = COLOR_ACCENT;

      vis.fillMat.color.setHex(color);
      const s = isSelected ? 1.24 : isHovered ? 1.14 : 1.0;
      vis.fillMesh.scale.setScalar(s);
      vis.rimMesh.scale.setScalar(s);
    }

    for (const [bone, vis] of this.fkNodes) {
      const isSelected = this.selectedBone === bone;
      const isHovered = this.hoveredFkBone === bone;
      vis.fillMat.color.setHex(isSelected ? COLOR_ACCENT : isHovered ? COLOR_HOVER : COLOR_IDLE_FILL);
    }
  }

  private updateRayFromEvent(e: PointerEvent): boolean {
    const rect = this.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    _ndc.set(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    _raycaster.setFromCamera(_ndc, this.camera);
    return true;
  }

  private pickHandleAtEvent(e: PointerEvent): PbikHandleId | null {
    if (!this.updateRayFromEvent(e)) return null;
    const visibleHits = this.hitMeshes.filter((m) => m.parent?.visible);
    const hits = _raycaster.intersectObjects(visibleHits, false);
    if (hits.length === 0) return null;
    return (hits[0].object.userData['sculptHandleId'] as PbikHandleId) ?? null;
  }

  private pickFkBoneAtEvent(e: PointerEvent): VrmHumanBoneName | null {
    if (!this.updateRayFromEvent(e)) return null;
    const visibleHits = this.fkHitMeshes.filter((m) => m.parent?.visible);
    const hits = _raycaster.intersectObjects(visibleHits, false);
    if (hits.length === 0) return null;
    return (hits[0].object.userData['sculptFkBone'] as VrmHumanBoneName) ?? null;
  }

  /**
   * Returns `true` if the Sculpt Rig consumed the pointerdown event (starts direct drag or selection).
   */
  public handlePointerDown(e: PointerEvent): boolean {
    if (!this.active || !this.activeVrm) return false;
    if (e.pointerType === 'mouse' && e.button !== 0) return false;
    if (this.isTransformDragging || this.transformControls.axis !== null) return false;

    if (this.mode === 'ik') {
      const picked = this.pickHandleAtEvent(e);
      if (!picked) {
        return false;
      }

      this.selectedHandle = picked;
      this.directDragHandle = picked;
      this.directDragMoved = false;
      const vis = this.handles.get(picked);
      if (vis) {
        this.camera.getWorldDirection(_camDir).normalize();
        _plane.setFromNormalAndCoplanarPoint(_camDir, vis.group.position);
        if (_raycaster.ray.intersectPlane(_plane, _hitPoint)) {
          this.directDragOffset.copy(vis.group.position).sub(_hitPoint);
        } else {
          this.directDragOffset.set(0, 0, 0);
        }
      }

      this.callbacks.onOrbitLockChange(true);
      this.callbacks.onSelectHandle(picked);
      this.callbacks.onDragStart(picked);
      this.updateGizmoAttachment();
      this.refreshHandleColors();
      this.domElement.style.cursor = 'grabbing';
      try {
        this.domElement.setPointerCapture(e.pointerId);
      } catch {
        // Ignore pointer capture errors
      }
      this.callbacks.onRequestRender();
      return true;
    }

    // FK Mode: pick bone joint dot to attach rotate gizmo
    const pickedBone = this.pickFkBoneAtEvent(e);
    if (!pickedBone) return false;
    this.selectedBone = pickedBone;
    this.callbacks.onSelectFkBone(pickedBone);
    this.updateGizmoAttachment();
    this.refreshHandleColors();
    this.callbacks.onRequestRender();
    return true;
  }

  /**
   * Returns `true` if actively dragging a handle (suppresses normal hover/orbit).
   */
  public handlePointerMove(e: PointerEvent): boolean {
    if (!this.active || !this.activeVrm) return false;

    if (this.directDragHandle) {
      if (!this.updateRayFromEvent(e)) return true;
      if (_raycaster.ray.intersectPlane(_plane, _hitPoint)) {
        _hitPoint.add(this.directDragOffset);
        const vis = this.handles.get(this.directDragHandle);
        if (vis) {
          vis.group.position.copy(_hitPoint);
        }
        this.directDragMoved = true;
        this.callbacks.onDragMove(this.directDragHandle, [_hitPoint.x, _hitPoint.y, _hitPoint.z]);
      }
      return true;
    }

    if (this.isTransformDragging || e.pointerType === 'touch' || e.buttons !== 0) {
      return false;
    }

    if (this.mode === 'ik') {
      const hovered = this.pickHandleAtEvent(e);
      if (hovered !== this.hoveredHandle) {
        this.hoveredHandle = hovered;
        this.domElement.style.cursor = hovered ? 'grab' : '';
        this.refreshHandleColors();
        this.callbacks.onRequestRender();
      }
    } else {
      const hoveredBone = this.pickFkBoneAtEvent(e);
      if (hoveredBone !== this.hoveredFkBone) {
        this.hoveredFkBone = hoveredBone;
        this.domElement.style.cursor = hoveredBone ? 'pointer' : '';
        this.refreshHandleColors();
        this.callbacks.onRequestRender();
      }
    }
    return false;
  }

  /**
   * Returns `true` if pointerup finalized a direct handle drag.
   */
  public handlePointerUp(e: PointerEvent): boolean {
    if (!this.directDragHandle) return false;
    const finished = this.directDragHandle;
    this.directDragHandle = null;
    this.directDragMoved = false;
    this.callbacks.onOrbitLockChange(false);
    this.callbacks.onDragEnd(finished);
    this.domElement.style.cursor = this.hoveredHandle ? 'grab' : '';
    try {
      if (this.domElement.hasPointerCapture(e.pointerId)) {
        this.domElement.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore release errors
    }
    this.updateGizmoAttachment();
    this.callbacks.onRequestRender();
    return true;
  }

  public handlePointerCancel(): void {
    if (this.directDragHandle) {
      const finished = this.directDragHandle;
      this.directDragHandle = null;
      this.directDragMoved = false;
      this.callbacks.onOrbitLockChange(false);
      this.callbacks.onDragEnd(finished);
      this.domElement.style.cursor = '';
    }
  }

  public dispose(): void {
    this.detachGizmo();
    this.transformControls.dispose();
    this.scene.remove(this.transformHelper);
    this.scene.remove(this.gizmoProxy);
    this.scene.remove(this.root);
    for (const g of this.disposableGeos) g.dispose();
    for (const m of this.disposableMats) m.dispose();
  }
}
