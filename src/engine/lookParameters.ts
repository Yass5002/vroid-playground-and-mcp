import * as THREE from 'three';
import type { MToonMaterial, VRM, VRM0Meta, VRM1Meta, VRMSpringBoneJoint } from '@pixiv/three-vrm';
import type {
  LookParameterDescriptor,
  LookParameterSection,
  LookState,
  SpringBoneMotionSample,
  VrmFileMetadata,
} from '../core';

export interface LightingBaseline {
  exposure: number;
  keyIntensity: number;
  keyAzimuth: number;
  keyElevation: number;
  fillIntensity: number;
  envIntensity: number;
}

export interface LightingTargets {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  keyLight: THREE.DirectionalLight;
  hemiLight: THREE.HemisphereLight;
  keyRadius: number;
}

export interface ModelDebugMetrics {
  springBoneCount: number;
  materialCount: number;
  drawCalls: number;
  textureMemoryBytes: number;
}

export interface ParameterApplyError {
  code: 'UNKNOWN_PARAMETER' | 'OUT_OF_RANGE' | 'VALIDATION_ERROR';
  message: string;
  hint?: string;
}

interface InternalParam {
  descriptor: LookParameterDescriptor;
  apply: (value: number | boolean) => void;
  reset: () => void;
}

interface SpringJointOriginal {
  joint: VRMSpringBoneJoint;
  stiffness: number;
  gravityPower: number;
  dragForce: number;
}

interface SpringGroup {
  key: string;
  label: string;
  joints: SpringJointOriginal[];
}

interface MaterialGroup {
  key: string;
  label: string;
  materials: THREE.Material[];
}

const SECTION_ORDER: LookParameterSection[] = [
  'wardrobe',
  'expressions',
  'springBones',
  'lookAt',
  'materials',
  'lighting',
];

const _vecA = new THREE.Vector3();
const _vecB = new THREE.Vector3();
const _quatA = new THREE.Quaternion();

function roundNum(value: number, decimals = 4): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function numbersDiffer(a: number, b: number, step = 0.01): boolean {
  const eps = Math.max(step * 0.25, 1e-4);
  return Math.abs(a - b) > eps;
}

function slugifyKey(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase();
  return cleaned.length > 0 ? cleaned : fallback;
}

function humanizeIdentifier(raw: string): string {
  const spaced = raw
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
  if (!spaced) return raw;
  return spaced
    .split(' ')
    .map((part) => (part.length > 0 ? part[0].toUpperCase() + part.slice(1) : part))
    .join(' ');
}

function cleanSpringBoneGroupName(rawName: string): string {
  let s = rawName.trim();
  // Strip common VRoid / Unity / Blender spring bone prefixes
  s = s.replace(/^(?:J_)?(?:Sec|Spring|SB|Dyn|HairBone|Bone|Rig)_+/i, '');
  s = s.replace(/^J_+/i, '');
  // Strip leading L_/R_ side markers
  s = s.replace(/^(?:L|R|Left|Right)[_-]+/i, '');
  // Strip trailing chain indices, side suffixes, and digits (e.g. _01, 1_01, _L_02)
  s = s.replace(/(?:[_-]*(?:L|R|Left|Right))?(?:[_-]*\d+)+$/i, '');
  s = s.replace(/[_-]+(?:L|R|Left|Right)$/i, '');
  // Collapse numbered variants like Hair1 -> Hair, CoatSkirtSide2 -> CoatSkirtSide
  s = s.replace(/\d+$/, '');
  s = s.replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim();

  // Merge common VRoid sub-variants (e.g. "Coat Skirt Side", "Skirt Front", "Hair Back") cleanly
  const lower = s.toLowerCase();
  if (!lower) return '';
  if (lower.includes('hair') || lower.includes('bang') || lower.includes('ponytail') || lower.includes('twin') || lower.includes('ahoge')) {
    return 'Hair';
  }
  if (lower.includes('skirt')) {
    return lower.includes('coat') ? 'Coat skirt' : 'Skirt';
  }
  if (lower.includes('bust') || lower.includes('chest') || lower.includes('breast')) {
    return 'Bust';
  }
  if (lower.includes('tail')) return 'Tail';
  if (lower.includes('ear')) return 'Ears';
  if (lower.includes('ribbon') || lower.includes('bow') || lower.includes('tie')) return 'Ribbon';
  if (lower.includes('sleeve') || lower.includes('cuff')) return 'Sleeves';
  if (lower.includes('cape') || lower.includes('cloak') || lower.includes('coat') || lower.includes('jacket')) {
    return 'Coat';
  }
  if (lower.includes('cloth') || lower.includes('dress') || lower.includes('frill') || lower.includes('collar')) {
    return 'Cloth';
  }
  if (lower.includes('acc') || lower.includes('charm') || lower.includes('earring') || lower.includes('pendant')) {
    return 'Accessory';
  }

  return humanizeIdentifier(s);
}

function cleanMaterialLabel(rawName: string, index: number): string {
  const stripped = rawName
    .replace(/\s*\(Instance\)\s*/gi, '')
    .replace(/^F\d{2}_\d{3}_/i, '')
    .replace(/^N\d{2}_\d{3}_/i, '')
    .replace(/_00(?:_OUTLINE)?$/i, '')
    .replace(/_OUTLINE$/i, '')
    .trim();
  if (!stripped) return `Material ${index + 1}`;
  return humanizeIdentifier(stripped);
}

function isMToon(mat: THREE.Material): mat is MToonMaterial {
  return Boolean((mat as Partial<MToonMaterial>).isMToonMaterial);
}

function isStandardPbr(mat: THREE.Material): mat is THREE.MeshStandardMaterial {
  return Boolean((mat as THREE.MeshStandardMaterial).isMeshStandardMaterial);
}

function isOutlineMaterial(mat: THREE.Material): boolean {
  return isMToon(mat) && Boolean(mat.isOutline);
}

function hasVisibleEmission(mat: THREE.Material): boolean {
  if (isMToon(mat)) {
    if (mat.emissiveMap) return true;
    const c = mat.emissive;
    return Boolean(c && (c.r > 0.001 || c.g > 0.001 || c.b > 0.001));
  }
  if (isStandardPbr(mat)) {
    if (mat.emissiveMap) return true;
    const c = mat.emissive;
    return Boolean(c && (c.r > 0.001 || c.g > 0.001 || c.b > 0.001));
  }
  return false;
}

