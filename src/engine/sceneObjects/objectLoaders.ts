import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { PLYLoader } from 'three/addons/loaders/PLYLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import type {
  SceneObjectFormat,
  SceneObjectMaterialMode,
  Vec3Tuple,
} from '../../core/sceneObjects/types';

export interface LoadedObjectPayload {
  group: THREE.Group;
  format: SceneObjectFormat;
  animations: THREE.AnimationClip[];
  triangleCount: number;
  meshCount: number;
  baseSizeM: Vec3Tuple;
  localMin: Vec3Tuple;
  localMax: Vec3Tuple;
  mediaAspect?: number;
  mediaDurationSec?: number | null;
  videoElement?: HTMLVideoElement | null;
  objectUrl?: string | null;
}

const SUPPORTED_3D_EXTS = new Set(['glb', 'gltf', 'obj', 'fbx', 'stl', 'ply']);
const SUPPORTED_IMAGE_EXTS = new Set(['png', 'webp', 'jpg', 'jpeg', 'gif', 'bmp']);
const SUPPORTED_VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'm4v']);

export function detectSceneObjectFormat(fileName: string, mimeType?: string): SceneObjectFormat | null {
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  if (SUPPORTED_3D_EXTS.has(ext)) return ext as SceneObjectFormat;
  if (SUPPORTED_IMAGE_EXTS.has(ext) || mimeType?.startsWith('image/')) return 'image';
  if (SUPPORTED_VIDEO_EXTS.has(ext) || mimeType?.startsWith('video/')) return 'video';
  return null;
}

export function isSupportedSceneObjectFile(fileName: string, mimeType?: string): boolean {
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'mtl') return true;
  return detectSceneObjectFormat(fileName, mimeType) !== null;
}

let sharedToonGradientMap: THREE.DataTexture | null = null;

function getToonGradientMap(): THREE.DataTexture {
  if (sharedToonGradientMap) return sharedToonGradientMap;
  const data = new Uint8Array([82, 82, 82, 255, 174, 174, 174, 255, 255, 255, 255, 255]);
  const tex = new THREE.DataTexture(data, 3, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  sharedToonGradientMap = tex;
  return tex;
}

const ORIGINAL_MATERIAL_KEY = '__vrmBenchOriginalMaterial';
const TOON_MATERIAL_KEY = '__vrmBenchToonMaterial';

/**
 * Non-destructively switch an object's meshes between Original PBR and Match Studio Toon.
 */
export function applyObjectMaterialMode(root: THREE.Object3D, mode: SceneObjectMaterialMode): void {
  const gradMap = mode === 'toon' ? getToonGradientMap() : null;
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.material) return;
    if (!mesh.userData[ORIGINAL_MATERIAL_KEY]) {
      mesh.userData[ORIGINAL_MATERIAL_KEY] = mesh.material;
    }
    const orig = mesh.userData[ORIGINAL_MATERIAL_KEY] as THREE.Material | THREE.Material[];
    if (mode === 'original') {
      mesh.material = orig;
      return;
    }
    if (!mesh.userData[TOON_MATERIAL_KEY]) {
      const convertOne = (mat: THREE.Material): THREE.Material => {
        const std = mat as THREE.MeshStandardMaterial;
        const toon = new THREE.MeshToonMaterial({
          color: std.color ? std.color.clone() : new THREE.Color('#d8dce2'),
          map: std.map ?? null,
          alphaMap: std.alphaMap ?? null,
          transparent: mat.transparent,
          opacity: mat.opacity,
          alphaTest: mat.alphaTest,
          side: mat.side,
          gradientMap: gradMap,
        });
        return toon;
      };
      mesh.userData[TOON_MATERIAL_KEY] = Array.isArray(orig)
        ? orig.map(convertOne)
        : convertOne(orig);
    }
    mesh.material = mesh.userData[TOON_MATERIAL_KEY] as THREE.Material | THREE.Material[];
  });
}

export function measureAndNormalizeObjectGroup(rawObject: THREE.Object3D): {
  group: THREE.Group;
  triangleCount: number;
  meshCount: number;
  baseSizeM: Vec3Tuple;
  localMin: Vec3Tuple;
  localMax: Vec3Tuple;
} {
  rawObject.updateMatrixWorld(true);
  const rawBox = new THREE.Box3().setFromObject(rawObject);
  const group = new THREE.Group();
  group.name = rawObject.name || 'scene_object_mesh';

  if (!rawBox.isEmpty()) {
    const center = new THREE.Vector3();
    rawBox.getCenter(center);
    // Center in XZ and ground bottom to local Y = 0
    rawObject.position.set(
      rawObject.position.x - center.x,
      rawObject.position.y - rawBox.min.y,
      rawObject.position.z - center.z,
    );
  }
  group.add(rawObject);
  group.updateMatrixWorld(true);

  let triangleCount = 0;
  let meshCount = 0;
  group.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh) return;
    meshCount++;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const geom = mesh.geometry;
    if (geom) {
      if (geom.index) {
        triangleCount += Math.floor(geom.index.count / 3);
      } else {
        const pos = geom.getAttribute('position');
        if (pos) triangleCount += Math.floor(pos.count / 3);
      }
    }
  });

  const normBox = new THREE.Box3().setFromObject(group);
  const size = new THREE.Vector3();
  if (!normBox.isEmpty()) {
    normBox.getSize(size);
  } else {
    size.set(0.2, 0.2, 0.2);
    normBox.min.set(-0.1, 0, -0.1);
    normBox.max.set(0.1, 0.2, 0.1);
  }

  return {
    group,
    triangleCount,
    meshCount,
    baseSizeM: [
      Math.round(size.x * 10000) / 10000,
      Math.round(size.y * 10000) / 10000,
      Math.round(size.z * 10000) / 10000,
    ],
    localMin: [
      Math.round(normBox.min.x * 10000) / 10000,
      Math.round(normBox.min.y * 10000) / 10000,
      Math.round(normBox.min.z * 10000) / 10000,
    ],
    localMax: [
      Math.round(normBox.max.x * 10000) / 10000,
      Math.round(normBox.max.y * 10000) / 10000,
      Math.round(normBox.max.z * 10000) / 10000,
    ],
  };
}

