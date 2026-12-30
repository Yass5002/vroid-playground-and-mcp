import type { PbikEffectorId } from '../retarget/pbikSolver';
import type { ActiveHandPresetId, VrmHumanBoneName } from '../retarget/types';

export const SCENE_OBJECT_ROLES = ['prop', 'surface', 'environment', 'media'] as const;
export type SceneObjectRole = (typeof SCENE_OBJECT_ROLES)[number];

export const SCENE_OBJECT_FORMATS = [
  'glb',
  'gltf',
  'obj',
  'fbx',
  'stl',
  'ply',
  'image',
  'video',
] as const;
export type SceneObjectFormat = (typeof SCENE_OBJECT_FORMATS)[number];

export const SCENE_OBJECT_MATERIAL_MODES = ['original', 'toon'] as const;
export type SceneObjectMaterialMode = (typeof SCENE_OBJECT_MATERIAL_MODES)[number];

export const SCENE_OBJECT_ANCHOR_KINDS = ['grip', 'seat', 'surface', 'step', 'target'] as const;
export type SceneObjectAnchorKind = (typeof SCENE_OBJECT_ANCHOR_KINDS)[number];

export type Vec3Tuple = [number, number, number];

export interface SceneObjectAnchor {
  id: string;
  label: string;
  kind: SceneObjectAnchorKind;
  /** Position in object local space (meters, relative to bottom-center pivot). */
  position: Vec3Tuple;
  /** Local Euler XYZ orientation in degrees. */
  rotationDeg: Vec3Tuple;
  /** Optional recommended finger curl preset when snapping a hand here. */
  suggestedHandPreset?: ActiveHandPresetId;
}

export interface SceneObjectWorldAnchor extends SceneObjectAnchor {
  worldPosition: Vec3Tuple;
  worldRotationDeg: Vec3Tuple;
}

export interface SceneObjectContactSurface {
  id: string;
  label: string;
  /** Surface top plane Y in object local space. */
  localY: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  walkable: boolean;
  blocking: boolean;
}

export type SceneObjectParentBinding =
  | { type: 'world' }
  | { type: 'bone'; bone: VrmHumanBoneName }
  | { type: 'object'; objectId: string; surfaceId?: string };

export type SceneObjectEase = 'smoothstep' | 'linear' | 'easeInOut';

export interface SceneObjectTransformKeyframe {
  id: string;
  timeSec: number;
  position: Vec3Tuple;
  rotationDeg: Vec3Tuple;
  scale: Vec3Tuple;
  ease: SceneObjectEase;
  label?: string;
}

export interface SceneObjectOwnershipKeyframe {
  id: string;
  timeSec: number;
  parent: SceneObjectParentBinding;
  localPosition: Vec3Tuple;
  localRotationDeg: Vec3Tuple;
  localScale: Vec3Tuple;
  /** Optional analytical follow-through lag in seconds (0 = rigid attachment). */
  inertiaLagSec?: number;
  label?: string;
}

export interface SceneObjectReverseIkBinding {
  id: string;
  startSec: number;
  endSec: number;
  fadeInSec: number;
  fadeOutSec: number;
  effector: PbikEffectorId;
  anchorId: string;
  weight: number;
  matchRotation: boolean;
  offset?: Vec3Tuple;
  enabled: boolean;
  label?: string;
}

export interface SceneObjectAnimationTrack {
  transformKeyframes: SceneObjectTransformKeyframe[];
  ownershipKeyframes: SceneObjectOwnershipKeyframe[];
  reverseIkBindings: SceneObjectReverseIkBinding[];
}

export interface SceneObjectScaleWarning {
  kind: 'too_large' | 'too_small';
  maxDimensionM: number;
  suggestedScale: number;
  message: string;
}

export interface SceneObjectSummary {
  id: string;
  name: string;
  sourceType: 'file' | 'media' | 'url';
  format: SceneObjectFormat;
  assetHash?: string;
  fileName?: string;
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
  /** Unscaled base local bounding box extents in meters. */
  baseSizeM: Vec3Tuple;
  /** Current world-space bounding box extents in meters. */
  worldSizeM: Vec3Tuple;
  /** Current world-space bounding box min/max corners. */
  worldBoundsMin: Vec3Tuple;
  worldBoundsMax: Vec3Tuple;
  /** Local transform relative to active parent. */
  position: Vec3Tuple;
  rotationDeg: Vec3Tuple;
  scale: Vec3Tuple;
  /** Evaluated live world transform. */
  worldPosition: Vec3Tuple;
  worldRotationDeg: Vec3Tuple;
  parent: SceneObjectParentBinding;
  anchors: SceneObjectWorldAnchor[];
  surfaces: SceneObjectContactSurface[];
  embeddedClips: string[];
  activeEmbeddedClip: string | null;
  embeddedClipSpeed: number;
  embeddedClipLoop: boolean;
  mediaAspect?: number;
  mediaDurationSec?: number | null;
  colorTint?: string;
  scaleWarning: SceneObjectScaleWarning | null;
  track: SceneObjectAnimationTrack;
  thumbnailDataUrl?: string;
}

export interface SceneObjectsState {
  objects: SceneObjectSummary[];
  selectedObjectId: string | null;
  transformMode: 'translate' | 'rotate' | 'scale';
  lastNotice: string | null;
  /** True when any visible environment object requests hiding the default studio floor/grid. */
  studioFloorHiddenByEnvironment: boolean;
}

export const EMPTY_SCENE_OBJECTS_STATE: SceneObjectsState = {
  objects: [],
  selectedObjectId: null,
  transformMode: 'translate',
  lastNotice: null,
  studioFloorHiddenByEnvironment: false,
};

export interface SceneProjectObjectEntry {
  id: string;
  name: string;
  sourceType: 'file' | 'media' | 'url';
  format: SceneObjectFormat;
  assetHash?: string;
  fileName?: string;
  sourceUrl?: string;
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
  parent: SceneObjectParentBinding;
  anchors: SceneObjectAnchor[];
  surfaces: SceneObjectContactSurface[];
  activeEmbeddedClip: string | null;
  embeddedClipSpeed: number;
  embeddedClipLoop: boolean;
  colorTint?: string;
  track: SceneObjectAnimationTrack;
}

export interface SceneProjectDocument {
  format: 'vrm-playground-scene';
  version: '1.0.0';
  savedAt: string;
  name: string;
  objects: SceneProjectObjectEntry[];
}