function nonEmpty(value: string | undefined | null): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function formatMetaEnum(value: string | boolean | undefined): string | undefined {
  if (typeof value === 'boolean') return value ? 'Allowed' : 'Disallowed';
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const map: Record<string, string> = {
    Everyone: 'Everyone',
    everyone: 'Everyone',
    OnlyAuthor: 'Author only',
    onlyAuthor: 'Author only',
    ExplicitlyLicensedPerson: 'Licensed persons only',
    onlySeparatelyLicensedPerson: 'Licensed persons only',
    Allow: 'Allowed',
    Disallow: 'Disallowed',
    personalNonProfit: 'Personal non-profit',
    personalProfit: 'Personal commercial',
    corporation: 'Commercial (all)',
    required: 'Required',
    unnecessary: 'Optional',
    prohibited: 'Prohibited',
    allowModification: 'Allowed (no redistribution)',
    allowModificationRedistribution: 'Allowed (with redistribution)',
    Redistribution_Prohibited: 'Redistribution prohibited',
    CC0: 'CC0',
    CC_BY: 'CC BY',
    CC_BY_NC: 'CC BY-NC',
    CC_BY_NC_ND: 'CC BY-NC-ND',
    CC_BY_NC_SA: 'CC BY-NC-SA',
    CC_BY_ND: 'CC BY-ND',
    CC_BY_SA: 'CC BY-SA',
    Other: 'Other',
  };
  return map[value] ?? humanizeIdentifier(value);
}

export function extractVrmMetadata(vrm: VRM): VrmFileMetadata {
  const meta = vrm.meta;
  if (!meta) {
    return { specVersion: '1.0' };
  }

  if (meta.metaVersion === '0') {
    const m = meta as VRM0Meta;
    const author = nonEmpty(m.author);
    const reference = nonEmpty(m.reference);
    return {
      specVersion: '0.x',
      ...(nonEmpty(m.title) ? { name: nonEmpty(m.title) } : {}),
      ...(nonEmpty(m.version) ? { version: nonEmpty(m.version) } : {}),
      ...(author ? { authors: [author] } : {}),
      ...(nonEmpty(m.contactInformation) ? { contact: nonEmpty(m.contactInformation) } : {}),
      ...(reference ? { references: [reference] } : {}),
      ...(formatMetaEnum(m.licenseName) ? { licenseName: formatMetaEnum(m.licenseName) } : {}),
      ...(nonEmpty(m.otherLicenseUrl) ? { otherLicenseUrl: nonEmpty(m.otherLicenseUrl) } : {}),
      ...(nonEmpty(m.otherPermissionUrl) ? { otherPermissionUrl: nonEmpty(m.otherPermissionUrl) } : {}),
      ...(formatMetaEnum(m.allowedUserName)
        ? { avatarPermission: formatMetaEnum(m.allowedUserName) }
        : {}),
      ...(formatMetaEnum(m.commercialUssageName)
        ? { commercialUsage: formatMetaEnum(m.commercialUssageName) }
        : {}),
      ...(formatMetaEnum(m.violentUssageName)
        ? { violentUsage: formatMetaEnum(m.violentUssageName) }
        : {}),
      ...(formatMetaEnum(m.sexualUssageName)
        ? { sexualUsage: formatMetaEnum(m.sexualUssageName) }
        : {}),
    };
  }

  const m = meta as VRM1Meta;
  const authors = (m.authors ?? []).map((a) => a.trim()).filter(Boolean);
  const references = (m.references ?? []).map((r) => r.trim()).filter(Boolean);
  return {
    specVersion: '1.0',
    ...(nonEmpty(m.name) ? { name: nonEmpty(m.name) } : {}),
    ...(nonEmpty(m.version) ? { version: nonEmpty(m.version) } : {}),
    ...(authors.length > 0 ? { authors } : {}),
    ...(nonEmpty(m.copyrightInformation) ? { copyright: nonEmpty(m.copyrightInformation) } : {}),
    ...(nonEmpty(m.contactInformation) ? { contact: nonEmpty(m.contactInformation) } : {}),
    ...(references.length > 0 ? { references } : {}),
    ...(nonEmpty(m.licenseUrl) ? { licenseUrl: nonEmpty(m.licenseUrl) } : {}),
    ...(nonEmpty(m.otherLicenseUrl) ? { otherLicenseUrl: nonEmpty(m.otherLicenseUrl) } : {}),
    ...(nonEmpty(m.thirdPartyLicenses) ? { thirdPartyLicenses: nonEmpty(m.thirdPartyLicenses) } : {}),
    ...(formatMetaEnum(m.avatarPermission)
      ? { avatarPermission: formatMetaEnum(m.avatarPermission) }
      : {}),
    ...(formatMetaEnum(m.commercialUsage)
      ? { commercialUsage: formatMetaEnum(m.commercialUsage) }
      : {}),
    ...(formatMetaEnum(m.allowExcessivelyViolentUsage)
      ? { violentUsage: formatMetaEnum(m.allowExcessivelyViolentUsage) }
      : {}),
    ...(formatMetaEnum(m.allowExcessivelySexualUsage)
      ? { sexualUsage: formatMetaEnum(m.allowExcessivelySexualUsage) }
      : {}),
    ...(formatMetaEnum(m.allowPoliticalOrReligiousUsage)
      ? { politicalOrReligiousUsage: formatMetaEnum(m.allowPoliticalOrReligiousUsage) }
      : {}),
    ...(formatMetaEnum(m.allowAntisocialOrHateUsage)
      ? { antisocialOrHateUsage: formatMetaEnum(m.allowAntisocialOrHateUsage) }
      : {}),
    ...(formatMetaEnum(m.creditNotation) ? { creditNotation: formatMetaEnum(m.creditNotation) } : {}),
    ...(formatMetaEnum(m.allowRedistribution)
      ? { redistribution: formatMetaEnum(m.allowRedistribution) }
      : {}),
    ...(formatMetaEnum(m.modification) ? { modification: formatMetaEnum(m.modification) } : {}),
  };
}

function collectMaterialTextures(mat: THREE.Material, out: Map<string, THREE.Texture>): void {
  const pushTex = (candidate: unknown) => {
    if (candidate && typeof candidate === 'object' && (candidate as THREE.Texture).isTexture) {
      const tex = candidate as THREE.Texture;
      out.set(tex.uuid, tex);
    }
  };

  const record = mat as unknown as Record<string, unknown>;
  const standardKeys = [
    'map',
    'normalMap',
    'emissiveMap',
    'roughnessMap',
    'metalnessMap',
    'aoMap',
    'alphaMap',
    'bumpMap',
    'lightMap',
    'shadeMultiplyTexture',
    'shadingShiftTexture',
    'matcapTexture',
    'rimMultiplyTexture',
    'outlineWidthMultiplyTexture',
    'uvAnimationMaskTexture',
  ];
  for (const key of standardKeys) {
    pushTex(record[key]);
  }

  if (isMToon(mat) && mat.uniforms) {
    for (const uniform of Object.values(mat.uniforms)) {
      pushTex(uniform?.value);
    }
  }
}

function estimateTextureBytes(tex: THREE.Texture): number {
  const img = tex.image as
    | { width?: number; height?: number; naturalWidth?: number; naturalHeight?: number; videoWidth?: number; videoHeight?: number }
    | undefined;
  if (!img) return 0;
  const w = img.width || img.naturalWidth || img.videoWidth || 0;
  const h = img.height || img.naturalHeight || img.videoHeight || 0;
  if (w <= 0 || h <= 0) return 0;
  const mipMultiplier = tex.generateMipmaps ? 1.3333 : 1;
  return Math.round(w * h * 4 * mipMultiplier);
}