function makeStudioClayMaterial(hasVertexColors: boolean): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: hasVertexColors ? '#ffffff' : '#cfd4dc',
    vertexColors: hasVertexColors,
    roughness: 0.72,
    metalness: 0.06,
  });
}

export async function loadSceneObjectFromBuffer(
  buffer: ArrayBuffer,
  fileName: string,
  options?: { mtlText?: string; mimeType?: string },
): Promise<LoadedObjectPayload> {
  const format = detectSceneObjectFormat(fileName, options?.mimeType);
  if (!format) {
    throw new Error(`Unsupported object file format for "${fileName}".`);
  }

  if (format === 'image' || format === 'video') {
    const blob = new Blob([buffer], {
      type:
        options?.mimeType ||
        (format === 'video' ? 'video/mp4' : fileName.toLowerCase().endsWith('.png') ? 'image/png' : 'image/webp'),
    });
    const url = URL.createObjectURL(blob);
    return loadMediaPlaneFromUrl(url, format, fileName, true);
  }

  if (format === 'glb' || format === 'gltf') {
    const loader = new GLTFLoader();
    const gltf = await new Promise<{ scene: THREE.Group; animations: THREE.AnimationClip[] }>(
      (resolve, reject) => {
        loader.parse(
          buffer,
          '',
          (res) => resolve({ scene: res.scene, animations: res.animations ?? [] }),
          (err) => reject(err instanceof Error ? err : new Error(String(err))),
        );
      },
    );
    const normalized = measureAndNormalizeObjectGroup(gltf.scene);
    return {
      ...normalized,
      format,
      animations: gltf.animations,
    };
  }

  if (format === 'obj') {
    const text = new TextDecoder().decode(buffer);
    const objLoader = new OBJLoader();
    if (options?.mtlText) {
      const mtlLoader = new MTLLoader();
      const materials = mtlLoader.parse(options.mtlText, '');
      materials.preload();
      objLoader.setMaterials(materials);
    }
    const parsed = objLoader.parse(text);
    // Ensure meshes without materials get clean studio clay
    parsed.traverse((node) => {
      const mesh = node as THREE.Mesh;
      if (mesh.isMesh) {
        if (!mesh.geometry.getAttribute('normal')) {
          mesh.geometry.computeVertexNormals();
        }
        if (!mesh.material) {
          mesh.material = makeStudioClayMaterial(Boolean(mesh.geometry.getAttribute('color')));
        }
      }
    });
    const normalized = measureAndNormalizeObjectGroup(parsed);
    return {
      ...normalized,
      format,
      animations: [],
    };
  }

  if (format === 'fbx') {
    const fbxLoader = new FBXLoader();
    const parsed = fbxLoader.parse(buffer, '');
    const clips = (parsed.animations ?? []) as THREE.AnimationClip[];
    const normalized = measureAndNormalizeObjectGroup(parsed);
    return {
      ...normalized,
      format,
      animations: clips,
    };
  }

  if (format === 'stl') {
    const stlLoader = new STLLoader();
    const geom = stlLoader.parse(buffer);
    geom.computeVertexNormals();
    const mesh = new THREE.Mesh(geom, makeStudioClayMaterial(Boolean(geom.getAttribute('color'))));
    mesh.name = fileName;
    const normalized = measureAndNormalizeObjectGroup(mesh);
    return {
      ...normalized,
      format,
      animations: [],
    };
  }

  // PLY
  const plyLoader = new PLYLoader();
  const geom = plyLoader.parse(buffer);
  if (!geom.getAttribute('normal')) {
    geom.computeVertexNormals();
  }
  const mesh = new THREE.Mesh(geom, makeStudioClayMaterial(Boolean(geom.getAttribute('color'))));
  mesh.name = fileName;
  const normalized = measureAndNormalizeObjectGroup(mesh);
  return {
    ...normalized,
    format: 'ply',
    animations: [],
  };
}

