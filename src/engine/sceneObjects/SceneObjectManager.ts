import * as THREE from 'three';
import {
  blendFollowThroughMatrix,
  checkScaleAnomaly,
  composeLocalMatrix,
  computeSpaceSwitchLocalTransform,
  decomposeMatrixToTrs,
  eulerDegToQuaternion,
  evaluateTransformTrack,
  inferDefaultAnchorsAndSurfaces,
  inferObjectRole,
  parseAnchorRef,
  quaternionToEulerDeg,
  resolveActiveReverseIkBindings,
  resolveOwnershipAtTime,
  round3,
  round4,
  type EvaluatedReverseIkBinding,
  type SceneObjectAnchor,
  type SceneObjectAnimationTrack,
  type SceneObjectContactSurface,
  type SceneObjectFormat,
  type SceneObjectMaterialMode,
  type SceneObjectOwnershipKeyframe,
  type SceneObjectParentBinding,
  type SceneObjectReverseIkBinding,
  type SceneObjectRole,
  type SceneObjectsState,
  type SceneObjectSummary,
  type SceneObjectTransformKeyframe,
  type SceneObjectWorldAnchor,
  type SceneProjectDocument,
  type SceneProjectObjectEntry,
  type Vec3Tuple,
  type WorldContactSurface,
} from '../../core/sceneObjects';
import type { VrmHumanBoneName } from '../../core/retarget/types';
import {
  applyObjectMaterialMode,
  disposeSceneObjectTree,
  loadMediaPlaneFromUrl,
  loadSceneObjectFromBuffer,
  measureAndNormalizeObjectGroup,
  type LoadedObjectPayload,
} from './objectLoaders';

export interface SceneObjectAvatarBridge {
  getBoneWorldMatrix: (bone: VrmHumanBoneName) => THREE.Matrix4 | null;
  getAvatarWorldPosition: () => THREE.Vector3 | null;
}

interface ManagedSceneObject {
  id: string;
  name: string;
  sourceType: 'file' | 'media' | 'url';
  format: SceneObjectFormat;
  assetHash?: string;
  fileName?: string;
  sourceUrl?: string;
  sizeBytes?: number;
  role: SceneObjectRole;
  visible: boolean;
  locked: boolean;
  materialMode: SceneObjectMaterialMode;
  castShadow: boolean;
  receiveShadow: boolean;
  hideStudioFloor: boolean;
  triangleCount: number;
  meshCount: number;
  baseSizeM: Vec3Tuple;
  localMin: Vec3Tuple;
  localMax: Vec3Tuple;
  position: Vec3Tuple;
  rotationDeg: Vec3Tuple;
  scale: Vec3Tuple;
  parent: SceneObjectParentBinding;
  anchors: SceneObjectAnchor[];
  surfaces: SceneObjectContactSurface[];
  animations: THREE.AnimationClip[];
  mixer: THREE.AnimationMixer | null;
  activeEmbeddedClip: string | null;
  embeddedClipSpeed: number;
  embeddedClipLoop: boolean;
  mediaAspect?: number;
  mediaDurationSec?: number | null;
  videoElement?: HTMLVideoElement | null;
  objectUrl?: string | null;
  colorTint?: string;
  track: SceneObjectAnimationTrack;
  thumbnailDataUrl?: string;
  /** The Three.js wrapper node whose matrixWorld is updated in scene world space. */
  container: THREE.Group;
  /** The visual mesh subtree mounted inside `container`. */
  contentGroup: THREE.Group;
  /** Cached previous parent matrix for deterministic follow-through lag during live playback. */
  laggedWorldMatrix: THREE.Matrix4 | null;
  lastEvalTimeSec: number;
}

export interface AddSceneObjectOptions {
  id?: string;
  name?: string;
  role?: SceneObjectRole;
  position?: Vec3Tuple;
  rotationDeg?: Vec3Tuple;
  scale?: Vec3Tuple;
  parent?: SceneObjectParentBinding;
  locked?: boolean;
  visible?: boolean;
  materialMode?: SceneObjectMaterialMode;
  hideStudioFloor?: boolean;
  colorTint?: string;
  assetHash?: string;
  fileName?: string;
  sourceUrl?: string;
  sizeBytes?: number;
  anchors?: SceneObjectAnchor[];
  surfaces?: SceneObjectContactSurface[];
  track?: Partial<SceneObjectAnimationTrack>;
  select?: boolean;
}

const DEFAULT_BRACKET_COLOR_LIGHT = 0x1a73e8;
const DEFAULT_BRACKET_COLOR_DARK = 0x8ab4f8;