export function measureModelDebugMetrics(vrm: VRM): ModelDebugMetrics {
  const uniqueBaseMaterials = new Set<string>();
  const uniqueAllMaterials = new Set<string>();
  const uniqueTextures = new Map<string, THREE.Texture>();
  let drawCalls = 0;

  vrm.scene.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const mesh = obj as THREE.Mesh;
    if (!mesh.visible) return;

    const geo = mesh.geometry;
    drawCalls += geo && geo.groups && geo.groups.length > 0 ? geo.groups.length : 1;

    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      if (!mat) continue;
      uniqueAllMaterials.add(mat.uuid);
      if (!isOutlineMaterial(mat)) {
        uniqueBaseMaterials.add(mat.uuid);
      }
      collectMaterialTextures(mat, uniqueTextures);
    }
  });

  let textureMemoryBytes = 0;
  for (const tex of uniqueTextures.values()) {
    textureMemoryBytes += estimateTextureBytes(tex);
  }

  return {
    springBoneCount: vrm.springBoneManager?.joints.size ?? 0,
    materialCount: uniqueBaseMaterials.size > 0 ? uniqueBaseMaterials.size : uniqueAllMaterials.size,
    drawCalls,
    textureMemoryBytes,
  };
}

export function computeKeyLightAngles(pos: THREE.Vector3): { azimuth: number; elevation: number; radius: number } {
  const radius = Math.max(pos.length(), 0.1);
  const horiz = Math.hypot(pos.x, pos.z);
  const azimuth = Math.round(THREE.MathUtils.radToDeg(Math.atan2(pos.x, pos.z)));
  const elevation = Math.round(THREE.MathUtils.radToDeg(Math.atan2(pos.y, horiz)));
  return { azimuth, elevation, radius };
}

export class LookParameterController {
  private readonly lightingTargets: LightingTargets;
  private readonly lookAtTargetObj: THREE.Object3D;
  private readonly params = new Map<string, InternalParam>();
  private readonly manualExpressions = new Map<string, number>();

  private vrm: VRM | null = null;
  private avatarRoot: THREE.Object3D | null = null;
  private lightingBaseline: LightingBaseline;
  private lightingValues: LightingBaseline;

  private lookAtEnabled = false;
  private lookAtOffset = { x: 0, y: 0, z: 2.0 };
  private springJointInitialLocalOffsets = new Map<THREE.Object3D, THREE.Vector3>();

  constructor(targets: LightingTargets, baseline: LightingBaseline, lookAtTargetObj: THREE.Object3D) {
    this.lightingTargets = targets;
    this.lookAtTargetObj = lookAtTargetObj;
    this.lightingBaseline = { ...baseline };
    this.lightingValues = { ...baseline };
    this.rebuildLightingParams();
  }

  public setThemeLightingBaseline(nextFill: number, nextEnv: number, nextKey?: number): void {
    const fillParam = this.params.get('lighting.fillIntensity');
    const envParam = this.params.get('lighting.envIntensity');
    const keyParam = this.params.get('lighting.keyIntensity');

    const fillWasChanged = fillParam?.descriptor.changed ?? false;
    const envWasChanged = envParam?.descriptor.changed ?? false;
    const keyWasChanged = keyParam?.descriptor.changed ?? false;

    this.lightingBaseline = {
      ...this.lightingBaseline,
      fillIntensity: roundNum(nextFill, 2),
      envIntensity: roundNum(nextEnv, 2),
      ...(nextKey !== undefined ? { keyIntensity: roundNum(nextKey, 2) } : {}),
    };

    if (!fillWasChanged) {
      this.lightingValues.fillIntensity = this.lightingBaseline.fillIntensity;
    }
    this.lightingTargets.hemiLight.intensity = this.lightingValues.fillIntensity;

    if (!envWasChanged) {
      this.lightingValues.envIntensity = this.lightingBaseline.envIntensity;
    }
    this.lightingTargets.scene.environmentIntensity = this.lightingValues.envIntensity;

    if (nextKey !== undefined && !keyWasChanged) {
      this.lightingValues.keyIntensity = this.lightingBaseline.keyIntensity;
    }
    this.lightingTargets.keyLight.intensity = this.lightingValues.keyIntensity;
    this.lightingTargets.renderer.toneMappingExposure = this.lightingValues.exposure;
    this.applyKeyLightDirection();

    if (fillParam) {
      fillParam.descriptor.defaultValue = this.lightingBaseline.fillIntensity;
      fillParam.descriptor.value = this.lightingValues.fillIntensity;
      fillParam.descriptor.changed = numbersDiffer(
        this.lightingValues.fillIntensity,
        this.lightingBaseline.fillIntensity,
        0.05,
      );
    }
    if (envParam) {
      envParam.descriptor.defaultValue = this.lightingBaseline.envIntensity;
      envParam.descriptor.value = this.lightingValues.envIntensity;
      envParam.descriptor.changed = numbersDiffer(
        this.lightingValues.envIntensity,
        this.lightingBaseline.envIntensity,
        0.05,
      );
    }
    if (keyParam && nextKey !== undefined) {
      keyParam.descriptor.defaultValue = this.lightingBaseline.keyIntensity;
      keyParam.descriptor.value = this.lightingValues.keyIntensity;
      keyParam.descriptor.changed = numbersDiffer(
        this.lightingValues.keyIntensity,
        this.lightingBaseline.keyIntensity,
        0.05,
      );
    }
  }

  public attachVrm(vrm: VRM | null, avatarRoot: THREE.Object3D | null): void {
    this.vrm = vrm;
    this.avatarRoot = avatarRoot;
    this.manualExpressions.clear();
    this.lookAtEnabled = false;
    this.lookAtOffset = { x: 0, y: 0, z: 2.0 };
    this.springJointInitialLocalOffsets.clear();

    // Remove all non-lighting parameters and re-discover from the newly opened VRM
    for (const [id, entry] of Array.from(this.params.entries())) {
      if (entry.descriptor.section !== 'lighting') {
        this.params.delete(id);
      }
    }

    if (vrm) {
      this.discoverExpressions(vrm);
      this.discoverSpringBones(vrm);
      this.discoverLookAt(vrm);
      this.discoverMaterials(vrm);
      this.syncLookAtTargetPosition();
    }
  }

  private registerParam(param: InternalParam): void {
    this.params.set(param.descriptor.id, param);
  }

  public setWardrobeParams(
    bindings: Array<{
      id: string;
      key: string;
      label: string;
      category: string;
      visible: boolean;
      apply: (visible: boolean) => void;
      reset: () => void;
    }>,
  ): void {
    for (const [id, entry] of Array.from(this.params.entries())) {
      if (entry.descriptor.section === 'wardrobe') {
        this.params.delete(id);
      }
    }

    for (const binding of bindings) {
      const desc: LookParameterDescriptor = {
        id: binding.id,
        section: 'wardrobe',
        group: binding.category,
        label: binding.label,
        type: 'boolean',
        value: binding.visible,
        defaultValue: true,
        changed: !binding.visible,
      };
      this.registerParam({
        descriptor: desc,
        apply: (val) => {
          const vis = Boolean(val);
          desc.value = vis;
          desc.changed = !vis;
          binding.apply(vis);
        },
        reset: () => {
          desc.value = true;
          desc.changed = false;
          binding.reset();
        },
      });
    }
  }