export async function loadMediaPlaneFromUrl(
  url: string,
  format: 'image' | 'video',
  name: string,
  isObjectUrl: boolean,
): Promise<LoadedObjectPayload> {
  const defaultHeightM = 1.6;
  let aspect = 16 / 9;
  let texture: THREE.Texture;
  let videoEl: HTMLVideoElement | null = null;
  let durationSec: number | null = null;

  if (format === 'image') {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Could not decode image "${name}".`));
      el.src = url;
    });
    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
      aspect = img.naturalWidth / img.naturalHeight;
    }
    texture = new THREE.Texture(img);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;
  } else {
    videoEl = document.createElement('video');
    videoEl.src = url;
    videoEl.crossOrigin = 'anonymous';
    videoEl.muted = true;
    videoEl.loop = true;
    videoEl.playsInline = true;
    videoEl.preload = 'auto';
    await new Promise<void>((resolve, reject) => {
      const onLoaded = () => {
        cleanup();
        resolve();
      };
      const onErr = () => {
        cleanup();
        reject(new Error(`Could not load video "${name}".`));
      };
      const cleanup = () => {
        videoEl?.removeEventListener('loadedmetadata', onLoaded);
        videoEl?.removeEventListener('error', onErr);
      };
      videoEl!.addEventListener('loadedmetadata', onLoaded);
      videoEl!.addEventListener('error', onErr);
    });
    if (videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
      aspect = videoEl.videoWidth / videoEl.videoHeight;
    }
    durationSec = Number.isFinite(videoEl.duration) ? videoEl.duration : null;
    texture = new THREE.VideoTexture(videoEl);
    texture.colorSpace = THREE.SRGBColorSpace;
  }

  const height = defaultHeightM;
  const width = Math.max(0.25, Math.min(4.0, height * aspect));
  const geom = new THREE.PlaneGeometry(width, height);
  const isPngOrWebp = /\.(png|webp)$/i.test(name);
  const mat = new THREE.MeshStandardMaterial({
    map: texture,
    color: 0xffffff,
    roughness: 0.45,
    metalness: 0.02,
    side: THREE.DoubleSide,
    transparent: isPngOrWebp,
    alphaTest: isPngOrWebp ? 0.15 : 0,
  });
  const mesh = new THREE.Mesh(geom, mat);
  mesh.name = name;
  mesh.position.set(0, height / 2, 0);
  mesh.castShadow = true;
  mesh.receiveShadow = true;

  const group = new THREE.Group();
  group.name = `media_${name}`;
  group.add(mesh);

  return {
    group,
    format,
    animations: [],
    triangleCount: 2,
    meshCount: 1,
    baseSizeM: [
      Math.round(width * 10000) / 10000,
      Math.round(height * 10000) / 10000,
      0.01,
    ],
    localMin: [
      Math.round((-width / 2) * 10000) / 10000,
      0,
      -0.005,
    ],
    localMax: [
      Math.round((width / 2) * 10000) / 10000,
      Math.round(height * 10000) / 10000,
      0.005,
    ],
    mediaAspect: aspect,
    mediaDurationSec: durationSec,
    videoElement: videoEl,
    objectUrl: isObjectUrl ? url : null,
  };
}

/**
 * Thoroughly dispose all Three.js geometries, materials, textures, and media elements
 * owned by a Scene Object so WebGL memory never leaks.
 */
export function disposeSceneObjectTree(
  root: THREE.Object3D,
  extra?: { videoElement?: HTMLVideoElement | null; objectUrl?: string | null },
): void {
  const disposedGeos = new Set<THREE.BufferGeometry>();
  const disposedMats = new Set<THREE.Material>();
  const disposedTextures = new Set<THREE.Texture>();

  const disposeMat = (mat: THREE.Material) => {
    if (disposedMats.has(mat)) return;
    disposedMats.add(mat);
    for (const val of Object.values(mat)) {
      if (val && typeof val === 'object' && (val as THREE.Texture).isTexture) {
        const tex = val as THREE.Texture;
        if (tex === sharedToonGradientMap) continue;
        if (!disposedTextures.has(tex)) {
          disposedTextures.add(tex);
          tex.dispose();
        }
      }
    }
    mat.dispose();
  };

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry && !disposedGeos.has(mesh.geometry)) {
      disposedGeos.add(mesh.geometry);
      mesh.geometry.dispose();
    }
    const mats: Array<THREE.Material | THREE.Material[] | undefined> = [
      mesh.material,
      mesh.userData?.[ORIGINAL_MATERIAL_KEY] as THREE.Material | THREE.Material[] | undefined,
      mesh.userData?.[TOON_MATERIAL_KEY] as THREE.Material | THREE.Material[] | undefined,
    ];
    for (const m of mats) {
      if (!m) continue;
      if (Array.isArray(m)) {
        m.forEach(disposeMat);
      } else {
        disposeMat(m);
      }
    }
  });

  if (extra?.videoElement) {
    try {
      extra.videoElement.pause();
      extra.videoElement.removeAttribute('src');
      extra.videoElement.load();
    } catch {
      // Ignore video teardown errors
    }
  }
  if (extra?.objectUrl) {
    try {
      URL.revokeObjectURL(extra.objectUrl);
    } catch {
      // Ignore revoke errors
    }
  }
}