function makeObjectId(prefix: string): string {
  const clean = prefix
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 18) || 'obj';
  return `${clean}-${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Crisp architectural corner L-bracket selection indicator (no neon bloom/glow).
 */
function createCornerBracketOverlay(colorHex: number): THREE.LineSegments {
  const positions = new Float32Array(24 * 2 * 3); // 8 corners * 3 axes * 2 endpoints
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const mat = new THREE.LineBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity: 0.92,
    depthTest: false,
  });
  const segs = new THREE.LineSegments(geo, mat);
  segs.renderOrder = 999;
  segs.visible = false;
  segs.frustumCulled = false;
  return segs;
}

function updateCornerBracketBox(segs: THREE.LineSegments, box: THREE.Box3): void {
  if (box.isEmpty()) {
    segs.visible = false;
    return;
  }
  const min = box.min;
  const max = box.max;
  const size = new THREE.Vector3();
  box.getSize(size);
  const armX = Math.min(0.18, Math.max(0.03, size.x * 0.22));
  const armY = Math.min(0.18, Math.max(0.03, size.y * 0.22));
  const armZ = Math.min(0.18, Math.max(0.03, size.z * 0.22));

  const attr = segs.geometry.getAttribute('position') as THREE.BufferAttribute;
  let i = 0;
  const push = (ax: number, ay: number, az: number, bx: number, by: number, bz: number) => {
    attr.setXYZ(i++, ax, ay, az);
    attr.setXYZ(i++, bx, by, bz);
  };

  for (const sx of [0, 1]) {
    for (const sy of [0, 1]) {
      for (const sz of [0, 1]) {
        const cx = sx === 0 ? min.x : max.x;
        const cy = sy === 0 ? min.y : max.y;
        const cz = sz === 0 ? min.z : max.z;
        const dx = sx === 0 ? armX : -armX;
        const dy = sy === 0 ? armY : -armY;
        const dz = sz === 0 ? armZ : -armZ;
        push(cx, cy, cz, cx + dx, cy, cz);
        push(cx, cy, cz, cx, cy + dy, cz);
        push(cx, cy, cz, cx, cy, cz + dz);
      }
    }
  }
  attr.needsUpdate = true;
  segs.visible = true;
}

export class SceneObjectManager {
  public readonly root = new THREE.Group();
  private readonly objects = new Map<string, ManagedSceneObject>();
  private readonly objectOrder: string[] = [];
  private selectedObjectId: string | null = null;
  private transformMode: 'translate' | 'rotate' | 'scale' = 'translate';
  private lastNotice: string | null = null;
  private readonly selectionBrackets: THREE.LineSegments;
  private readonly anchorPipsGroup = new THREE.Group();
  private readonly raycaster = new THREE.Raycaster();
  private currentTimeSec = 0;

  constructor() {
    this.root.name = 'vrm_bench_scene_objects';
    this.selectionBrackets = createCornerBracketOverlay(DEFAULT_BRACKET_COLOR_DARK);
    this.root.add(this.selectionBrackets);
    this.anchorPipsGroup.name = 'vrm_bench_anchor_pips';
    this.root.add(this.anchorPipsGroup);
  }

  public setTheme(theme: 'light' | 'dark'): void {
    const mat = this.selectionBrackets.material as THREE.LineBasicMaterial;
    mat.color.setHex(theme === 'light' ? DEFAULT_BRACKET_COLOR_LIGHT : DEFAULT_BRACKET_COLOR_DARK);
  }

  public getSelectedObjectId(): string | null {
    return this.selectedObjectId;
  }

  public getSelectedContainer(): THREE.Group | null {
    if (!this.selectedObjectId) return null;
    const item = this.objects.get(this.selectedObjectId);
    if (!item || !item.visible || item.locked) return null;
    return item.container;
  }

  public getTransformMode(): 'translate' | 'rotate' | 'scale' {
    return this.transformMode;
  }

  public setTransformMode(mode: 'translate' | 'rotate' | 'scale'): void {
    this.transformMode = mode;
  }

  public setNotice(notice: string | null): void {
    this.lastNotice = notice;
  }

  public selectObject(id: string | null): boolean {
    if (id !== null && !this.objects.has(id)) return false;
    this.selectedObjectId = id;
    this.refreshSelectionVisuals();
    return true;
  }

  public getObjectIds(): string[] {
    return [...this.objectOrder];
  }

  public hasObject(id: string): boolean {
    return this.objects.has(id);
  }

  public getObjectContainer(id: string): THREE.Group | null {
    return this.objects.get(id)?.container ?? null;
  }

  public async addFromBuffer(
    buffer: ArrayBuffer,
    fileName: string,
    options?: AddSceneObjectOptions & { mtlText?: string; mimeType?: string },
    avatarBridge?: SceneObjectAvatarBridge,
  ): Promise<SceneObjectSummary> {
    const payload = await loadSceneObjectFromBuffer(buffer, fileName, {
      mtlText: options?.mtlText,
      mimeType: options?.mimeType,
    });
    const baseName = fileName.replace(/\.[^.]+$/, '') || 'Scene Object';
    const role = options?.role ?? inferObjectRole(payload.baseSizeM, fileName, payload.format);
    const inferred = inferDefaultAnchorsAndSurfaces(role, payload.localMin, payload.localMax);
    const id = options?.id && !this.objects.has(options.id) ? options.id : makeObjectId(baseName);

    const defaultPos =
      role === 'environment'
        ? ([0, 0, 0] as Vec3Tuple)
        : this.chooseDefaultSpawnPosition(role);

    const managed = this.registerManagedObject({
      id,
      name: options?.name?.trim() || baseName,
      sourceType: payload.format === 'image' || payload.format === 'video' ? 'media' : 'file',
      format: payload.format,
      role,
      payload,
      anchors: options?.anchors?.length ? options.anchors : inferred.anchors,
      surfaces: options?.surfaces?.length ? options.surfaces : inferred.surfaces,
      options: {
        ...options,
        fileName,
        sizeBytes: options?.sizeBytes ?? buffer.byteLength,
        position: options?.position ?? defaultPos,
        locked: options?.locked ?? (role === 'environment'),
      },
    });

    this.evaluateIndependent(this.currentTimeSec);
    if (avatarBridge) this.evaluateBoneAttached(this.currentTimeSec, avatarBridge);
    if (options?.select !== false) {
      this.selectedObjectId = managed.id;
    }
    this.refreshSelectionVisuals();
    return this.toSummary(managed);
  }

  public async addMediaFromUrl(
    url: string,
    format: 'image' | 'video',
    name: string,
    options?: AddSceneObjectOptions,
    avatarBridge?: SceneObjectAvatarBridge,
  ): Promise<SceneObjectSummary> {
    const payload = await loadMediaPlaneFromUrl(url, format, name, false);
    const inferred = inferDefaultAnchorsAndSurfaces('media', payload.localMin, payload.localMax);
    const id = options?.id && !this.objects.has(options.id) ? options.id : makeObjectId(name);

    const managed = this.registerManagedObject({
      id,
      name: options?.name?.trim() || name,
      sourceType: 'media',
      format,
      role: options?.role ?? 'media',
      payload,
      anchors: options?.anchors?.length ? options.anchors : inferred.anchors,
      surfaces: options?.surfaces?.length ? options.surfaces : inferred.surfaces,
      options: {
        ...options,
        sourceUrl: url,
        position: options?.position ?? [0, 0, -1.2],
      },
    });

    this.evaluateIndependent(this.currentTimeSec);
    if (avatarBridge) this.evaluateBoneAttached(this.currentTimeSec, avatarBridge);
    if (options?.select !== false) {
      this.selectedObjectId = managed.id;
    }
    this.refreshSelectionVisuals();
    return this.toSummary(managed);
  }

  /**
   * Swap an object's 3D mesh in-place while preserving ID, role, parent binding, anchors,
   * surfaces, and complete 3-layer animation track.
   */
  public async replaceMeshFromBuffer(
    objectId: string,
    buffer: ArrayBuffer,
    fileName: string,
    options?: { mtlText?: string; mimeType?: string; assetHash?: string },
  ): Promise<SceneObjectSummary> {
    const item = this.objects.get(objectId);
    if (!item) throw new Error(`Scene object "${objectId}" not found.`);

    const payload = await loadSceneObjectFromBuffer(buffer, fileName, options);

    // Cleanly dispose old geometry/materials/media
    item.container.remove(item.contentGroup);
    if (item.mixer) {
      item.mixer.stopAllAction();
      item.mixer = null;
    }
    disposeSceneObjectTree(item.contentGroup, {
      videoElement: item.videoElement,
      objectUrl: item.objectUrl,
    });

    // Mount new mesh tree in-place
    item.contentGroup = payload.group;
    item.container.add(item.contentGroup);
    item.sourceType = payload.format === 'image' || payload.format === 'video' ? 'media' : 'file';
    item.format = payload.format;
    item.fileName = fileName;
    item.sizeBytes = buffer.byteLength;
    item.assetHash = options?.assetHash;
    item.triangleCount = payload.triangleCount;
    item.meshCount = payload.meshCount;
    item.baseSizeM = payload.baseSizeM;
    item.localMin = payload.localMin;
    item.localMax = payload.localMax;
    item.animations = payload.animations;
    item.mediaAspect = payload.mediaAspect;
    item.mediaDurationSec = payload.mediaDurationSec;
    item.videoElement = payload.videoElement ?? null;
    item.objectUrl = payload.objectUrl ?? null;
    item.activeEmbeddedClip = payload.animations[0]?.name ?? null;
    if (payload.animations.length > 0) {
      item.mixer = new THREE.AnimationMixer(item.contentGroup);
      this.syncEmbeddedClipAction(item);
    }

    this.applyMeshFlags(item);
    applyObjectMaterialMode(item.contentGroup, item.materialMode);
    item.container.updateMatrixWorld(true);
    this.refreshSelectionVisuals();
    return this.toSummary(item);
  }

  public removeObject(id: string): boolean {
    const item = this.objects.get(id);
    if (!item) return false;
    // Detach any child objects parented to this object back to world space seamlessly
    for (const other of this.objects.values()) {
      if (other.id !== id && other.parent.type === 'object' && other.parent.objectId === id) {
        other.container.updateMatrixWorld(true);
        const worldTrs = decomposeMatrixToTrs(other.container.matrixWorld);
        other.parent = { type: 'world' };
        other.position = worldTrs.position;
        other.rotationDeg = worldTrs.rotationDeg;
        other.scale = worldTrs.scale;
      }
    }
    this.root.remove(item.container);
    if (item.mixer) {
      item.mixer.stopAllAction();
      item.mixer = null;
    }
    disposeSceneObjectTree(item.contentGroup, {
      videoElement: item.videoElement,
      objectUrl: item.objectUrl,
    });
    this.objects.delete(id);
    const idx = this.objectOrder.indexOf(id);
    if (idx >= 0) this.objectOrder.splice(idx, 1);
    if (this.selectedObjectId === id) {
      this.selectedObjectId = this.objectOrder[this.objectOrder.length - 1] ?? null;
    }
    this.refreshSelectionVisuals();
    return true;
  }

  public clearAll(): void {
    for (const id of [...this.objectOrder]) {
      this.removeObject(id);
    }
    this.selectedObjectId = null;
    this.refreshSelectionVisuals();
  }

  public updateObject(
    id: string,
    patch: Partial<{
      name: string;
      role: SceneObjectRole;
      visible: boolean;
      locked: boolean;
      materialMode: SceneObjectMaterialMode;
      castShadow: boolean;
      receiveShadow: boolean;
      hideStudioFloor: boolean;
      position: Vec3Tuple;
      rotationDeg: Vec3Tuple;
      scale: Vec3Tuple;
      activeEmbeddedClip: string | null;
      embeddedClipSpeed: number;
      embeddedClipLoop: boolean;
    }>,
    avatarBridge?: SceneObjectAvatarBridge,
  ): SceneObjectSummary {
    const item = this.objects.get(id);
    if (!item) throw new Error(`Scene object "${id}" not found.`);

    if (patch.name !== undefined && patch.name.trim()) item.name = patch.name.trim();
    if (patch.role !== undefined && patch.role !== item.role) {
      item.role = patch.role;
      if (patch.role === 'environment' && patch.locked === undefined) {
        item.locked = true;
      }
      if (item.anchors.length === 0 || item.surfaces.length === 0) {
        const inferred = inferDefaultAnchorsAndSurfaces(patch.role, item.localMin, item.localMax);
        if (item.anchors.length === 0) item.anchors = inferred.anchors;
        if (item.surfaces.length === 0) item.surfaces = inferred.surfaces;
      }
    }
    if (patch.visible !== undefined) {
      item.visible = patch.visible;
      item.container.visible = patch.visible;
    }
    if (patch.locked !== undefined) item.locked = patch.locked;
    if (patch.materialMode !== undefined && patch.materialMode !== item.materialMode) {
      item.materialMode = patch.materialMode;
      applyObjectMaterialMode(item.contentGroup, patch.materialMode);
    }
    if (patch.castShadow !== undefined) item.castShadow = patch.castShadow;
    if (patch.receiveShadow !== undefined) item.receiveShadow = patch.receiveShadow;
    if (patch.hideStudioFloor !== undefined) item.hideStudioFloor = patch.hideStudioFloor;
    if (patch.position !== undefined) item.position = [...patch.position] as Vec3Tuple;
    if (patch.rotationDeg !== undefined) item.rotationDeg = [...patch.rotationDeg] as Vec3Tuple;
    if (patch.scale !== undefined) {
      item.scale = [
        Math.max(0.0005, patch.scale[0]),
        Math.max(0.0005, patch.scale[1]),
        Math.max(0.0005, patch.scale[2]),
      ];
    }
    if (patch.activeEmbeddedClip !== undefined) {
      item.activeEmbeddedClip = patch.activeEmbeddedClip;
      this.syncEmbeddedClipAction(item);
    }
    if (patch.embeddedClipSpeed !== undefined) item.embeddedClipSpeed = patch.embeddedClipSpeed;
    if (patch.embeddedClipLoop !== undefined) {
      item.embeddedClipLoop = patch.embeddedClipLoop;
      this.syncEmbeddedClipAction(item);
    }

    this.applyMeshFlags(item);
    this.evaluateIndependent(this.currentTimeSec);
    if (avatarBridge) this.evaluateBoneAttached(this.currentTimeSec, avatarBridge);
    this.refreshSelectionVisuals();
    return this.toSummary(item);
  }

  /**
   * Sync object local TRS back from its Three.js container after TransformControls gizmo drag.
   */
  public syncFromContainerTransform(
    id: string,
    avatarBridge?: SceneObjectAvatarBridge,
  ): SceneObjectSummary | null {
    const item = this.objects.get(id);
    if (!item) return null;
    item.container.updateMatrixWorld(true);
    const parentWorld = this.resolveParentWorldMatrix(item.parent, avatarBridge);
    const localTrs = computeSpaceSwitchLocalTransform(item.container.matrixWorld, parentWorld);
    item.position = localTrs.position;
    item.rotationDeg = localTrs.rotationDeg;
    item.scale = localTrs.scale;
    this.refreshSelectionVisuals();
    return this.toSummary(item);
  }

  /**
   * Ground an object flush so its world bounding box bottom rests cleanly at `targetY` (default 0).
   */
  public groundObject(
    id: string,
    targetY = 0,
    avatarBridge?: SceneObjectAvatarBridge,
  ): SceneObjectSummary {
    const item = this.objects.get(id);
    if (!item) throw new Error(`Scene object "${id}" not found.`);
    item.container.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(item.contentGroup);
    if (!box.isEmpty()) {
      const deltaY = targetY - box.min.y;
      if (item.parent.type === 'world') {
        item.position = [item.position[0], round4(item.position[1] + deltaY), item.position[2]];
      } else {
        const shifted = item.container.matrixWorld.clone();
        shifted.elements[13] += deltaY;
        const parentMat = this.resolveParentWorldMatrix(item.parent, avatarBridge);
        const localTrs = computeSpaceSwitchLocalTransform(shifted, parentMat);
        item.position = localTrs.position;
      }
    }
    this.evaluateIndependent(this.currentTimeSec);
    if (avatarBridge) this.evaluateBoneAttached(this.currentTimeSec, avatarBridge);
    this.refreshSelectionVisuals();
    return this.toSummary(item);
  }

  /**
   * Place `objectId` cleanly on top of another object's contact surface (e.g. Mug on Cafe Table).
   */
  public placeOnSurface(
    objectId: string,
    targetObjectId: string,
    options?: {
      surfaceId?: string;
      offset?: Vec3Tuple;
      parentToTarget?: boolean;
    },
    avatarBridge?: SceneObjectAvatarBridge,
  ): SceneObjectSummary {
    const item = this.objects.get(objectId);
    const target = this.objects.get(targetObjectId);
    if (!item) throw new Error(`Scene object "${objectId}" not found.`);
    if (!target) throw new Error(`Target object "${targetObjectId}" not found.`);
    if (objectId === targetObjectId) throw new Error('Cannot place an object onto itself.');

    target.container.updateMatrixWorld(true);
    const surf =
      (options?.surfaceId
        ? target.surfaces.find((s) => s.id === options.surfaceId)
        : target.surfaces[0]) ?? null;
    const localPoint = surf
      ? new THREE.Vector3(
          (surf.minX + surf.maxX) * 0.5 + (options?.offset?.[0] ?? 0),
          surf.localY + (options?.offset?.[1] ?? 0),
          (surf.minZ + surf.maxZ) * 0.5 + (options?.offset?.[2] ?? 0),
        )
      : new THREE.Vector3(
          options?.offset?.[0] ?? 0,
          target.localMax[1] + (options?.offset?.[1] ?? 0),
          options?.offset?.[2] ?? 0,
        );

    const worldPoint = localPoint.clone().applyMatrix4(target.container.matrixWorld);

    if (options?.parentToTarget) {
      item.parent = { type: 'object', objectId: targetObjectId, surfaceId: surf?.id };
      item.position = [round4(localPoint.x), round4(localPoint.y), round4(localPoint.z)];
    } else {
      item.parent = { type: 'world' };
      item.position = [round4(worldPoint.x), round4(worldPoint.y), round4(worldPoint.z)];
    }
    this.evaluateIndependent(this.currentTimeSec);
    if (avatarBridge) this.evaluateBoneAttached(this.currentTimeSec, avatarBridge);
    // Fine-ground to exact surface Y accounting for any rotation
    return this.groundObject(objectId, worldPoint.y, avatarBridge);
  }

  /**
   * Layer 1 Space-Switching: Attach/Detach/Transfer parent seamlessly.
   * When `preserveWorldPose` is true, computes exact inverse-parent matrix so zero teleport pop occurs.
   * When `recordAtTimeSec` is provided, stamps an ownership handoff keyframe on the object's track!
   */
  public setParentBinding(
    objectId: string,
    parent: SceneObjectParentBinding,
    options: {
      preserveWorldPose?: boolean;
      localPosition?: Vec3Tuple;
      localRotationDeg?: Vec3Tuple;
      localScale?: Vec3Tuple;
      snapGripToBone?: boolean;
      recordAtTimeSec?: number;
      inertiaLagSec?: number;
      label?: string;
    },
    avatarBridge?: SceneObjectAvatarBridge,
  ): SceneObjectSummary {
    const item = this.objects.get(objectId);
    if (!item) throw new Error(`Scene object "${objectId}" not found.`);
    if (parent.type === 'object' && parent.objectId === objectId) {
      throw new Error('Cannot parent an object to itself.');
    }

    item.container.updateMatrixWorld(true);
    const currentWorldMat = item.container.matrixWorld.clone();
    const newParentMat = this.resolveParentWorldMatrix(parent, avatarBridge);

    let localPos: Vec3Tuple;
    let localRot: Vec3Tuple;
    let localScale: Vec3Tuple;

    if (options.snapGripToBone && parent.type === 'bone') {
      const grip = item.anchors.find((a) => a.kind === 'grip') ?? item.anchors[0];
      localPos = grip
        ? [round4(-grip.position[0] * item.scale[0]), round4(-grip.position[1] * item.scale[1]), round4(-grip.position[2] * item.scale[2])]
        : [0, 0, 0];
      localRot = options.localRotationDeg ?? [0, 0, 0];
      localScale = options.localScale ?? [...item.scale] as Vec3Tuple;
    } else if (options.preserveWorldPose !== false && !options.localPosition) {
      const preserved = computeSpaceSwitchLocalTransform(currentWorldMat, newParentMat);
      localPos = preserved.position;
      localRot = options.localRotationDeg ?? preserved.rotationDeg;
      localScale = options.localScale ?? preserved.scale;
    } else {
      localPos = options.localPosition ?? [0, 0, 0];
      localRot = options.localRotationDeg ?? [...item.rotationDeg] as Vec3Tuple;
      localScale = options.localScale ?? [...item.scale] as Vec3Tuple;
    }

    if (options.recordAtTimeSec !== undefined) {
      const t = round3(Math.max(0, options.recordAtTimeSec));
      const existingIdx = item.track.ownershipKeyframes.findIndex((k) => Math.abs(k.timeSec - t) < 0.02);
      const kf: SceneObjectOwnershipKeyframe = {
        id: existingIdx >= 0 ? item.track.ownershipKeyframes[existingIdx].id : `own-${Date.now().toString(36).slice(-5)}`,
        timeSec: t,
        parent,
        localPosition: localPos,
        localRotationDeg: localRot,
        localScale: localScale,
        ...(options.inertiaLagSec !== undefined ? { inertiaLagSec: options.inertiaLagSec } : {}),
        ...(options.label ? { label: options.label } : {}),
      };
      if (existingIdx >= 0) {
        item.track.ownershipKeyframes[existingIdx] = kf;
      } else {
        item.track.ownershipKeyframes.push(kf);
        item.track.ownershipKeyframes.sort((a, b) => a.timeSec - b.timeSec);
      }
    } else {
      item.parent = parent;
      item.position = localPos;
      item.rotationDeg = localRot;
      item.scale = localScale;
    }

    this.evaluateIndependent(this.currentTimeSec);
    if (avatarBridge) this.evaluateBoneAttached(this.currentTimeSec, avatarBridge);
    this.refreshSelectionVisuals();
    return this.toSummary(item);
  }

  public setAnchor(objectId: string, anchor: SceneObjectAnchor): SceneObjectSummary {
    const item = this.objects.get(objectId);
    if (!item) throw new Error(`Scene object "${objectId}" not found.`);
    const idx = item.anchors.findIndex((a) => a.id === anchor.id);
    if (idx >= 0) {
      item.anchors[idx] = { ...anchor };
    } else {
      item.anchors.push({ ...anchor });
    }
    this.refreshSelectionVisuals();
    return this.toSummary(item);
  }

  public setAnimationTrack(
    objectId: string,
    patch: {
      transformKeyframes?: SceneObjectTransformKeyframe[];
      ownershipKeyframes?: SceneObjectOwnershipKeyframe[];
      reverseIkBindings?: SceneObjectReverseIkBinding[];
      stampTransformAtTimeSec?: number;
      clearTrack?: boolean;
    },
    avatarBridge?: SceneObjectAvatarBridge,
  ): SceneObjectSummary {
    const item = this.objects.get(objectId);
    if (!item) throw new Error(`Scene object "${objectId}" not found.`);

    if (patch.clearTrack) {
      item.track = { transformKeyframes: [], ownershipKeyframes: [], reverseIkBindings: [] };
    }
    if (patch.transformKeyframes !== undefined) {
      item.track.transformKeyframes = [...patch.transformKeyframes].sort((a, b) => a.timeSec - b.timeSec);
    }
    if (patch.ownershipKeyframes !== undefined) {
      item.track.ownershipKeyframes = [...patch.ownershipKeyframes].sort((a, b) => a.timeSec - b.timeSec);
    }
    if (patch.reverseIkBindings !== undefined) {
      item.track.reverseIkBindings = [...patch.reverseIkBindings];
    }
    if (patch.stampTransformAtTimeSec !== undefined) {
      const t = round3(Math.max(0, patch.stampTransformAtTimeSec));
      const idx = item.track.transformKeyframes.findIndex((k) => Math.abs(k.timeSec - t) < 0.02);
      const kf: SceneObjectTransformKeyframe = {
        id: idx >= 0 ? item.track.transformKeyframes[idx].id : `tkf-${Date.now().toString(36).slice(-5)}`,
        timeSec: t,
        position: [...item.position] as Vec3Tuple,
        rotationDeg: [...item.rotationDeg] as Vec3Tuple,
        scale: [...item.scale] as Vec3Tuple,
        ease: 'smoothstep',
      };
      if (idx >= 0) {
        item.track.transformKeyframes[idx] = kf;
      } else {
        item.track.transformKeyframes.push(kf);
        item.track.transformKeyframes.sort((a, b) => a.timeSec - b.timeSec);
      }
    }

    this.evaluateIndependent(this.currentTimeSec);
    if (avatarBridge) this.evaluateBoneAttached(this.currentTimeSec, avatarBridge);
    this.refreshSelectionVisuals();
    return this.toSummary(item);
  }

  /**
   * Resolve a semantic `"objectId:anchorName"` string to its live world-space position & rotation.
   */
  public resolveWorldAnchor(ref: string): {
    objectId: string;
    anchor: SceneObjectWorldAnchor;
  } | null {
    const parsed = parseAnchorRef(ref);
    if (!parsed) return null;
    const item = this.objects.get(parsed.objectId);
    if (!item) return null;
    const anchor = item.anchors.find((a) => a.id === parsed.anchorId);
    if (!anchor) return null;
    item.container.updateMatrixWorld(true);
    return {
      objectId: item.id,
      anchor: this.computeWorldAnchor(item, anchor),
    };
  }

  /**
   * Find the nearest magnetic anchor to a world-space point (used during Sculpt Studio effector dragging).
   */
  public findNearestSnapAnchor(
    worldPoint: Vec3Tuple,
    maxDistanceM = 0.16,
  ): { objectId: string; objectName: string; anchor: SceneObjectWorldAnchor; distanceM: number } | null {
    const target = new THREE.Vector3(worldPoint[0], worldPoint[1], worldPoint[2]);
    let best: { objectId: string; objectName: string; anchor: SceneObjectWorldAnchor; distanceM: number } | null = null;
    for (const item of this.objects.values()) {
      if (!item.visible) continue;
      item.container.updateMatrixWorld(true);
      for (const a of item.anchors) {
        const wa = this.computeWorldAnchor(item, a);
        const dist = target.distanceTo(new THREE.Vector3(...wa.worldPosition));
        if (dist <= maxDistanceM && (!best || dist < best.distanceM)) {
          best = { objectId: item.id, objectName: item.name, anchor: wa, distanceM: round4(dist) };
        }
      }
    }
    return best;
  }

  /**
   * Phase A of Deterministic Frame Evaluation:
   * Evaluate world-space and object-parented objects, embedded GLB/FBX animations, and video sync.
   */
  public evaluateIndependent(timeSec: number): void {
    this.currentTimeSec = timeSec;
    // Two passes: world-parented first, then object-parented children
    for (const pass of [0, 1]) {
      for (const id of this.objectOrder) {
        const item = this.objects.get(id);
        if (!item) continue;
        const ownership = resolveOwnershipAtTime(
          item.track.ownershipKeyframes,
          {
            parent: item.parent,
            position: item.position,
            rotationDeg: item.rotationDeg,
            scale: item.scale,
          },
          timeSec,
        );
        const isWorld = ownership.parent.type === 'world';
        const isObjectChild = ownership.parent.type === 'object';
        if ((pass === 0 && !isWorld) || (pass === 1 && !isObjectChild)) continue;

        const trs =
          item.track.transformKeyframes.length > 0
            ? evaluateTransformTrack(item.track.transformKeyframes, timeSec, {
                position: ownership.localPosition,
                rotationDeg: ownership.localRotationDeg,
                scale: ownership.localScale,
              })
            : {
                position: ownership.localPosition,
                rotationDeg: ownership.localRotationDeg,
                scale: ownership.localScale,
              };

        const localMat = composeLocalMatrix(trs.position, trs.rotationDeg, trs.scale);
        const parentMat = this.resolveParentWorldMatrix(ownership.parent);
        const worldMat = parentMat.multiply(localMat);
        this.applyWorldMatrixToContainer(item, worldMat);

        this.syncEmbeddedMediaAtTime(item, timeSec);
      }
    }
    this.refreshSelectionVisuals();
  }

  /**
   * Phase B (Layer 2): Return active Reverse-IK constraints with resolved live world anchor poses.
   */
  public getActiveReverseIkTargets(timeSec: number): Array<{
    evaluated: EvaluatedReverseIkBinding;
    worldPosition: Vec3Tuple;
    worldRotationDeg: Vec3Tuple;
  }> {
    const list = this.objectOrder
      .map((id) => this.objects.get(id)!)
      .filter(Boolean);
    const active = resolveActiveReverseIkBindings(list, timeSec);
    const out: Array<{
      evaluated: EvaluatedReverseIkBinding;
      worldPosition: Vec3Tuple;
      worldRotationDeg: Vec3Tuple;
    }> = [];
    for (const ev of active) {
      const item = this.objects.get(ev.objectId);
      if (!item) continue;
      const anchor = item.anchors.find((a) => a.id === ev.binding.anchorId);
      if (!anchor) continue;
      const wa = this.computeWorldAnchor(item, anchor);
      const off = ev.binding.offset ?? [0, 0, 0];
      out.push({
        evaluated: ev,
        worldPosition: [
          round4(wa.worldPosition[0] + off[0]),
          round4(wa.worldPosition[1] + off[1]),
          round4(wa.worldPosition[2] + off[2]),
        ],
        worldRotationDeg: wa.worldRotationDeg,
      });
    }
    return out;
  }

  /**
   * Phase C (Layer 3): Collect all visible contact surfaces in world space for Generalized Surface Lock.
   */
  public getWorldContactSurfaces(): WorldContactSurface[] {
    const out: WorldContactSurface[] = [];
    for (const id of this.objectOrder) {
      const item = this.objects.get(id);
      if (!item || !item.visible || item.surfaces.length === 0) continue;
      item.container.updateMatrixWorld(true);
      const worldMatrix = item.container.matrixWorld.clone();
      const invWorldMatrix = worldMatrix.clone().invert();
      for (const s of item.surfaces) {
        out.push({
          objectId: item.id,
          surfaceId: s.id,
          worldMatrix,
          invWorldMatrix,
          localY: s.localY,
          minX: s.minX,
          maxX: s.maxX,
          minZ: s.minZ,
          maxZ: s.maxZ,
          walkable: s.walkable,
          blocking: s.blocking,
        });
      }
    }
    return out;
  }

  /**
   * Phase D (Layer 1): Update avatar bone-attached objects after avatar skeleton finalization,
   * applying optional analytical follow-through lag.
   */
  public evaluateBoneAttached(timeSec: number, avatarBridge: SceneObjectAvatarBridge): void {
    this.currentTimeSec = timeSec;
    for (const id of this.objectOrder) {
      const item = this.objects.get(id);
      if (!item) continue;
      const ownership = resolveOwnershipAtTime(
        item.track.ownershipKeyframes,
        {
          parent: item.parent,
          position: item.position,
          rotationDeg: item.rotationDeg,
          scale: item.scale,
        },
        timeSec,
      );
      if (ownership.parent.type !== 'bone') continue;

      const boneWorld = avatarBridge.getBoneWorldMatrix(ownership.parent.bone);
      if (!boneWorld) continue;

      const localMat = composeLocalMatrix(
        ownership.localPosition,
        ownership.localRotationDeg,
        ownership.localScale,
      );
      let finalWorld = boneWorld.clone().multiply(localMat);

      if (ownership.inertiaLagSec > 0 && item.laggedWorldMatrix) {
        const dt = Math.abs(timeSec - item.lastEvalTimeSec);
        if (dt > 0 && dt < 0.25) {
          const lagStrength = Math.min(0.6, ownership.inertiaLagSec / (ownership.inertiaLagSec + dt));
          finalWorld = blendFollowThroughMatrix(finalWorld, item.laggedWorldMatrix, lagStrength);
        }
      }

      item.laggedWorldMatrix = finalWorld.clone();
      item.lastEvalTimeSec = timeSec;
      this.applyWorldMatrixToContainer(item, finalWorld);
      this.syncEmbeddedMediaAtTime(item, timeSec);
    }
    this.refreshSelectionVisuals();
  }

  /**
   * Raycast selectable (visible & unlocked) scene objects in the viewport.
   */
  public pickObject(ndc: THREE.Vector2, camera: THREE.Camera): string | null {
    const meshes: THREE.Object3D[] = [];
    for (const id of this.objectOrder) {
      const item = this.objects.get(id);
      if (!item || !item.visible || item.locked) continue;
      meshes.push(item.contentGroup);
    }
    if (meshes.length === 0) return null;
    this.raycaster.setFromCamera(ndc, camera);
    const hits = this.raycaster.intersectObjects(meshes, true);
    if (hits.length === 0) return null;
    let node: THREE.Object3D | null = hits[0].object;
    while (node) {
      const objId = node.userData?.__sceneObjectId as string | undefined;
      if (objId && this.objects.has(objId)) return objId;
      node = node.parent;
    }
    return null;
  }

  /**
   * Magnetic Surface Raycast: when dropping a file or dragging an object onto the canvas,
   * tests visible `surface` objects first, then falls back to studio floor plane Y = 0.
   */
  public raycastPlacementPoint(
    ndc: THREE.Vector2,
    camera: THREE.Camera,
    excludeObjectId?: string,
  ): {
    point: Vec3Tuple;
    hitObjectId: string | null;
    hitSurfaceId: string | null;
  } {
    this.raycaster.setFromCamera(ndc, camera);
    const surfaceRoots: THREE.Object3D[] = [];
    for (const id of this.objectOrder) {
      const item = this.objects.get(id);
      if (!item || !item.visible || item.id === excludeObjectId) continue;
      if (item.role === 'surface' || item.role === 'environment') {
        surfaceRoots.push(item.contentGroup);
      }
    }
    if (surfaceRoots.length > 0) {
      const hits = this.raycaster.intersectObjects(surfaceRoots, true);
      for (const h of hits) {
        // Prefer upward-facing horizontal surfaces
        let node: THREE.Object3D | null = h.object;
        let objId: string | null = null;
        while (node) {
          if (typeof node.userData?.__sceneObjectId === 'string') {
            objId = node.userData.__sceneObjectId;
            break;
          }
          node = node.parent;
        }
        if (objId) {
          const item = this.objects.get(objId);
          return {
            point: [round4(h.point.x), round4(h.point.y), round4(h.point.z)],
            hitObjectId: objId,
            hitSurfaceId: item?.surfaces[0]?.id ?? null,
          };
        }
      }
    }

    // Fallback to studio floor Y = 0
    const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const hitPoint = new THREE.Vector3();
    if (this.raycaster.ray.intersectPlane(floorPlane, hitPoint)) {
      return {
        point: [
          round4(Math.max(-8, Math.min(8, hitPoint.x))),
          0,
          round4(Math.max(-8, Math.min(8, hitPoint.z))),
        ],
        hitObjectId: null,
        hitSurfaceId: null,
      };
    }
    return { point: [0, 0, 0.5], hitObjectId: null, hitSurfaceId: null };
  }

  public isStudioFloorHiddenByEnvironment(): boolean {
    for (const item of this.objects.values()) {
      if (item.visible && item.role === 'environment' && item.hideStudioFloor) {
        return true;
      }
    }
    return false;
  }

  public getStateSnapshot(): SceneObjectsState {
    const objects = this.objectOrder
      .map((id) => this.objects.get(id))
      .filter((o): o is ManagedSceneObject => Boolean(o))
      .map((o) => this.toSummary(o));
    return {
      objects,
      selectedObjectId: this.selectedObjectId,
      transformMode: this.transformMode,
      lastNotice: this.lastNotice,
      studioFloorHiddenByEnvironment: this.isStudioFloorHiddenByEnvironment(),
    };
  }

  public getSummary(id: string): SceneObjectSummary | null {
    const item = this.objects.get(id);
    return item ? this.toSummary(item) : null;
  }

  public exportSceneProject(name = 'VRM Playground Scene'): SceneProjectDocument {
    const entries: SceneProjectObjectEntry[] = this.objectOrder
      .map((id) => this.objects.get(id))
      .filter((o): o is ManagedSceneObject => Boolean(o))
      .map((o) => ({
        id: o.id,
        name: o.name,
        sourceType: o.sourceType,
        format: o.format,
        ...(o.assetHash ? { assetHash: o.assetHash } : {}),
        ...(o.fileName ? { fileName: o.fileName } : {}),
        ...(o.sourceUrl ? { sourceUrl: o.sourceUrl } : {}),
        role: o.role,
        visible: o.visible,
        locked: o.locked,
        materialMode: o.materialMode,
        castShadow: o.castShadow,
        receiveShadow: o.receiveShadow,
        hideStudioFloor: o.hideStudioFloor,
        position: [...o.position] as Vec3Tuple,
        rotationDeg: [...o.rotationDeg] as Vec3Tuple,
        scale: [...o.scale] as Vec3Tuple,
        parent: { ...o.parent },
        anchors: o.anchors.map((a) => ({ ...a })),
        surfaces: o.surfaces.map((s) => ({ ...s })),
        activeEmbeddedClip: o.activeEmbeddedClip,
        embeddedClipSpeed: o.embeddedClipSpeed,
        embeddedClipLoop: o.embeddedClipLoop,
        ...(o.colorTint ? { colorTint: o.colorTint } : {}),
        track: {
          transformKeyframes: o.track.transformKeyframes.map((k) => ({ ...k })),
          ownershipKeyframes: o.track.ownershipKeyframes.map((k) => ({ ...k })),
          reverseIkBindings: o.track.reverseIkBindings.map((b) => ({ ...b })),
        },
      }));
    return {
      format: 'vrm-playground-scene',
      version: '1.0.0',
      savedAt: new Date().toISOString(),
      name,
      objects: entries,
    };
  }

  public dispose(): void {
    this.clearAll();
    this.selectionBrackets.geometry.dispose();
    (this.selectionBrackets.material as THREE.Material).dispose();
  }

  // ---- Internal helpers ----

  private chooseDefaultSpawnPosition(role?: SceneObjectRole): Vec3Tuple {
    const count = this.objectOrder.length;
    if (role === 'environment') return [0, 0, 0];
    if (role === 'media') return [0, 0, -1.15];
    const ring = 0.75 + Math.floor(count / 4) * 0.45;
    const angle = (count * Math.PI) / 3;
    return [round3(Math.sin(angle) * ring), 0, round3(Math.cos(angle) * ring)];
  }

  private registerManagedObject(params: {
    id: string;
    name: string;
    sourceType: 'file' | 'media' | 'url';
    format: SceneObjectFormat;
    role: SceneObjectRole;
    payload: LoadedObjectPayload;
    anchors: SceneObjectAnchor[];
    surfaces: SceneObjectContactSurface[];
    options?: AddSceneObjectOptions;
  }): ManagedSceneObject {
    const container = new THREE.Group();
    container.name = `scene_obj_${params.id}`;
    container.userData.__sceneObjectId = params.id;
    params.payload.group.userData.__sceneObjectId = params.id;
    container.add(params.payload.group);

    const visible = params.options?.visible ?? true;
    container.visible = visible;
    this.root.add(container);

    const activeClip = params.payload.animations[0]?.name ?? null;
    const mixer =
      params.payload.animations.length > 0
        ? new THREE.AnimationMixer(params.payload.group)
        : null;

    const managed: ManagedSceneObject = {
      id: params.id,
      name: params.name,
      sourceType: params.sourceType,
      format: params.format,
      assetHash: params.options?.assetHash,
      fileName: params.options?.fileName,
      sourceUrl: params.options?.sourceUrl,
      sizeBytes: params.options?.sizeBytes,
      role: params.role,
      visible,
      locked: params.options?.locked ?? (params.role === 'environment'),
      materialMode: params.options?.materialMode ?? 'original',
      castShadow: true,
      receiveShadow: true,
      hideStudioFloor: params.options?.hideStudioFloor ?? false,
      triangleCount: params.payload.triangleCount,
      meshCount: params.payload.meshCount,
      baseSizeM: params.payload.baseSizeM,
      localMin: params.payload.localMin,
      localMax: params.payload.localMax,
      position: params.options?.position ? ([...params.options.position] as Vec3Tuple) : [0, 0, 0],
      rotationDeg: params.options?.rotationDeg ? ([...params.options.rotationDeg] as Vec3Tuple) : [0, 0, 0],
      scale: params.options?.scale ? ([...params.options.scale] as Vec3Tuple) : [1, 1, 1],
      parent: params.options?.parent ?? { type: 'world' },
      anchors: params.anchors.map((a) => ({ ...a })),
      surfaces: params.surfaces.map((s) => ({ ...s })),
      animations: params.payload.animations,
      mixer,
      activeEmbeddedClip: activeClip,
      embeddedClipSpeed: 1,
      embeddedClipLoop: true,
      mediaAspect: params.payload.mediaAspect,
      mediaDurationSec: params.payload.mediaDurationSec,
      videoElement: params.payload.videoElement ?? null,
      objectUrl: params.payload.objectUrl ?? null,
      colorTint: params.options?.colorTint,
      track: {
        transformKeyframes: params.options?.track?.transformKeyframes
          ? [...params.options.track.transformKeyframes]
          : [],
        ownershipKeyframes: params.options?.track?.ownershipKeyframes
          ? [...params.options.track.ownershipKeyframes]
          : [],
        reverseIkBindings: params.options?.track?.reverseIkBindings
          ? [...params.options.track.reverseIkBindings]
          : [],
      },
      container,
      contentGroup: params.payload.group,
      laggedWorldMatrix: null,
      lastEvalTimeSec: 0,
    };

    this.applyMeshFlags(managed);
    if (managed.materialMode === 'toon') {
      applyObjectMaterialMode(managed.contentGroup, 'toon');
    }
    this.syncEmbeddedClipAction(managed);

    this.objects.set(managed.id, managed);
    this.objectOrder.push(managed.id);
    return managed;
  }

  private applyMeshFlags(item: ManagedSceneObject): void {
    item.contentGroup.traverse((node) => {
      node.userData.__sceneObjectId = item.id;
      const mesh = node as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.castShadow = item.castShadow;
        mesh.receiveShadow = item.receiveShadow;
      }
    });
  }

  private syncEmbeddedClipAction(item: ManagedSceneObject): void {
    if (!item.mixer) return;
    item.mixer.stopAllAction();
    if (!item.activeEmbeddedClip) return;
    const clip = item.animations.find((c) => c.name === item.activeEmbeddedClip);
    if (!clip) return;
    const action = item.mixer.clipAction(clip);
    action.setLoop(item.embeddedClipLoop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
    action.clampWhenFinished = !item.embeddedClipLoop;
    action.play();
  }

  private syncEmbeddedMediaAtTime(item: ManagedSceneObject, timeSec: number): void {
    if (item.mixer && item.activeEmbeddedClip) {
      const clip = item.animations.find((c) => c.name === item.activeEmbeddedClip);
      if (clip && clip.duration > 0) {
        const scaled = timeSec * item.embeddedClipSpeed;
        const wrapped = item.embeddedClipLoop
          ? ((scaled % clip.duration) + clip.duration) % clip.duration
          : Math.min(clip.duration, Math.max(0, scaled));
        item.mixer.setTime(wrapped);
      }
    }
    if (item.videoElement && item.mediaDurationSec && item.mediaDurationSec > 0) {
      const wrapped = ((timeSec % item.mediaDurationSec) + item.mediaDurationSec) % item.mediaDurationSec;
      if (Math.abs(item.videoElement.currentTime - wrapped) > 0.08) {
        try {
          item.videoElement.currentTime = wrapped;
        } catch {
          // Ignore seek errors before video readyState
        }
      }
    }
  }

  private resolveParentWorldMatrix(
    parent: SceneObjectParentBinding,
    avatarBridge?: SceneObjectAvatarBridge,
  ): THREE.Matrix4 {
    if (parent.type === 'world') return new THREE.Matrix4();
    if (parent.type === 'object') {
      const target = this.objects.get(parent.objectId);
      if (target) {
        target.container.updateMatrixWorld(true);
        return target.container.matrixWorld.clone();
      }
      return new THREE.Matrix4();
    }
    const boneMat = avatarBridge?.getBoneWorldMatrix(parent.bone);
    return boneMat ? boneMat.clone() : new THREE.Matrix4();
  }

  private applyWorldMatrixToContainer(item: ManagedSceneObject, worldMat: THREE.Matrix4): void {
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    worldMat.decompose(p, q, s);
    item.container.position.copy(p);
    item.container.quaternion.copy(q);
    item.container.scale.copy(s);
    item.container.updateMatrixWorld(true);
  }

  private refreshSelectionVisuals(): void {
    if (!this.selectedObjectId) {
      this.selectionBrackets.visible = false;
      return;
    }
    const item = this.objects.get(this.selectedObjectId);
    if (!item || !item.visible) {
      this.selectionBrackets.visible = false;
      return;
    }
    item.container.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(item.contentGroup);
    updateCornerBracketBox(this.selectionBrackets, box);
  }

  private computeWorldAnchor(
    item: ManagedSceneObject,
    anchor: SceneObjectAnchor,
  ): SceneObjectWorldAnchor {
    const wp = new THREE.Vector3(...anchor.position).applyMatrix4(item.container.matrixWorld);
    const localQ = eulerDegToQuaternion(anchor.rotationDeg);
    const worldQ = item.container.getWorldQuaternion(new THREE.Quaternion()).multiply(localQ);
    return {
      ...anchor,
      worldPosition: [round4(wp.x), round4(wp.y), round4(wp.z)],
      worldRotationDeg: quaternionToEulerDeg(worldQ),
    };
  }

  private toSummary(item: ManagedSceneObject): SceneObjectSummary {
    item.container.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(item.contentGroup);
    const size = new THREE.Vector3();
    if (!box.isEmpty()) {
      box.getSize(size);
    } else {
      size.set(
        item.baseSizeM[0] * item.scale[0],
        item.baseSizeM[1] * item.scale[1],
        item.baseSizeM[2] * item.scale[2],
      );
      box.min.set(0, 0, 0);
      box.max.copy(size);
    }
    const worldSizeM: Vec3Tuple = [round4(size.x), round4(size.y), round4(size.z)];
    const worldQuat = item.container.getWorldQuaternion(new THREE.Quaternion());
    const worldPos = item.container.getWorldPosition(new THREE.Vector3());

    return {
      id: item.id,
      name: item.name,
      sourceType: item.sourceType,
      format: item.format,
      ...(item.assetHash ? { assetHash: item.assetHash } : {}),
      ...(item.fileName ? { fileName: item.fileName } : {}),
      ...(item.sizeBytes !== undefined ? { sizeBytes: item.sizeBytes } : {}),
      role: item.role,
      visible: item.visible,
      locked: item.locked,
      materialMode: item.materialMode,
      castShadow: item.castShadow,
      receiveShadow: item.receiveShadow,
      hideStudioFloor: item.hideStudioFloor,
      triangleCount: item.triangleCount,
      meshCount: item.meshCount,
      baseSizeM: [...item.baseSizeM] as Vec3Tuple,
      worldSizeM,
      worldBoundsMin: [round4(box.min.x), round4(box.min.y), round4(box.min.z)],
      worldBoundsMax: [round4(box.max.x), round4(box.max.y), round4(box.max.z)],
      position: [...item.position] as Vec3Tuple,
      rotationDeg: [...item.rotationDeg] as Vec3Tuple,
      scale: [...item.scale] as Vec3Tuple,
      worldPosition: [round4(worldPos.x), round4(worldPos.y), round4(worldPos.z)],
      worldRotationDeg: quaternionToEulerDeg(worldQuat),
      parent: { ...item.parent },
      anchors: item.anchors.map((a) => this.computeWorldAnchor(item, a)),
      surfaces: item.surfaces.map((s) => ({ ...s })),
      embeddedClips: item.animations.map((c) => c.name || 'Clip'),
      activeEmbeddedClip: item.activeEmbeddedClip,
      embeddedClipSpeed: item.embeddedClipSpeed,
      embeddedClipLoop: item.embeddedClipLoop,
      ...(item.mediaAspect !== undefined ? { mediaAspect: round3(item.mediaAspect) } : {}),
      ...(item.mediaDurationSec !== undefined ? { mediaDurationSec: item.mediaDurationSec } : {}),
      ...(item.colorTint ? { colorTint: item.colorTint } : {}),
      scaleWarning: checkScaleAnomaly(worldSizeM),
      track: {
        transformKeyframes: item.track.transformKeyframes.map((k) => ({ ...k })),
        ownershipKeyframes: item.track.ownershipKeyframes.map((k) => ({ ...k })),
        reverseIkBindings: item.track.reverseIkBindings.map((b) => ({ ...b })),
      },
      ...(item.thumbnailDataUrl ? { thumbnailDataUrl: item.thumbnailDataUrl } : {}),
    };
  }
}