  private discoverExpressions(vrm: VRM): void {
    const exprMgr = vrm.expressionManager;
    if (!exprMgr || !exprMgr.expressions || exprMgr.expressions.length === 0) return;

    const seen = new Set<string>();
    for (const expr of exprMgr.expressions) {
      const name = expr.expressionName;
      if (!name || seen.has(name)) continue;
      seen.add(name);

      const id = `expression.${name}`;
      const defaultVal = roundNum(exprMgr.getValue(name) ?? 0, 2);
      const descriptor: LookParameterDescriptor = {
        id,
        section: 'expressions',
        label: humanizeIdentifier(name),
        type: 'number',
        value: defaultVal,
        defaultValue: defaultVal,
        min: 0,
        max: 1,
        step: 0.01,
        changed: false,
      };

      this.registerParam({
        descriptor,
        apply: (val) => {
          const num = roundNum(val as number, 2);
          descriptor.value = num;
          descriptor.changed = numbersDiffer(num, defaultVal, 0.01);
          if (descriptor.changed) {
            this.manualExpressions.set(name, num);
          } else {
            this.manualExpressions.delete(name);
          }
          this.vrm?.expressionManager?.setValue(name, num);
        },
        reset: () => {
          descriptor.value = defaultVal;
          descriptor.changed = false;
          this.manualExpressions.delete(name);
          this.vrm?.expressionManager?.setValue(name, defaultVal);
        },
      });
    }
  }

  private discoverSpringBones(vrm: VRM): void {
    const mgr = vrm.springBoneManager;
    if (!mgr || mgr.joints.size === 0) return;

    const allJoints = Array.from(mgr.joints);
    const boneToJoint = new Map<THREE.Object3D, VRMSpringBoneJoint>();
    for (const joint of allJoints) {
      boneToJoint.set(joint.bone, joint);
    }

    // Snapshot initial relative bone positions for motion sampling
    if (this.avatarRoot) {
      this.avatarRoot.updateMatrixWorld(true);
      for (const joint of allJoints) {
        joint.bone.getWorldPosition(_vecA);
        this.avatarRoot.worldToLocal(_vecA);
        this.springJointInitialLocalOffsets.set(joint.bone, _vecA.clone());
      }
    }

    // Group spring bone joints by their semantic chain root name
    const groupMap = new Map<string, SpringGroup>();
    for (const joint of allJoints) {
      let rootBone: THREE.Object3D = joint.bone;
      let cursor = joint.bone.parent;
      while (cursor && boneToJoint.has(cursor)) {
        rootBone = cursor;
        cursor = cursor.parent;
      }

      const rawLabel = cleanSpringBoneGroupName(rootBone.name || joint.bone.name || '');
      const label = rawLabel || 'Spring group';
      const key = slugifyKey(label, 'spring');

      let group = groupMap.get(key);
      if (!group) {
        group = { key, label, joints: [] };
        groupMap.set(key, group);
      }

      group.joints.push({
        joint,
        stiffness: Number.isFinite(joint.settings.stiffness) ? joint.settings.stiffness : 1,
        gravityPower: Number.isFinite(joint.settings.gravityPower) ? joint.settings.gravityPower : 0,
        dragForce: Number.isFinite(joint.settings.dragForce) ? joint.settings.dragForce : 0.4,
      });
    }

    const groups = Array.from(groupMap.values()).sort((a, b) => b.joints.length - a.joints.length);

    for (const group of groups) {
      const n = Math.max(group.joints.length, 1);
      const avgStiff = roundNum(
        group.joints.reduce((s, j) => s + j.stiffness, 0) / n,
        2,
      );
      const avgGrav = roundNum(
        group.joints.reduce((s, j) => s + j.gravityPower, 0) / n,
        2,
      );
      const avgDrag = roundNum(
        group.joints.reduce((s, j) => s + j.dragForce, 0) / n,
        2,
      );

      const groupLabel = `${group.label} (${group.joints.length})`;

      const maxStiff = Math.max(4, Math.ceil(avgStiff * 2));
      const maxGrav = Math.max(4, Math.ceil(avgGrav * 2));

      const stiffDesc: LookParameterDescriptor = {
        id: `spring.${group.key}.stiffness`,
        section: 'springBones',
        group: group.key,
        groupLabel,
        label: 'Stiffness',
        type: 'number',
        value: avgStiff,
        defaultValue: avgStiff,
        min: 0,
        max: maxStiff,
        step: 0.05,
        changed: false,
      };
      this.registerParam({
        descriptor: stiffDesc,
        apply: (val) => {
          const num = roundNum(val as number, 2);
          stiffDesc.value = num;
          stiffDesc.changed = numbersDiffer(num, avgStiff, 0.05);
          for (const item of group.joints) {
            item.joint.settings.stiffness = num;
          }
        },
        reset: () => {
          stiffDesc.value = avgStiff;
          stiffDesc.changed = false;
          for (const item of group.joints) {
            item.joint.settings.stiffness = item.stiffness;
          }
        },
      });

      const gravDesc: LookParameterDescriptor = {
        id: `spring.${group.key}.gravityPower`,
        section: 'springBones',
        group: group.key,
        groupLabel,
        label: 'Gravity',
        type: 'number',
        value: avgGrav,
        defaultValue: avgGrav,
        min: 0,
        max: maxGrav,
        step: 0.05,
        changed: false,
      };
      this.registerParam({
        descriptor: gravDesc,
        apply: (val) => {
          const num = roundNum(val as number, 2);
          gravDesc.value = num;
          gravDesc.changed = numbersDiffer(num, avgGrav, 0.05);
          for (const item of group.joints) {
            item.joint.settings.gravityPower = num;
          }
        },
        reset: () => {
          gravDesc.value = avgGrav;
          gravDesc.changed = false;
          for (const item of group.joints) {
            item.joint.settings.gravityPower = item.gravityPower;
          }
        },
      });

      const dragDesc: LookParameterDescriptor = {
        id: `spring.${group.key}.dragForce`,
        section: 'springBones',
        group: group.key,
        groupLabel,
        label: 'Drag',
        type: 'number',
        value: avgDrag,
        defaultValue: avgDrag,
        min: 0,
        max: 1,
        step: 0.02,
        changed: false,
      };
      this.registerParam({
        descriptor: dragDesc,
        apply: (val) => {
          const num = roundNum(val as number, 2);
          dragDesc.value = num;
          dragDesc.changed = numbersDiffer(num, avgDrag, 0.02);
          for (const item of group.joints) {
            item.joint.settings.dragForce = num;
          }
        },
        reset: () => {
          dragDesc.value = avgDrag;
          dragDesc.changed = false;
          for (const item of group.joints) {
            item.joint.settings.dragForce = item.dragForce;
          }
        },
      });
    }
  }

  private discoverLookAt(vrm: VRM): void {
    if (!vrm.lookAt) return;

    vrm.lookAt.target = null;
    vrm.lookAt.autoUpdate = true;
    vrm.lookAt.reset();

    const enabledDesc: LookParameterDescriptor = {
      id: 'lookAt.enabled',
      section: 'lookAt',
      label: 'Follow target',
      type: 'boolean',
      value: false,
      defaultValue: false,
      changed: false,
    };
    this.registerParam({
      descriptor: enabledDesc,
      apply: (val) => {
        const enabled = Boolean(val);
        this.lookAtEnabled = enabled;
        enabledDesc.value = enabled;
        enabledDesc.changed = enabled !== false;
        this.applyLookAtToVrm();
      },
      reset: () => {
        this.lookAtEnabled = false;
        enabledDesc.value = false;
        enabledDesc.changed = false;
        this.applyLookAtToVrm();
      },
    });

    const axes: Array<{ key: 'x' | 'y' | 'z'; id: string; label: string; min: number; max: number; def: number }> = [
      { key: 'x', id: 'lookAt.targetX', label: 'Target X', min: -2, max: 2, def: 0 },
      { key: 'y', id: 'lookAt.targetY', label: 'Target Y', min: -1.5, max: 1.5, def: 0 },
      { key: 'z', id: 'lookAt.targetZ', label: 'Target Z', min: 0.3, max: 4, def: 2 },
    ];

    for (const axis of axes) {
      const desc: LookParameterDescriptor = {
        id: axis.id,
        section: 'lookAt',
        label: axis.label,
        type: 'number',
        value: axis.def,
        defaultValue: axis.def,
        min: axis.min,
        max: axis.max,
        step: 0.05,
        unit: 'm',
        changed: false,
      };
      this.registerParam({
        descriptor: desc,
        apply: (val) => {
          const num = roundNum(val as number, 2);
          this.lookAtOffset[axis.key] = num;
          desc.value = num;
          desc.changed = numbersDiffer(num, axis.def, 0.05);
          this.applyLookAtToVrm();
        },
        reset: () => {
          this.lookAtOffset[axis.key] = axis.def;
          desc.value = axis.def;
          desc.changed = false;
          this.applyLookAtToVrm();
        },
      });
    }
  }

  public syncLookAtTargetPosition(): void {
    if (!this.vrm || !this.vrm.lookAt) return;
    const headNode = this.vrm.humanoid?.getNormalizedBoneNode('head');
    if (headNode) {
      headNode.getWorldPosition(_vecA);
      headNode.getWorldQuaternion(_quatA);
    } else if (this.avatarRoot) {
      this.avatarRoot.getWorldPosition(_vecA);
      _vecA.y += 1.4;
      this.avatarRoot.getWorldQuaternion(_quatA);
    } else {
      _vecA.set(0, 1.4, 0);
      _quatA.identity();
    }

    // Offset in avatar facing space (+Z forward, +Y up, +X viewer-right)
    if (this.avatarRoot) {
      this.avatarRoot.getWorldQuaternion(_quatA);
    }
    _vecB.set(this.lookAtOffset.x, this.lookAtOffset.y, this.lookAtOffset.z).applyQuaternion(_quatA);
    this.lookAtTargetObj.position.copy(_vecA).add(_vecB);
    this.lookAtTargetObj.updateMatrixWorld(true);
  }

  private applyLookAtToVrm(): void {
    if (!this.vrm?.lookAt) return;
    this.syncLookAtTargetPosition();
    if (this.lookAtEnabled) {
      this.vrm.lookAt.autoUpdate = true;
      this.vrm.lookAt.target = this.lookAtTargetObj;
      this.vrm.lookAt.update(0);
    } else {
      this.vrm.lookAt.target = null;
      this.vrm.lookAt.reset();
      this.vrm.lookAt.update(0);
    }
  }

  private discoverMaterials(vrm: VRM): void {
    // Collect unique material instances and pair MToon outline passes with their base material
    const seenUuids = new Set<string>();
    const rawMaterials: THREE.Material[] = [];

    vrm.scene.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const mesh = obj as THREE.Mesh;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of mats) {
        if (!mat || seenUuids.has(mat.uuid)) continue;
        seenUuids.add(mat.uuid);
        if (isMToon(mat) || isStandardPbr(mat)) {
          rawMaterials.push(mat);
        }
      }
    });

    const groupsByBaseName = new Map<string, MaterialGroup>();
    const usedKeys = new Set<string>();

    // First register non-outline materials
    let matIdx = 0;
    for (const mat of rawMaterials) {
      if (isOutlineMaterial(mat)) continue;
      const baseRawName = (mat.name || `material_${matIdx + 1}`).replace(/\s*\(Instance\)\s*/gi, '').trim();
      const baseLookup = baseRawName.toLowerCase();

      const existing = groupsByBaseName.get(baseLookup);
      if (existing) {
        existing.materials.push(mat);
        continue;
      }

      const label = cleanMaterialLabel(baseRawName, matIdx);
      let key = slugifyKey(label, `mat_${matIdx + 1}`);
      if (usedKeys.has(key)) {
        let suffix = 2;
        while (usedKeys.has(`${key}_${suffix}`)) suffix += 1;
        key = `${key}_${suffix}`;
      }
      usedKeys.add(key);

      groupsByBaseName.set(baseLookup, {
        key,
        label,
        materials: [mat],
      });
      matIdx += 1;
    }

    // Attach outline pass materials to their matching base material group
    for (const mat of rawMaterials) {
      if (!isOutlineMaterial(mat)) continue;
      const baseRawName = (mat.name || '')
        .replace(/\s*\(Instance\)\s*/gi, '')
        .replace(/\s*\(Outline\)\s*/gi, '')
        .replace(/_OUTLINE$/i, '')
        .trim();
      const lookup = baseRawName.toLowerCase();
      const match = groupsByBaseName.get(lookup);
      if (match) {
        match.materials.push(mat);
      } else {
        // Standalone outline material without matching base name
        const label = cleanMaterialLabel(baseRawName || mat.name || '', matIdx);
        let key = slugifyKey(label, `mat_${matIdx + 1}`);
        if (usedKeys.has(key)) {
          let suffix = 2;
          while (usedKeys.has(`${key}_${suffix}`)) suffix += 1;
          key = `${key}_${suffix}`;
        }
        usedKeys.add(key);
        groupsByBaseName.set(lookup || key, {
          key,
          label,
          materials: [mat],
        });
        matIdx += 1;
      }
    }

    for (const group of groupsByBaseName.values()) {
      const mtoonMats = group.materials.filter(isMToon);
      const pbrMats = group.materials.filter((m) => !isMToon(m) && isStandardPbr(m)) as THREE.MeshStandardMaterial[];

      if (mtoonMats.length > 0) {
        const primary = mtoonMats.find((m) => !m.isOutline) ?? mtoonMats[0];

        // Shading shift (-1..1)
        const defShift = roundNum(primary.shadingShiftFactor ?? 0, 2);
        const origShifts = mtoonMats.map((m) => ({ mat: m, val: m.shadingShiftFactor }));
        const shiftDesc: LookParameterDescriptor = {
          id: `material.${group.key}.shadingShift`,
          section: 'materials',
          group: group.key,
          groupLabel: group.label,
          label: 'Shading shift',
          type: 'number',
          value: defShift,
          defaultValue: defShift,
          min: -1,
          max: 1,
          step: 0.02,
          changed: false,
        };
        this.registerParam({
          descriptor: shiftDesc,
          apply: (val) => {
            const num = roundNum(val as number, 2);
            shiftDesc.value = num;
            shiftDesc.changed = numbersDiffer(num, defShift, 0.02);
            for (const m of mtoonMats) m.shadingShiftFactor = num;
          },
          reset: () => {
            shiftDesc.value = defShift;
            shiftDesc.changed = false;
            for (const item of origShifts) item.mat.shadingShiftFactor = item.val;
          },
        });

        // Shading toony (0..1)
        const defToony = roundNum(primary.shadingToonyFactor ?? 0.9, 2);
        const origToony = mtoonMats.map((m) => ({ mat: m, val: m.shadingToonyFactor }));
        const toonyDesc: LookParameterDescriptor = {
          id: `material.${group.key}.shadingToony`,
          section: 'materials',
          group: group.key,
          groupLabel: group.label,
          label: 'Toon hardness',
          type: 'number',
          value: defToony,
          defaultValue: defToony,
          min: 0,
          max: 1,
          step: 0.02,
          changed: false,
        };
        this.registerParam({
          descriptor: toonyDesc,
          apply: (val) => {
            const num = roundNum(val as number, 2);
            toonyDesc.value = num;
            toonyDesc.changed = numbersDiffer(num, defToony, 0.02);
            for (const m of mtoonMats) m.shadingToonyFactor = num;
          },
          reset: () => {
            toonyDesc.value = defToony;
            toonyDesc.changed = false;
            for (const item of origToony) item.mat.shadingToonyFactor = item.val;
          },
        });

        // Outline width (only if outline mode is enabled on at least one material in the group)
        const outlineMats = mtoonMats.filter((m) => m.outlineWidthMode !== 'none');
        if (outlineMats.length > 0) {
          const outlineSample = outlineMats.find((m) => m.isOutline) ?? outlineMats[0];
          const defOutline = roundNum(outlineSample.outlineWidthFactor ?? 0, 4);
          const origOutlines = outlineMats.map((m) => ({ mat: m, val: m.outlineWidthFactor }));
          const maxOutline = roundNum(Math.max(0.05, defOutline * 4), 4);
          const outlineDesc: LookParameterDescriptor = {
            id: `material.${group.key}.outlineWidth`,
            section: 'materials',
            group: group.key,
            groupLabel: group.label,
            label: 'Outline width',
            type: 'number',
            value: defOutline,
            defaultValue: defOutline,
            min: 0,
            max: maxOutline,
            step: 0.001,
            changed: false,
          };
          this.registerParam({
            descriptor: outlineDesc,
            apply: (val) => {
              const num = roundNum(val as number, 4);
              outlineDesc.value = num;
              outlineDesc.changed = numbersDiffer(num, defOutline, 0.001);
              for (const m of outlineMats) m.outlineWidthFactor = num;
            },
            reset: () => {
              outlineDesc.value = defOutline;
              outlineDesc.changed = false;
              for (const item of origOutlines) item.mat.outlineWidthFactor = item.val;
            },
          });
        }

        // Emission intensity (only if material actually has emissive color or map)
        const emissiveMats = mtoonMats.filter((m) => !m.isOutline && hasVisibleEmission(m));
        if (emissiveMats.length > 0) {
          const defEmission = roundNum(emissiveMats[0].emissiveIntensity ?? 1, 2);
          const origEmissions = emissiveMats.map((m) => ({ mat: m, val: m.emissiveIntensity }));
          const maxEmission = Math.max(3, Math.ceil(defEmission * 2));
          const emissiveDesc: LookParameterDescriptor = {
            id: `material.${group.key}.emission`,
            section: 'materials',
            group: group.key,
            groupLabel: group.label,
            label: 'Emission',
            type: 'number',
            value: defEmission,
            defaultValue: defEmission,
            min: 0,
            max: maxEmission,
            step: 0.05,
            changed: false,
          };
          this.registerParam({
            descriptor: emissiveDesc,
            apply: (val) => {
              const num = roundNum(val as number, 2);
              emissiveDesc.value = num;
              emissiveDesc.changed = numbersDiffer(num, defEmission, 0.05);
              for (const m of emissiveMats) m.emissiveIntensity = num;
            },
            reset: () => {
              emissiveDesc.value = defEmission;
              emissiveDesc.changed = false;
              for (const item of origEmissions) item.mat.emissiveIntensity = item.val;
            },
          });
        }
      } else if (pbrMats.length > 0) {
        const primary = pbrMats[0];

        const defRough = roundNum(primary.roughness ?? 1, 2);
        const origRough = pbrMats.map((m) => ({ mat: m, val: m.roughness }));
        const roughDesc: LookParameterDescriptor = {
          id: `material.${group.key}.roughness`,
          section: 'materials',
          group: group.key,
          groupLabel: group.label,
          label: 'Roughness',
          type: 'number',
          value: defRough,
          defaultValue: defRough,
          min: 0,
          max: 1,
          step: 0.02,
          changed: false,
        };
        this.registerParam({
          descriptor: roughDesc,
          apply: (val) => {
            const num = roundNum(val as number, 2);
            roughDesc.value = num;
            roughDesc.changed = numbersDiffer(num, defRough, 0.02);
            for (const m of pbrMats) m.roughness = num;
          },
          reset: () => {
            roughDesc.value = defRough;
            roughDesc.changed = false;
            for (const item of origRough) item.mat.roughness = item.val;
          },
        });

        const defMetal = roundNum(primary.metalness ?? 0, 2);
        const origMetal = pbrMats.map((m) => ({ mat: m, val: m.metalness }));
        const metalDesc: LookParameterDescriptor = {
          id: `material.${group.key}.metalness`,
          section: 'materials',
          group: group.key,
          groupLabel: group.label,
          label: 'Metalness',
          type: 'number',
          value: defMetal,
          defaultValue: defMetal,
          min: 0,
          max: 1,
          step: 0.02,
          changed: false,
        };
        this.registerParam({
          descriptor: metalDesc,
          apply: (val) => {
            const num = roundNum(val as number, 2);
            metalDesc.value = num;
            metalDesc.changed = numbersDiffer(num, defMetal, 0.02);
            for (const m of pbrMats) m.metalness = num;
          },
          reset: () => {
            metalDesc.value = defMetal;
            metalDesc.changed = false;
            for (const item of origMetal) item.mat.metalness = item.val;
          },
        });

        const emissiveMats = pbrMats.filter(hasVisibleEmission);
        if (emissiveMats.length > 0) {
          const defEmission = roundNum(emissiveMats[0].emissiveIntensity ?? 1, 2);
          const origEmissions = emissiveMats.map((m) => ({ mat: m, val: m.emissiveIntensity }));
          const maxEmission = Math.max(3, Math.ceil(defEmission * 2));
          const emissiveDesc: LookParameterDescriptor = {
            id: `material.${group.key}.emission`,
            section: 'materials',
            group: group.key,
            groupLabel: group.label,
            label: 'Emission',
            type: 'number',
            value: defEmission,
            defaultValue: defEmission,
            min: 0,
            max: maxEmission,
            step: 0.05,
            changed: false,
          };
          this.registerParam({
            descriptor: emissiveDesc,
            apply: (val) => {
              const num = roundNum(val as number, 2);
              emissiveDesc.value = num;
              emissiveDesc.changed = numbersDiffer(num, defEmission, 0.05);
              for (const m of emissiveMats) m.emissiveIntensity = num;
            },
            reset: () => {
              emissiveDesc.value = defEmission;
              emissiveDesc.changed = false;
              for (const item of origEmissions) item.mat.emissiveIntensity = item.val;
            },
          });
        }
      }
    }
  }

  private applyKeyLightDirection(): void {
    const azRad = THREE.MathUtils.degToRad(this.lightingValues.keyAzimuth);
    const elRad = THREE.MathUtils.degToRad(this.lightingValues.keyElevation);
    const r = this.lightingTargets.keyRadius;
    const horiz = Math.cos(elRad) * r;
    this.lightingTargets.keyLight.position.set(
      Math.sin(azRad) * horiz,
      Math.sin(elRad) * r,
      Math.cos(azRad) * horiz,
    );
  }

  private rebuildLightingParams(): void {
    const expDesc: LookParameterDescriptor = {
      id: 'lighting.exposure',
      section: 'lighting',
      label: 'Exposure',
      type: 'number',
      value: this.lightingValues.exposure,
      defaultValue: this.lightingBaseline.exposure,
      min: 0.2,
      max: 2.5,
      step: 0.05,
      changed: false,
    };
    this.registerParam({
      descriptor: expDesc,
      apply: (val) => {
        const num = roundNum(val as number, 2);
        this.lightingValues.exposure = num;
        this.lightingTargets.renderer.toneMappingExposure = num;
        expDesc.value = num;
        expDesc.changed = numbersDiffer(num, this.lightingBaseline.exposure, 0.05);
      },
      reset: () => {
        this.lightingValues.exposure = this.lightingBaseline.exposure;
        this.lightingTargets.renderer.toneMappingExposure = this.lightingBaseline.exposure;
        expDesc.value = this.lightingBaseline.exposure;
        expDesc.changed = false;
      },
    });

    const keyDesc: LookParameterDescriptor = {
      id: 'lighting.keyIntensity',
      section: 'lighting',
      label: 'Key light',
      type: 'number',
      value: this.lightingValues.keyIntensity,
      defaultValue: this.lightingBaseline.keyIntensity,
      min: 0,
      max: 6,
      step: 0.05,
      changed: false,
    };
    this.registerParam({
      descriptor: keyDesc,
      apply: (val) => {
        const num = roundNum(val as number, 2);
        this.lightingValues.keyIntensity = num;
        this.lightingTargets.keyLight.intensity = num;
        keyDesc.value = num;
        keyDesc.changed = numbersDiffer(num, this.lightingBaseline.keyIntensity, 0.05);
      },
      reset: () => {
        this.lightingValues.keyIntensity = this.lightingBaseline.keyIntensity;
        this.lightingTargets.keyLight.intensity = this.lightingBaseline.keyIntensity;
        keyDesc.value = this.lightingBaseline.keyIntensity;
        keyDesc.changed = false;
      },
    });

    const azDesc: LookParameterDescriptor = {
      id: 'lighting.keyAzimuth',
      section: 'lighting',
      label: 'Light angle',
      type: 'number',
      value: this.lightingValues.keyAzimuth,
      defaultValue: this.lightingBaseline.keyAzimuth,
      min: -180,
      max: 180,
      step: 5,
      unit: '°',
      changed: false,
    };
    this.registerParam({
      descriptor: azDesc,
      apply: (val) => {
        const num = Math.round(val as number);
        this.lightingValues.keyAzimuth = num;
        this.applyKeyLightDirection();
        azDesc.value = num;
        azDesc.changed = numbersDiffer(num, this.lightingBaseline.keyAzimuth, 1);
      },
      reset: () => {
        this.lightingValues.keyAzimuth = this.lightingBaseline.keyAzimuth;
        this.applyKeyLightDirection();
        azDesc.value = this.lightingBaseline.keyAzimuth;
        azDesc.changed = false;
      },
    });

    const elDesc: LookParameterDescriptor = {
      id: 'lighting.keyElevation',
      section: 'lighting',
      label: 'Light height',
      type: 'number',
      value: this.lightingValues.keyElevation,
      defaultValue: this.lightingBaseline.keyElevation,
      min: -20,
      max: 85,
      step: 5,
      unit: '°',
      changed: false,
    };
    this.registerParam({
      descriptor: elDesc,
      apply: (val) => {
        const num = Math.round(val as number);
        this.lightingValues.keyElevation = num;
        this.applyKeyLightDirection();
        elDesc.value = num;
        elDesc.changed = numbersDiffer(num, this.lightingBaseline.keyElevation, 1);
      },
      reset: () => {
        this.lightingValues.keyElevation = this.lightingBaseline.keyElevation;
        this.applyKeyLightDirection();
        elDesc.value = this.lightingBaseline.keyElevation;
        elDesc.changed = false;
      },
    });

    const fillDesc: LookParameterDescriptor = {
      id: 'lighting.fillIntensity',
      section: 'lighting',
      label: 'Fill light',
      type: 'number',
      value: this.lightingValues.fillIntensity,
      defaultValue: this.lightingBaseline.fillIntensity,
      min: 0,
      max: 3,
      step: 0.05,
      changed: false,
    };
    this.registerParam({
      descriptor: fillDesc,
      apply: (val) => {
        const num = roundNum(val as number, 2);
        this.lightingValues.fillIntensity = num;
        this.lightingTargets.hemiLight.intensity = num;
        fillDesc.value = num;
        fillDesc.changed = numbersDiffer(num, this.lightingBaseline.fillIntensity, 0.05);
      },
      reset: () => {
        this.lightingValues.fillIntensity = this.lightingBaseline.fillIntensity;
        this.lightingTargets.hemiLight.intensity = this.lightingBaseline.fillIntensity;
        fillDesc.value = this.lightingBaseline.fillIntensity;
        fillDesc.changed = false;
      },
    });

    const envDesc: LookParameterDescriptor = {
      id: 'lighting.envIntensity',
      section: 'lighting',
      label: 'Environment',
      type: 'number',
      value: this.lightingValues.envIntensity,
      defaultValue: this.lightingBaseline.envIntensity,
      min: 0,
      max: 2,
      step: 0.05,
      changed: false,
    };
    this.registerParam({
      descriptor: envDesc,
      apply: (val) => {
        const num = roundNum(val as number, 2);
        this.lightingValues.envIntensity = num;
        this.lightingTargets.scene.environmentIntensity = num;
        envDesc.value = num;
        envDesc.changed = numbersDiffer(num, this.lightingBaseline.envIntensity, 0.05);
      },
      reset: () => {
        this.lightingValues.envIntensity = this.lightingBaseline.envIntensity;
        this.lightingTargets.scene.environmentIntensity = this.lightingBaseline.envIntensity;
        envDesc.value = this.lightingBaseline.envIntensity;
        envDesc.changed = false;
      },
    });
  }

  /**
   * Re-apply manual expression overrides after pose resets or when animations do not override them.
   */
  public applyManualExpressionsToVrm(): void {
    const exprMgr = this.vrm?.expressionManager;
    if (!exprMgr || this.manualExpressions.size === 0) return;
    for (const [name, value] of this.manualExpressions.entries()) {
      exprMgr.setValue(name, value);
    }
  }

  public setParameters(
    values: Record<string, number | boolean>,
  ): { ok: true; updated: string[] } | { ok: false; error: ParameterApplyError } {
    const entries = Object.entries(values);
    if (entries.length === 0) {
      return {
        ok: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Provide at least one parameter key and value to set.',
        },
      };
    }

    // Validate all parameters before mutating any so partial invalid batches never leave half-applied state
    for (const [id, rawVal] of entries) {
      const param = this.params.get(id);
      if (!param) {
        return {
          ok: false,
          error: {
            code: 'UNKNOWN_PARAMETER',
            message: `Parameter "${id}" does not exist on the currently open model.`,
            hint: 'Call look_parameters with action="list" to see available parameter IDs.',
          },
        };
      }

      const d = param.descriptor;
      if (d.type === 'boolean') {
        if (typeof rawVal !== 'boolean') {
          return {
            ok: false,
            error: {
              code: 'VALIDATION_ERROR',
              message: `Parameter "${id}" expects a boolean (true or false).`,
            },
          };
        }
      } else {
        if (typeof rawVal !== 'number' || !Number.isFinite(rawVal)) {
          return {
            ok: false,
            error: {
              code: 'VALIDATION_ERROR',
              message: `Parameter "${id}" expects a finite number.`,
            },
          };
        }
        const min = d.min ?? -Infinity;
        const max = d.max ?? Infinity;
        if (rawVal < min - 1e-6 || rawVal > max + 1e-6) {
          return {
            ok: false,
            error: {
              code: 'OUT_OF_RANGE',
              message: `Value ${rawVal} for "${id}" is out of range (${min} to ${max}).`,
              hint: `Pass a number between ${min} and ${max} for "${id}".`,
            },
          };
        }
      }
    }

    const updated: string[] = [];
    for (const [id, rawVal] of entries) {
      const param = this.params.get(id)!;
      const d = param.descriptor;
      if (d.type === 'number') {
        const clamped = THREE.MathUtils.clamp(rawVal as number, d.min ?? -Infinity, d.max ?? Infinity);
        param.apply(clamped);
      } else {
        param.apply(Boolean(rawVal));
      }
      updated.push(id);
    }

    return { ok: true, updated };
  }

  /**
   * Apply a model-independent preset map: applies every matching parameter (clamping to safe range)
   * and returns exact lists of applied and skipped parameter IDs.
   */
  public applyPresetValues(
    values: Record<string, number | boolean>,
  ): { applied: string[]; skipped: string[] } {
    const applied: string[] = [];
    const skipped: string[] = [];

    for (const [id, rawVal] of Object.entries(values)) {
      const param = this.params.get(id);
      if (!param) {
        skipped.push(id);
        continue;
      }

      const d = param.descriptor;
      if (d.type === 'boolean') {
        if (typeof rawVal !== 'boolean') {
          skipped.push(id);
          continue;
        }
        param.apply(rawVal);
        applied.push(id);
      } else {
        if (typeof rawVal !== 'number' || !Number.isFinite(rawVal)) {
          skipped.push(id);
          continue;
        }
        const clamped = THREE.MathUtils.clamp(rawVal, d.min ?? -Infinity, d.max ?? Infinity);
        param.apply(clamped);
        applied.push(id);
      }
    }

    return { applied, skipped };
  }

  public resetParameters(options?: {
    section?: LookParameterSection;
    ids?: string[];
  }): { ok: true; resetIds: string[] } | { ok: false; error: ParameterApplyError } {
    if (options?.ids && options.ids.length > 0) {
      for (const id of options.ids) {
        if (!this.params.has(id)) {
          return {
            ok: false,
            error: {
              code: 'UNKNOWN_PARAMETER',
              message: `Parameter "${id}" does not exist on the currently open model.`,
            },
          };
        }
      }
      for (const id of options.ids) {
        this.params.get(id)!.reset();
      }
      return { ok: true, resetIds: [...options.ids] };
    }

    const resetIds: string[] = [];
    for (const [id, entry] of this.params.entries()) {
      if (options?.section && entry.descriptor.section !== options.section) continue;
      entry.reset();
      resetIds.push(id);
    }
    return { ok: true, resetIds };
  }

  public captureValues(onlyChanged = false): Record<string, number | boolean> {
    const out: Record<string, number | boolean> = {};
    for (const [id, entry] of this.params.entries()) {
      if (onlyChanged && !entry.descriptor.changed) continue;
      out[id] = entry.descriptor.value;
    }
    return out;
  }

  public sampleSpringBoneMotion(): SpringBoneMotionSample | undefined {
    const mgr = this.vrm?.springBoneManager;
    if (!mgr || mgr.joints.size === 0 || !this.avatarRoot) return undefined;

    this.avatarRoot.updateMatrixWorld(true);
    let checksum = 0;
    let totalDisp = 0;
    let count = 0;

    for (const joint of mgr.joints) {
      joint.bone.getWorldPosition(_vecA);
      this.avatarRoot.worldToLocal(_vecA);
      checksum += _vecA.x * 13.7 + _vecA.y * 29.3 + _vecA.z * 47.1;

      const init = this.springJointInitialLocalOffsets.get(joint.bone);
      if (init) {
        totalDisp += _vecA.distanceTo(init);
      }
      count += 1;
    }

    return {
      jointCount: count,
      tipChecksum: roundNum(checksum, 5),
      avgDisplacement: count > 0 ? roundNum(totalDisp / count, 5) : 0,
    };
  }

  public getState(sectionFilter?: LookParameterSection): LookState {
    const parameters: LookParameterDescriptor[] = [];
    const presentSections = new Set<LookParameterSection>();
    const changedIds: string[] = [];

    for (const section of SECTION_ORDER) {
      if (sectionFilter && section !== sectionFilter) continue;
      for (const entry of this.params.values()) {
        if (entry.descriptor.section !== section) continue;
        presentSections.add(section);
        const copy = { ...entry.descriptor };
        parameters.push(copy);
        if (copy.changed) {
          changedIds.push(copy.id);
        }
      }
    }

    const sections = SECTION_ORDER.filter((s) => presentSections.has(s));
    const springBoneMotion = this.sampleSpringBoneMotion();

    return {
      sections,
      parameters,
      changedCount: changedIds.length,
      changedIds,
      ...(springBoneMotion ? { springBoneMotion } : {}),
    };
  }
}
