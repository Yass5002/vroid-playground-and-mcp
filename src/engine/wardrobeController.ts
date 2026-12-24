import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import {
  decomposeConnectedShells,
  type ConnectedShellDecomposition,
  type PrimitiveKeepSpec,
  type WardrobeCategory,
  type WardrobeGltfRef,
  type WardrobeHiddenPiece,
  type WardrobeItem,
  type WardrobeMeshGroup,
  type WardrobePickedTarget,
  type WardrobePickLevel,
  type WardrobeState,
} from '../core';

export interface GltfParserAssociation {
  nodes?: number;
  meshes?: number;
  primitives?: number;
  materials?: number;
}

interface GeometryGroupSnapshot {
  start: number;
  count: number;
  materialIndex?: number;
}

interface InternalPrimitiveRecord {
  id: string;
  key: string;
  groupId: string;
  label: string;
  meshName: string;
  materialName: string;
  category: WardrobeCategory;
  mesh: THREE.Mesh;
  gltfRef: WardrobeGltfRef;
  rigged: boolean;
  triangleCount: number;
  visible: boolean;
  /** True when user explicitly used legacy split command (MCP compat). */
  isSplit: boolean;
  decomposition: ConnectedShellDecomposition | null;
  /** Lazily computed shell count without modifying geometry. */
  shellCount: number;
  /** Per-shell visibility when any shell is hidden or split. */
  shellVisible: boolean[];
  originalIndex: THREE.BufferAttribute | null;
  originalGroups: GeometryGroupSnapshot[];
  /** Maps currently active filtered triangle index -> original triangle index when partially hidden. */
  filteredTriToOriginalTri: Uint32Array | null;
}

interface InternalMeshGroup {
  id: string;
  label: string;
  meshName: string;
  meshIndex: number;
  nodeIndex: number;
  records: InternalPrimitiveRecord[];
  autoExpand: boolean;
  isBaseAnatomy: boolean;
}

interface VisibilitySnapshot {
  entries: Array<{
    id: string;
    visible: boolean;
    hiddenShellIndices: number[];
  }>;
}

interface OverlayInstance {
  mesh: THREE.Mesh;
  target: THREE.Mesh;
  ownedGeo: THREE.BufferGeometry | null;
}

const MAX_UNDO_STACK = 32;
const PIECE_PICK_MAX_SHELLS = 64;

function getPrimarySurfaceMaterial(mesh: THREE.Mesh): THREE.Material | null {
  const mat = mesh.material;
  if (Array.isArray(mat)) {
    const nonOutline = mat.find((m) => m && !m.name.toLowerCase().includes('outline'));
    return nonOutline ?? mat[0] ?? null;
  }
  return mat ?? null;
}

function slugifyWardrobeKey(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9\u3040-\u30ff\u4e00-\u9fff]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase();
  return cleaned.length > 0 ? cleaned : fallback;
}

function humanizeAscii(raw: string): string {
  if (/[^\x00-\x7F]/.test(raw)) {
    return raw.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  }
  const spaced = raw
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .trim();
  if (!spaced) return raw;
  return spaced
    .split(/\s+/)
    .map((p) => (p.length > 0 ? p[0].toUpperCase() + p.slice(1) : p))
    .join(' ');
}

function stripBoilerplateName(raw: string): string {
  return raw
    .replace(/\s*\(Instance\)\s*/gi, '')
    .replace(/\s*\(Outline\)\s*/gi, '')
    .replace(/^[NF]\d{2}_\d{3}_(?:\d{2}_)?/i, '')
    .replace(/_\d{2}_(?:CLOTH|SKIN|HAIR|EYE|FACE|OUTLINE|ACCESSORY|ACC|BODY)$/i, '')
    .replace(/_(?:00|01)(?:_OUTLINE)?$/i, '')
    .replace(/_OUTLINE$/i, '')
    .replace(/\.baked\d*$/i, '')
    .replace(/^M_/i, '')
    .trim();
}

function isGenericName(name: string): boolean {
  const n = name.trim().toLowerCase();
  return (
    !n ||
    n === 'material' ||
    n === 'default' ||
    n === 'defaultmaterial' ||
    n === 'mesh' ||
    n === 'object' ||
    n === 'primitive' ||
    /^mat(?:erial)?[_\s-]?\d+$/.test(n) ||
    /^mesh[_\s-]?\d+$/.test(n) ||
    /^node[_\s-]?\d+$/.test(n)
  );
}

function findCommonWordPrefix(labels: string[]): string {
  if (labels.length < 2) return '';
  const tokenized = labels.map((l) => l.trim().split(/\s+/).filter(Boolean));
  const first = tokenized[0];
  const shared: string[] = [];
  for (let i = 0; i < first.length; i++) {
    const word = first[i];
    if (tokenized.every((t) => t[i] && t[i].toLowerCase() === word.toLowerCase())) {
      shared.push(word);
    } else {
      break;
    }
  }
  return shared.join(' ').trim();
}

function classifyWardrobeCategory(
  meshName: string,
  materialName: string,
  mesh: THREE.Mesh,
  vrm: VRM,
  springBoneNodes: Set<THREE.Object3D>,
): WardrobeCategory {
  const combined = humanizeAscii(`${materialName} ${meshName}`).toLowerCase();

  if (
    /(?:^|[^a-z])(hairpin|hair\s?clip|hair\s?band|hair\s?ribbon|hair\s?tie|hair\s?acc|ear|ears|earfur|cat\s?ear|fox\s?ear|kemono|tail|cat\s?tail|hat|cap|beret|crown|tiara|ribbon|bow|necktie|tie|scarf|choker|necklace|earring|pierce|bracelet|watch|glasses?|eyewear|mask|wings?|horn|halo|bag|backpack|belt|brooch|charm|headphone|weapon|prop)(?:$|[^a-z])|帽子|眼鏡|メガネ|リボン|アクセ|尻尾|しっぽ|翼|羽|耳|カチューシャ|バッグ|ベルト|ピアス|ネックレス/.test(
      combined,
    )
  ) {
    return 'accessories';
  }

  if (
    /(?:^|[^a-z])(hair|bangs?|ponytail|twintail|twin\s?tail|ahoge|fringe|braid|hairbun|wig|sidehair|backhair|kami|maegami)(?:$|[^a-z])|髪|ヘア|前髪|後髪/.test(
      combined,
    )
  ) {
    return 'hair';
  }

  if (
    /(?:^|[^a-z])(face|eye(?:s|ball|brow|lash|lid|highlight|white|extra)?|iris|pupil|sclera|lash|brow|mouth|teeth|tooth|tongue|lip|cheek|blush|tear|nose|kao)(?:$|[^a-z])|顔|目|瞳|眉|口|歯|舌|まつ|頬/.test(
      combined,
    )
  ) {
    return 'face';
  }

  if (
    /(?:^|[^a-z])(cloth(?:es|ing)?|top|tops|shirt|tshirt|blouse|sweater|knit|hoodie|parka|jacket|coat|blazer|vest|cardigan|cape|cloak|dress|onepiece|gown|skirt|bottoms?|pants|trouser|jeans|shorts?|legging|tights?|socks?|stocking|shoe|shoes|boot|boots|sneaker|heel|sandal|slipper|loafer|crocs|footwear|glove|sleeve|collar|apron|uniform|sailor|suit|armor|bikini|swimsuit|bra|panty|panties|underwear|inner|lingerie|kimono|yukata|hakama|obi|maid|outfit|costume|garment)(?:$|[^a-z])|服|衣装|トップス|ボトム|スカート|パンツ|ズボン|靴|ブーツ|手袋|タイツ|靴下|水着|下着|ドレス|コート|ジャケット|シャツ|制服|着物|エプロン|メイド|パーカー/.test(
      combined,
    )
  ) {
    return 'clothing';
  }

  if (
    /(?:^|[^a-z])(body|skin|torso|arm|arms|hand|hands|finger|nail|nails|leg|legs|foot|feet|neck|chest|bust|base\s?body|naked|nude|hada|karada)(?:$|[^a-z])|体|肌|素体|ボディ|身体|爪/.test(
      combined,
    )
  ) {
    return 'body';
  }

  const morphCount = mesh.morphTargetInfluences?.length ?? 0;
  if (morphCount >= 4) {
    return 'face';
  }

  const skinned = mesh as THREE.SkinnedMesh;
  if (skinned.isSkinnedMesh && skinned.skeleton) {
    const headNode = vrm.humanoid?.getRawBoneNode('head') ?? vrm.humanoid?.getNormalizedBoneNode('head');
    const skinWeightAttr = mesh.geometry.attributes.skinWeight;
    const skinIndexAttr = mesh.geometry.attributes.skinIndex;
    if (skinWeightAttr && skinIndexAttr && skinned.skeleton.bones.length > 0) {
      let springWeight = 0;
      let totalWeight = 0;
      let headSpringWeight = 0;
      const step = Math.max(1, Math.floor(skinWeightAttr.count / 256));
      for (let i = 0; i < skinWeightAttr.count; i += step) {
        for (let c = 0; c < 4; c++) {
          const w =
            c === 0
              ? skinWeightAttr.getX(i)
              : c === 1
                ? skinWeightAttr.getY(i)
                : c === 2
                  ? skinWeightAttr.getZ(i)
                  : skinWeightAttr.getW(i);
          if (w <= 0.01) continue;
          const bi = Math.round(
            c === 0
              ? skinIndexAttr.getX(i)
              : c === 1
                ? skinIndexAttr.getY(i)
                : c === 2
                  ? skinIndexAttr.getZ(i)
                  : skinIndexAttr.getW(i),
          );
          const bone = skinned.skeleton.bones[bi];
          totalWeight += w;
          if (bone && springBoneNodes.has(bone)) {
            springWeight += w;
            if (headNode && isDescendantOf(bone, headNode)) {
              headSpringWeight += w;
            }
          }
        }
      }
      if (totalWeight > 0 && headSpringWeight / totalWeight > 0.45) {
        return 'hair';
      }
      if (totalWeight > 0 && springWeight / totalWeight > 0.5) {
        return 'accessories';
      }
    }
  } else {
    return 'accessories';
  }

  return 'other';
}

function isDescendantOf(node: THREE.Object3D, ancestor: THREE.Object3D): boolean {
  let cur: THREE.Object3D | null = node;
  while (cur) {
    if (cur === ancestor) return true;
    cur = cur.parent;
  }
  return false;
}

function getMeshTriangleCount(mesh: THREE.Mesh): number {
  const geo = mesh.geometry;
  if (geo.index) return Math.floor(geo.index.count / 3);
  const pos = geo.attributes.position;
  return pos ? Math.floor(pos.count / 3) : 0;
}

function isBaseAnatomyGroup(group: InternalMeshGroup): boolean {
  const allFaceOrBody = group.records.every((r) => r.category === 'face' || r.category === 'body');
  if (allFaceOrBody) return true;
  const maxMorphs = group.records.reduce(
    (acc, r) => Math.max(acc, r.mesh.morphTargetInfluences?.length ?? 0),
    0,
  );
  if (maxMorphs >= 8 && group.records.some((r) => r.category === 'face')) return true;
  return false;
}

export interface WardrobeLookParamBinding {
  id: string;
  key: string;
  label: string;
  category: WardrobeCategory;
  visible: boolean;
  apply: (visible: boolean) => void;
  reset: () => void;
}

export class WardrobeController {
  private vrm: VRM | null = null;
  private readonly records: InternalPrimitiveRecord[] = [];
  private readonly recordById = new Map<string, InternalPrimitiveRecord>();
  private readonly meshToRecord = new Map<THREE.Mesh, InternalPrimitiveRecord>();
  private readonly groups: InternalMeshGroup[] = [];
  private readonly groupById = new Map<string, InternalMeshGroup>();

  private soloIds: string[] | null = null;
  private preSoloSnapshot: VisibilitySnapshot | null = null;
  private readonly undoStack: VisibilitySnapshot[] = [];

  // Highlight overlay state (supports multiple simultaneously hovered & selected meshes)
  private readonly hoverMaterial: THREE.MeshBasicMaterial;
  private readonly selectMaterial: THREE.MeshBasicMaterial;
  private hoveredTargetIds: string[] = [];
  private selectedTargetIds: string[] = [];
  private hoverOverlays: OverlayInstance[] = [];
  private selectOverlays: OverlayInstance[] = [];

  constructor() {
    this.hoverMaterial = new THREE.MeshBasicMaterial({
      color: 0x38b2ac,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.selectMaterial = new THREE.MeshBasicMaterial({
      color: 0x196661,
      transparent: true,
      opacity: 0.2,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
  }

  public attachVrm(
    vrm: VRM | null,
    associations?: Map<unknown, GltfParserAssociation> | null,
  ): WardrobeState {
    this.clearAllOverlays();
    this.hoveredTargetIds = [];
    this.selectedTargetIds = [];
    this.vrm = vrm;
    this.records.length = 0;
    this.recordById.clear();
    this.meshToRecord.clear();
    this.groups.length = 0;
    this.groupById.clear();
    this.soloIds = null;
    this.preSoloSnapshot = null;
    this.undoStack.length = 0;

    if (!vrm) {
      return this.getState();
    }

    const springBoneNodes = new Set<THREE.Object3D>();
    if (vrm.springBoneManager) {
      for (const joint of vrm.springBoneManager.joints) {
        springBoneNodes.add(joint.bone);
      }
    }

    const discovered: Array<{
      mesh: THREE.Mesh;
      gltfRef: WardrobeGltfRef;
      meshName: string;
      materialName: string;
      surfaceMat: THREE.Material | null;
      triangleCount: number;
    }> = [];

    let fallbackMeshSeq = 0;
    vrm.scene.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const mesh = obj as THREE.Mesh;
      if (mesh.userData.__wardrobeHighlight) return;
      const triCount = getMeshTriangleCount(mesh);
      if (triCount <= 0) return;

      const meshAssoc = associations?.get(mesh);
      const surfaceMat = getPrimarySurfaceMaterial(mesh);
      const matAssoc = surfaceMat ? associations?.get(surfaceMat) : undefined;

      let nodeIndex = meshAssoc?.nodes ?? -1;
      if (nodeIndex < 0) {
        let cur: THREE.Object3D | null = mesh.parent;
        while (cur && cur !== vrm.scene.parent) {
          const parentAssoc = associations?.get(cur);
          if (typeof parentAssoc?.nodes === 'number') {
            nodeIndex = parentAssoc.nodes;
            break;
          }
          cur = cur.parent;
        }
      }

      const meshIndex = meshAssoc?.meshes ?? fallbackMeshSeq++;
      const primitiveIndex = meshAssoc?.primitives ?? 0;
      const materialIndex = typeof matAssoc?.materials === 'number' ? matAssoc.materials : null;

      discovered.push({
        mesh,
        gltfRef: {
          nodeIndex,
          meshIndex,
          primitiveIndex,
          materialIndex,
        },
        meshName: (mesh.parent && mesh.parent !== vrm.scene && mesh.parent.children.length > 1
          ? mesh.parent.name || mesh.name
          : mesh.name || mesh.parent?.name || ''
        ).trim(),
        materialName: (surfaceMat?.name || '').trim(),
        surfaceMat,
        triangleCount: triCount,
      });
    });

    const primsPerMeshIdx = new Map<number, number>();
    for (const d of discovered) {
      primsPerMeshIdx.set(d.gltfRef.meshIndex, (primsPerMeshIdx.get(d.gltfRef.meshIndex) ?? 0) + 1);
    }

    const usedLabels = new Map<string, number>();
    const usedKeys = new Set<string>();
    const usedIds = new Set<string>();

    for (let i = 0; i < discovered.length; i++) {
      const d = discovered[i];
      const baseId = `mesh_${d.gltfRef.meshIndex}_prim_${d.gltfRef.primitiveIndex}`;
      let id = baseId;
      if (usedIds.has(id)) {
        let n = 2;
        while (usedIds.has(`${baseId}_${n}`)) n++;
        id = `${baseId}_${n}`;
      }
      usedIds.add(id);

      const groupId = `group_mesh_${d.gltfRef.meshIndex}`;
      const cleanMat = stripBoilerplateName(d.materialName);
      const cleanMesh = stripBoilerplateName(d.meshName);
      const multiPrim = (primsPerMeshIdx.get(d.gltfRef.meshIndex) ?? 1) > 1;

      let chosenRaw = '';
      if (multiPrim && !isGenericName(cleanMat)) {
        chosenRaw = cleanMat;
      } else if (!isGenericName(cleanMat)) {
        chosenRaw = cleanMat;
      } else if (!isGenericName(cleanMesh)) {
        chosenRaw = cleanMesh;
      } else {
        chosenRaw = `Mesh ${i + 1}`;
      }

      let label = humanizeAscii(chosenRaw) || `Mesh ${i + 1}`;
      const seenCount = usedLabels.get(label.toLowerCase()) ?? 0;
      usedLabels.set(label.toLowerCase(), seenCount + 1);
      if (seenCount > 0) {
        label = `${label} ${seenCount + 1}`;
      }

      const baseKey = slugifyWardrobeKey(chosenRaw, `mesh_${i + 1}`);
      let key = baseKey;
      if (usedKeys.has(key)) {
        let k = 2;
        while (usedKeys.has(`${baseKey}_${k}`)) k++;
        key = `${baseKey}_${k}`;
      }
      usedKeys.add(key);

      const category = classifyWardrobeCategory(
        d.meshName,
        d.materialName,
        d.mesh,
        vrm,
        springBoneNodes,
      );

      const geo = d.mesh.geometry;
      const originalIndex = geo.index ? (geo.index.clone() as THREE.BufferAttribute) : null;
      const originalGroups: GeometryGroupSnapshot[] =
        geo.groups.length > 0
          ? geo.groups.map((g) => ({
              start: g.start,
              count: g.count,
              materialIndex: g.materialIndex,
            }))
          : [{ start: 0, count: geo.index ? geo.index.count : geo.attributes.position.count, materialIndex: 0 }];

      const rigged = Boolean(
        (d.mesh as THREE.SkinnedMesh).isSkinnedMesh && (d.mesh as THREE.SkinnedMesh).skeleton,
      );

      const record: InternalPrimitiveRecord = {
        id,
        key,
        groupId,
        label,
        meshName: d.meshName,
        materialName: d.materialName,
        category,
        mesh: d.mesh,
        gltfRef: d.gltfRef,
        rigged,
        triangleCount: d.triangleCount,
        visible: d.mesh.visible,
        isSplit: false,
        decomposition: null,
        shellCount: 1,
        shellVisible: [],
        originalIndex,
        originalGroups,
        filteredTriToOriginalTri: null,
      };

      this.records.push(record);
      this.recordById.set(record.id, record);
      this.meshToRecord.set(d.mesh, record);
    }

    // Build honest glTF Mesh Object groups (e.g. Crocs = [Crocs EVA, Crocs Clip, Crocs Button])
    const recordsByMeshIndex = new Map<number, InternalPrimitiveRecord[]>();
    for (const rec of this.records) {
      const list = recordsByMeshIndex.get(rec.gltfRef.meshIndex);
      if (list) list.push(rec);
      else recordsByMeshIndex.set(rec.gltfRef.meshIndex, [rec]);
    }

    const usedGroupLabels = new Map<string, number>();
    const rawGroups: InternalMeshGroup[] = [];
    for (const [meshIndex, recs] of recordsByMeshIndex.entries()) {
      const groupId = `group_mesh_${meshIndex}`;
      const first = recs[0];
      let label: string;
      if (recs.length === 1) {
        label = first.label;
      } else {
        const cleanMesh = stripBoilerplateName(first.meshName);
        if (!isGenericName(cleanMesh)) {
          label = humanizeAscii(cleanMesh);
        } else {
          const common = findCommonWordPrefix(recs.map((r) => r.label));
          label = common.length >= 2 ? common : first.label;
        }
      }

      const seen = usedGroupLabels.get(label.toLowerCase()) ?? 0;
      usedGroupLabels.set(label.toLowerCase(), seen + 1);
      if (seen > 0) {
        label = `${label} ${seen + 1}`;
      }

      const group: InternalMeshGroup = {
        id: groupId,
        label,
        meshName: first.meshName,
        meshIndex,
        nodeIndex: first.gltfRef.nodeIndex,
        records: recs,
        autoExpand: false,
        isBaseAnatomy: false,
      };
      group.isBaseAnatomy = isBaseAnatomyGroup(group);
      rawGroups.push(group);
    }

    // VRoid Studio auto-expand: if the whole avatar is <= 3 mesh objects (e.g. Face, Hair, Body)
    // and one non-face container mesh holds >= 5 material slots (clothes + skin merged), auto-expand it.
    const isMergedVroidStyle = rawGroups.length <= 3;
    for (const g of rawGroups) {
      if (
        isMergedVroidStyle &&
        g.records.length >= 5 &&
        !g.records.every((r) => r.category === 'face')
      ) {
        g.autoExpand = true;
        g.isBaseAnatomy = false; // Put the main outfit container first on VRoid models
      }
    }

    // Order cleanly: wearables / outfits / hair / accessories first, Face & Body neatly at the bottom
    rawGroups.sort((a, b) => {
      if (a.isBaseAnatomy !== b.isBaseAnatomy) return a.isBaseAnatomy ? 1 : -1;
      return 0;
    });

    for (const g of rawGroups) {
      this.groups.push(g);
      this.groupById.set(g.id, g);
    }

    return this.getState();
  }

  private ensureDecomposition(
    rec: InternalPrimitiveRecord,
    maxShells = PIECE_PICK_MAX_SHELLS,
  ): ConnectedShellDecomposition {
    if (rec.decomposition) return rec.decomposition;
    const posAttr = rec.mesh.geometry.attributes.position;
    const origIdx = rec.originalIndex?.array as ArrayLike<number> | undefined;
    const decomp = decomposeConnectedShells(
      posAttr ? (posAttr.array as ArrayLike<number>) : [],
      origIdx ?? null,
      maxShells,
    );
    rec.decomposition = decomp;
    rec.shellCount = Math.max(1, decomp.shells.length);
    if (rec.shellVisible.length !== decomp.shells.length) {
      rec.shellVisible = decomp.shells.map(() => rec.visible);
    }
    return decomp;
  }

  private hasPartialHiddenShells(rec: InternalPrimitiveRecord): boolean {
    if (!rec.decomposition || rec.shellVisible.length <= 1) return false;
    const anyHidden = rec.shellVisible.some((v) => !v);
    const anyVisible = rec.shellVisible.some(Boolean);
    return anyHidden && anyVisible;
  }

  private applyShellGeometry(rec: InternalPrimitiveRecord): void {
    if (!rec.decomposition || rec.shellVisible.length <= 1) {
      if (rec.filteredTriToOriginalTri !== null) {
        rec.mesh.geometry.setIndex(rec.originalIndex);
        rec.mesh.geometry.clearGroups();
        for (const g of rec.originalGroups) {
          rec.mesh.geometry.addGroup(g.start, g.count, g.materialIndex);
        }
        rec.filteredTriToOriginalTri = null;
      }
      rec.mesh.visible = rec.visible;
      return;
    }

    const shells = rec.decomposition.shells;
    const allVisible = rec.shellVisible.every(Boolean);
    const anyVisible = rec.shellVisible.some(Boolean);

    if (!anyVisible) {
      rec.mesh.visible = false;
      rec.visible = false;
      rec.filteredTriToOriginalTri = new Uint32Array(0);
      return;
    }

    rec.visible = true;
    rec.mesh.visible = true;

    if (allVisible) {
      rec.mesh.geometry.setIndex(rec.originalIndex);
      rec.mesh.geometry.clearGroups();
      for (const g of rec.originalGroups) {
        rec.mesh.geometry.addGroup(g.start, g.count, g.materialIndex);
      }
      rec.filteredTriToOriginalTri = null;
      return;
    }

    let visibleTriCount = 0;
    for (let s = 0; s < shells.length; s++) {
      if (rec.shellVisible[s]) visibleTriCount += shells[s].triangleCount;
    }

    const origIdx = rec.originalIndex?.array as ArrayLike<number> | undefined;
    const posCount = rec.mesh.geometry.attributes.position?.count ?? 0;
    const useU32 = posCount > 65535;
    const filteredIdx = useU32
      ? new Uint32Array(visibleTriCount * 3)
      : new Uint16Array(visibleTriCount * 3);
    const triMap = new Uint32Array(visibleTriCount);

    let cursor = 0;
    for (let s = 0; s < shells.length; s++) {
      if (!rec.shellVisible[s]) continue;
      const tris = shells[s].triangleIndices;
      for (let i = 0; i < tris.length; i++) {
        const t = tris[i];
        triMap[cursor] = t;
        const dst = cursor * 3;
        if (origIdx) {
          filteredIdx[dst] = origIdx[t * 3];
          filteredIdx[dst + 1] = origIdx[t * 3 + 1];
          filteredIdx[dst + 2] = origIdx[t * 3 + 2];
        } else {
          filteredIdx[dst] = t * 3;
          filteredIdx[dst + 1] = t * 3 + 1;
          filteredIdx[dst + 2] = t * 3 + 2;
        }
        cursor++;
      }
    }

    rec.filteredTriToOriginalTri = triMap;
    rec.mesh.geometry.setIndex(new THREE.BufferAttribute(filteredIdx, 1));
    // Keep BOTH surface (materialIndex 0) and MToon outline (materialIndex 1) groups synced!
    rec.mesh.geometry.clearGroups();
    for (const g of rec.originalGroups) {
      rec.mesh.geometry.addGroup(0, filteredIdx.length, g.materialIndex);
    }
  }

  private captureSnapshot(): VisibilitySnapshot {
    return {
      entries: this.records.map((rec) => {
        const hiddenShellIndices: number[] = [];
        if (rec.decomposition && rec.shellVisible.length > 1) {
          for (let s = 0; s < rec.shellVisible.length; s++) {
            if (!rec.shellVisible[s]) hiddenShellIndices.push(s);
          }
        }
        return {
          id: rec.id,
          visible: rec.visible,
          hiddenShellIndices,
        };
      }),
    };
  }

  private snapshotsEqual(a: VisibilitySnapshot, b: VisibilitySnapshot): boolean {
    if (a.entries.length !== b.entries.length) return false;
    for (let i = 0; i < a.entries.length; i++) {
      const ea = a.entries[i];
      const eb = b.entries[i];
      if (ea.id !== eb.id || ea.visible !== eb.visible) return false;
      if (ea.hiddenShellIndices.length !== eb.hiddenShellIndices.length) return false;
      for (let j = 0; j < ea.hiddenShellIndices.length; j++) {
        if (ea.hiddenShellIndices[j] !== eb.hiddenShellIndices[j]) return false;
      }
    }
    return true;
  }

  private pushUndoSnapshot(before: VisibilitySnapshot): void {
    const after = this.captureSnapshot();
    if (this.snapshotsEqual(before, after)) return;
    this.undoStack.push(before);
    if (this.undoStack.length > MAX_UNDO_STACK) {
      this.undoStack.shift();
    }
  }

  private restoreSnapshot(snap: VisibilitySnapshot): void {
    for (const entry of snap.entries) {
      const rec = this.recordById.get(entry.id);
      if (!rec) continue;
      if (entry.hiddenShellIndices.length > 0) {
        const decomp = this.ensureDecomposition(rec);
        rec.shellVisible = decomp.shells.map(() => true);
        for (const s of entry.hiddenShellIndices) {
          if (s >= 0 && s < rec.shellVisible.length) rec.shellVisible[s] = false;
        }
        rec.visible = rec.shellVisible.some(Boolean);
        this.applyShellGeometry(rec);
      } else {
        rec.visible = entry.visible;
        if (rec.decomposition && rec.shellVisible.length > 0) {
          rec.shellVisible.fill(entry.visible);
        }
        this.applyShellGeometry(rec);
      }
    }
  }

  /**
   * Resolves any target ID (mesh group, primitive, or fine-picked island) into concrete record/shell references.
   */
  private resolveTarget(
    targetId: string,
  ): Array<{ record: InternalPrimitiveRecord; shellIndex: number | null }> {
    const group = this.groupById.get(targetId);
    if (group) {
      return group.records.map((record) => ({ record, shellIndex: null }));
    }

    const pieceMatch = /^(.*?)::(?:piece|shell)_(\d+)$/.exec(targetId);
    if (pieceMatch) {
      const rec = this.recordById.get(pieceMatch[1]);
      if (!rec) return [];
      const decomp = this.ensureDecomposition(rec);
      const shellIndex = Number(pieceMatch[2]);
      if (!Number.isInteger(shellIndex) || shellIndex < 0 || shellIndex >= decomp.shells.length) {
        return [];
      }
      return [{ record: rec, shellIndex }];
    }

    const direct = this.recordById.get(targetId);
    if (direct) return [{ record: direct, shellIndex: null }];
    return [];
  }

  public describeTarget(targetId: string): WardrobePickedTarget | null {
    const group = this.groupById.get(targetId);
    if (group) {
      const triCount = group.records.reduce((acc, r) => acc + r.triangleCount, 0);
      return {
        id: group.id,
        label: group.label,
        level: 'mesh',
        materialCount: group.records.length,
        triangleCount: triCount,
        rigged: group.records.some((r) => r.rigged),
      };
    }

    const pieceMatch = /^(.*?)::(?:piece|shell)_(\d+)$/.exec(targetId);
    if (pieceMatch) {
      const rec = this.recordById.get(pieceMatch[1]);
      if (!rec) return null;
      const decomp = this.ensureDecomposition(rec);
      const shellIndex = Number(pieceMatch[2]);
      const shell = decomp.shells[shellIndex];
      if (!shell) return null;
      return {
        id: targetId,
        label: shell.isSmallDetailsGroup
          ? `${rec.label} · details`
          : `${rec.label} · piece ${shellIndex + 1}`,
        level: 'piece',
        materialCount: 1,
        triangleCount: shell.triangleCount,
        rigged: rec.rigged,
      };
    }

    const direct = this.recordById.get(targetId);
    if (direct) {
      return {
        id: direct.id,
        label: direct.label,
        level: 'material',
        materialCount: 1,
        triangleCount: direct.triangleCount,
        rigged: direct.rigged,
      };
    }

    return null;
  }

  public setTargetsVisibility(targetIds: string[], visible: boolean, recordUndo = true): number {
    const before = recordUndo ? this.captureSnapshot() : null;
    let changed = 0;

    for (const id of targetIds) {
      const resolved = this.resolveTarget(id);
      for (const { record, shellIndex } of resolved) {
        if (shellIndex !== null) {
          this.ensureDecomposition(record);
          record.shellVisible[shellIndex] = visible;
          this.applyShellGeometry(record);
        } else {
          record.visible = visible;
          if (record.decomposition && record.shellVisible.length > 0) {
            record.shellVisible.fill(visible);
          }
          this.applyShellGeometry(record);
        }
        changed++;
      }
    }

    if (changed > 0) {
      this.soloIds = null;
      this.preSoloSnapshot = null;
      if (before) this.pushUndoSnapshot(before);
      this.rebuildOverlays();
    }
    return changed;
  }

  public setItemVisibility(itemId: string, visible: boolean): boolean {
    return this.setTargetsVisibility([itemId], visible, true) > 0;
  }

  public setCategoryVisibility(category: WardrobeCategory, visible: boolean): number {
    const ids = this.records.filter((r) => r.category === category).map((r) => r.id);
    return this.setTargetsVisibility(ids, visible, true);
  }

  public soloTargets(targetIds: string[] | null): boolean {
    // Exit solo mode
    if (!targetIds || targetIds.length === 0) {
      if (this.preSoloSnapshot) {
        const before = this.captureSnapshot();
        this.restoreSnapshot(this.preSoloSnapshot);
        this.pushUndoSnapshot(before);
      }
      this.soloIds = null;
      this.preSoloSnapshot = null;
      this.rebuildOverlays();
      return true;
    }

    // Toggle off if exact same solo set is requested again
    if (
      this.soloIds &&
      this.soloIds.length === targetIds.length &&
      this.soloIds.every((id, i) => id === targetIds[i])
    ) {
      return this.soloTargets(null);
    }

    const resolvedList = targetIds.flatMap((id) => this.resolveTarget(id));
    if (resolvedList.length === 0) return false;

    const before = this.captureSnapshot();
    if (!this.preSoloSnapshot) {
      this.preSoloSnapshot = before;
    }

    // Build lookup of allowed records and allowed shells
    const keepAllRecordIds = new Set<string>();
    const keepShellsByRecord = new Map<string, Set<number>>();
    for (const { record, shellIndex } of resolvedList) {
      if (shellIndex === null) {
        keepAllRecordIds.add(record.id);
      } else {
        let set = keepShellsByRecord.get(record.id);
        if (!set) {
          set = new Set<number>();
          keepShellsByRecord.set(record.id, set);
        }
        set.add(shellIndex);
      }
    }

    for (const rec of this.records) {
      if (keepAllRecordIds.has(rec.id)) {
        rec.visible = true;
        if (rec.decomposition && rec.shellVisible.length > 0) {
          rec.shellVisible.fill(true);
        }
        this.applyShellGeometry(rec);
      } else if (keepShellsByRecord.has(rec.id)) {
        const allowed = keepShellsByRecord.get(rec.id)!;
        const decomp = this.ensureDecomposition(rec);
        rec.shellVisible = decomp.shells.map((_, idx) => allowed.has(idx));
        rec.visible = rec.shellVisible.some(Boolean);
        this.applyShellGeometry(rec);
      } else {
        rec.visible = false;
        if (rec.decomposition && rec.shellVisible.length > 0) {
          rec.shellVisible.fill(false);
        }
        this.applyShellGeometry(rec);
      }
    }

    this.soloIds = [...targetIds];
    this.pushUndoSnapshot(before);
    this.rebuildOverlays();
    return true;
  }

  public soloItem(itemId: string | null): boolean {
    return this.soloTargets(itemId ? [itemId] : null);
  }

  public undo(): boolean {
    const prev = this.undoStack.pop();
    if (!prev) return false;
    this.soloIds = null;
    this.preSoloSnapshot = null;
    this.restoreSnapshot(prev);
    this.rebuildOverlays();
    return true;
  }

  /** Legacy MCP compatibility for explicit primitive split/rejoin */
  public setPrimitiveSplit(
    itemId: string,
    split: boolean,
  ): { ok: boolean; shellCount: number; message?: string } {
    const baseId = itemId.includes('::') ? itemId.split('::')[0] : itemId;
    const rec = this.recordById.get(baseId);
    if (!rec) return { ok: false, shellCount: 0, message: `Item "${itemId}" not found.` };

    if (!split) {
      rec.isSplit = false;
      if (rec.decomposition && rec.shellVisible.length > 0) {
        const anyVis = rec.shellVisible.some(Boolean);
        rec.visible = anyVis;
        rec.shellVisible.fill(anyVis);
      }
      this.applyShellGeometry(rec);
      this.rebuildOverlays();
      return { ok: true, shellCount: rec.shellCount };
    }

    const decomp = this.ensureDecomposition(rec);
    if (decomp.shells.length <= 1) {
      return {
        ok: false,
        shellCount: 1,
        message: `"${rec.label}" is already a single connected piece.`,
      };
    }

    rec.isSplit = true;
    this.applyShellGeometry(rec);
    this.rebuildOverlays();
    return { ok: true, shellCount: decomp.shells.length };
  }

  public resetAll(): void {
    const before = this.captureSnapshot();
    this.soloIds = null;
    this.preSoloSnapshot = null;
    for (const rec of this.records) {
      rec.isSplit = false;
      rec.visible = true;
      if (rec.decomposition && rec.shellVisible.length > 0) {
        rec.shellVisible.fill(true);
      }
      this.applyShellGeometry(rec);
    }
    this.pushUndoSnapshot(before);
    this.rebuildOverlays();
  }

  public getState(filterCategory?: WardrobeCategory): WardrobeState {
    const items: WardrobeItem[] = [];
    const hiddenPieces: WardrobeHiddenPiece[] = [];
    const splitPrimitiveIds: string[] = [];
    let hiddenCount = 0;
    let totalTriangles = 0;
    let strippedTriangles = 0;

    for (const rec of this.records) {
      totalTriangles += rec.triangleCount;
      const hasShellData = Boolean(rec.decomposition && rec.shellVisible.length > 1);
      let hiddenPieceCount = 0;

      if (hasShellData && rec.decomposition) {
        const shells = rec.decomposition.shells;
        const anyVis = rec.shellVisible.some(Boolean);
        const anyHid = rec.shellVisible.some((v) => !v);

        if (!anyVis) {
          hiddenCount++;
          strippedTriangles += rec.triangleCount;
        } else if (anyHid) {
          for (let s = 0; s < shells.length; s++) {
            if (!rec.shellVisible[s]) {
              hiddenPieceCount++;
              hiddenCount++;
              strippedTriangles += shells[s].triangleCount;
              hiddenPieces.push({
                id: `${rec.id}::piece_${s}`,
                parentItemId: rec.id,
                groupId: rec.groupId,
                label: shells[s].isSmallDetailsGroup
                  ? `${rec.label} · details`
                  : `${rec.label} · piece ${s + 1}`,
                triangleCount: shells[s].triangleCount,
                rigged: rec.rigged,
              });
            }
          }
        }
      } else if (!rec.visible) {
        hiddenCount++;
        strippedTriangles += rec.triangleCount;
      }

      if (rec.isSplit) splitPrimitiveIds.push(rec.id);

      if (filterCategory && rec.category !== filterCategory) continue;

      items.push({
        id: rec.id,
        key: rec.key,
        groupId: rec.groupId,
        label: rec.label,
        meshName: rec.meshName,
        materialName: rec.materialName,
        category: rec.category,
        visible: rec.visible,
        partiallyHidden: this.hasPartialHiddenShells(rec),
        hiddenPieceCount,
        triangleCount: rec.triangleCount,
        rigged: rec.rigged,
        gltfRef: { ...rec.gltfRef },
        canSplit: !rec.decomposition || rec.shellCount > 1,
        shellCount: rec.shellCount,
        isSplit: rec.isSplit,
      });
    }

    const groups: WardrobeMeshGroup[] = [];
    for (const g of this.groups) {
      const visibleRecs = g.records.filter((r) => r.visible && !this.hasPartialHiddenShells(r)).length;
      const hiddenRecs = g.records.filter((r) => !r.visible).length;
      const visibility: 'visible' | 'hidden' | 'partial' =
        hiddenRecs === g.records.length
          ? 'hidden'
          : visibleRecs === g.records.length
            ? 'visible'
            : 'partial';

      groups.push({
        id: g.id,
        label: g.label,
        meshName: g.meshName,
        meshIndex: g.meshIndex,
        nodeIndex: g.nodeIndex,
        itemIds: g.records.map((r) => r.id),
        materialCount: g.records.length,
        triangleCount: g.records.reduce((acc, r) => acc + r.triangleCount, 0),
        rigged: g.records.some((r) => r.rigged),
        visibility,
        autoExpand: g.autoExpand,
        isBaseAnatomy: g.isBaseAnatomy,
      });
    }

    return {
      groups,
      items,
      hiddenPieces,
      soloIds: this.soloIds ? [...this.soloIds] : null,
      soloItemId: this.soloIds && this.soloIds.length > 0 ? this.soloIds[0] : null,
      hiddenCount,
      strippedTriangles,
      totalTriangles,
      canUndo: this.undoStack.length > 0,
      splitPrimitiveIds,
    };
  }

  public getLookParameterBindings(): WardrobeLookParamBinding[] {
    return this.records.map((rec) => ({
      id: `wardrobe.${rec.key}.visible`,
      key: rec.key,
      label: rec.label,
      category: rec.category,
      visible: rec.visible && !this.hasPartialHiddenShells(rec),
      apply: (v) => {
        this.setTargetsVisibility([rec.id], v, false);
      },
      reset: () => {
        this.setTargetsVisibility([rec.id], true, false);
      },
    }));
  }

  public buildKeepSpecs(
    scope: 'visible' | 'selection' | 'item',
    targetIds?: string[] | string,
  ): { specs: PrimitiveKeepSpec[]; itemLabel?: string } {
    if (scope === 'item' || scope === 'selection') {
      const ids = Array.isArray(targetIds) ? targetIds : targetIds ? [targetIds] : [];
      if (ids.length === 0) {
        throw new Error('Select at least one mesh, material, or piece to extract.');
      }

      const fullRecIds = new Set<string>();
      const shellTrisByRec = new Map<string, Set<number>>();
      const labels: string[] = [];

      for (const id of ids) {
        const desc = this.describeTarget(id);
        if (desc) labels.push(desc.label);
        const resolved = this.resolveTarget(id);
        for (const { record, shellIndex } of resolved) {
          if (shellIndex === null) {
            fullRecIds.add(record.id);
          } else {
            const decomp = this.ensureDecomposition(record);
            const shell = decomp.shells[shellIndex];
            if (!shell) continue;
            let triSet = shellTrisByRec.get(record.id);
            if (!triSet) {
              triSet = new Set<number>();
              shellTrisByRec.set(record.id, triSet);
            }
            for (let i = 0; i < shell.triangleIndices.length; i++) {
              triSet.add(shell.triangleIndices[i]);
            }
          }
        }
      }

      const specs: PrimitiveKeepSpec[] = [];
      for (const rec of this.records) {
        if (fullRecIds.has(rec.id)) {
          specs.push({
            meshIndex: rec.gltfRef.meshIndex,
            primitiveIndex: rec.gltfRef.primitiveIndex,
          });
        } else if (shellTrisByRec.has(rec.id)) {
          const kept = Array.from(shellTrisByRec.get(rec.id)!).sort((a, b) => a - b);
          if (kept.length > 0) {
            specs.push({
              meshIndex: rec.gltfRef.meshIndex,
              primitiveIndex: rec.gltfRef.primitiveIndex,
              keptTriangleIndices: kept,
            });
          }
        }
      }

      if (specs.length === 0) {
        throw new Error('Selected wardrobe target was not found.');
      }

      const itemLabel =
        labels.length === 1
          ? labels[0]
          : labels.length === 2
            ? `${labels[0]}_${labels[1]}`
            : `selection_${labels.length}`;
      return { specs, itemLabel };
    }

    // scope === 'visible'
    const specs: PrimitiveKeepSpec[] = [];
    for (const rec of this.records) {
      if (rec.decomposition && rec.shellVisible.length > 1) {
        const allVis = rec.shellVisible.every(Boolean);
        const anyVis = rec.shellVisible.some(Boolean);
        if (!anyVis) continue;
        if (allVis) {
          specs.push({
            meshIndex: rec.gltfRef.meshIndex,
            primitiveIndex: rec.gltfRef.primitiveIndex,
          });
        } else {
          const keptTris: number[] = [];
          for (let s = 0; s < rec.decomposition.shells.length; s++) {
            if (!rec.shellVisible[s]) continue;
            const tris = rec.decomposition.shells[s].triangleIndices;
            for (let i = 0; i < tris.length; i++) keptTris.push(tris[i]);
          }
          keptTris.sort((a, b) => a - b);
          if (keptTris.length > 0) {
            specs.push({
              meshIndex: rec.gltfRef.meshIndex,
              primitiveIndex: rec.gltfRef.primitiveIndex,
              keptTriangleIndices: keptTris,
            });
          }
        }
      } else if (rec.visible) {
        specs.push({
          meshIndex: rec.gltfRef.meshIndex,
          primitiveIndex: rec.gltfRef.primitiveIndex,
        });
      }
    }
    return { specs };
  }

  // -------------------------------------------------------------------------
  // Highlight Overlays (hover + persistent selection, shares SkinnedMesh rig)
  // -------------------------------------------------------------------------

  private disposeOverlayList(list: OverlayInstance[]): void {
    for (const inst of list) {
      inst.mesh.parent?.remove(inst.mesh);
      if (inst.ownedGeo) inst.ownedGeo.dispose();
    }
    list.length = 0;
  }

  private clearAllOverlays(): void {
    this.disposeOverlayList(this.hoverOverlays);
    this.disposeOverlayList(this.selectOverlays);
  }

  public clearHighlight(): void {
    this.hoveredTargetIds = [];
    this.disposeOverlayList(this.hoverOverlays);
  }

  public setHoveredItem(itemId: string | null): void {
    this.setHoveredTargets(itemId ? [itemId] : []);
  }

  public setHoveredTargets(ids: string[]): void {
    if (
      ids.length === this.hoveredTargetIds.length &&
      ids.every((id, i) => id === this.hoveredTargetIds[i])
    ) {
      return;
    }
    this.hoveredTargetIds = [...ids];
    this.disposeOverlayList(this.hoverOverlays);
    this.buildOverlaysForTargets(ids, this.hoverMaterial, 26, this.hoverOverlays);
  }

  public setSelectedTargets(ids: string[]): void {
    if (
      ids.length === this.selectedTargetIds.length &&
      ids.every((id, i) => id === this.selectedTargetIds[i])
    ) {
      return;
    }
    this.selectedTargetIds = [...ids];
    this.disposeOverlayList(this.selectOverlays);
    this.buildOverlaysForTargets(ids, this.selectMaterial, 24, this.selectOverlays);
  }

  private rebuildOverlays(): void {
    this.disposeOverlayList(this.hoverOverlays);
    this.disposeOverlayList(this.selectOverlays);
    this.buildOverlaysForTargets(this.selectedTargetIds, this.selectMaterial, 24, this.selectOverlays);
    this.buildOverlaysForTargets(this.hoveredTargetIds, this.hoverMaterial, 26, this.hoverOverlays);
  }

  private buildOverlaysForTargets(
    ids: string[],
    material: THREE.MeshBasicMaterial,
    renderOrder: number,
    out: OverlayInstance[],
  ): void {
    if (!this.vrm || ids.length === 0) return;

    const seen = new Set<string>();
    for (const id of ids) {
      const resolved = this.resolveTarget(id);
      for (const { record, shellIndex } of resolved) {
        const dedupeKey = `${record.id}:${shellIndex ?? 'all'}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);

        if (!record.mesh.visible) continue;
        if (shellIndex !== null && record.shellVisible[shellIndex] === false) continue;
        const parent = record.mesh.parent;
        if (!parent) continue;

        let overlayGeo: THREE.BufferGeometry = record.mesh.geometry;
        let ownedGeo: THREE.BufferGeometry | null = null;

        if (shellIndex !== null) {
          const decomp = this.ensureDecomposition(record);
          const shell = decomp.shells[shellIndex];
          if (!shell) continue;

          const shellGeo = new THREE.BufferGeometry();
          for (const [attrName, attr] of Object.entries(record.mesh.geometry.attributes)) {
            shellGeo.setAttribute(attrName, attr);
          }
          shellGeo.morphAttributes = record.mesh.geometry.morphAttributes;
          shellGeo.morphTargetsRelative = record.mesh.geometry.morphTargetsRelative;

          const origIdx = record.originalIndex?.array as ArrayLike<number> | undefined;
          const posCount = record.mesh.geometry.attributes.position?.count ?? 0;
          const idxArr =
            posCount > 65535
              ? new Uint32Array(shell.triangleCount * 3)
              : new Uint16Array(shell.triangleCount * 3);
          for (let i = 0; i < shell.triangleCount; i++) {
            const t = shell.triangleIndices[i];
            const dst = i * 3;
            if (origIdx) {
              idxArr[dst] = origIdx[t * 3];
              idxArr[dst + 1] = origIdx[t * 3 + 1];
              idxArr[dst + 2] = origIdx[t * 3 + 2];
            } else {
              idxArr[dst] = t * 3;
              idxArr[dst + 1] = t * 3 + 1;
              idxArr[dst + 2] = t * 3 + 2;
            }
          }
          shellGeo.setIndex(new THREE.BufferAttribute(idxArr, 1));
          overlayGeo = shellGeo;
          ownedGeo = shellGeo;
        }

        const src = record.mesh;
        let overlay: THREE.Mesh;
        if ((src as THREE.SkinnedMesh).isSkinnedMesh && (src as THREE.SkinnedMesh).skeleton) {
          const srcSkinned = src as THREE.SkinnedMesh;
          const skinnedOverlay = new THREE.SkinnedMesh(overlayGeo, material);
          skinnedOverlay.bind(srcSkinned.skeleton, srcSkinned.bindMatrix);
          skinnedOverlay.morphTargetInfluences = srcSkinned.morphTargetInfluences;
          skinnedOverlay.morphTargetDictionary = srcSkinned.morphTargetDictionary;
          overlay = skinnedOverlay;
        } else {
          const rigidOverlay = new THREE.Mesh(overlayGeo, material);
          rigidOverlay.morphTargetInfluences = src.morphTargetInfluences;
          rigidOverlay.morphTargetDictionary = src.morphTargetDictionary;
          overlay = rigidOverlay;
        }

        overlay.name = '__WardrobeHighlight';
        overlay.userData.__wardrobeHighlight = true;
        overlay.castShadow = false;
        overlay.receiveShadow = false;
        overlay.frustumCulled = false;
        overlay.renderOrder = renderOrder;
        overlay.position.copy(src.position);
        overlay.quaternion.copy(src.quaternion);
        overlay.scale.copy(src.scale);

        parent.add(overlay);
        out.push({ mesh: overlay, target: src, ownedGeo });
      }
    }
  }

  public syncHighlightTransform(): void {
    const syncList = (list: OverlayInstance[]) => {
      for (const inst of list) {
        inst.mesh.position.copy(inst.target.position);
        inst.mesh.quaternion.copy(inst.target.quaternion);
        inst.mesh.scale.copy(inst.target.scale);
        if (inst.target.morphTargetInfluences) {
          inst.mesh.morphTargetInfluences = inst.target.morphTargetInfluences;
        }
      }
    };
    syncList(this.selectOverlays);
    syncList(this.hoverOverlays);
  }

  // -------------------------------------------------------------------------
  // 3-Level 3D Viewport Raycast Pick ('mesh' | 'material' | 'piece')
  // -------------------------------------------------------------------------

  public pickAtNdc(
    ndcX: number,
    ndcY: number,
    camera: THREE.Camera,
    level: WardrobePickLevel = 'mesh',
  ): WardrobePickedTarget | null {
    if (!this.vrm || this.records.length === 0) return null;

    const visibleMeshes: THREE.Object3D[] = [];
    for (const rec of this.records) {
      if (rec.mesh.visible) visibleMeshes.push(rec.mesh);
    }
    if (visibleMeshes.length === 0) return null;

    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
    const hits = raycaster.intersectObjects(visibleMeshes, false);

    for (const hit of hits) {
      const rec = this.meshToRecord.get(hit.object as THREE.Mesh);
      if (!rec) continue;

      if (level === 'piece') {
        const decomp = this.ensureDecomposition(rec);
        if (decomp.shells.length > 1 && typeof hit.faceIndex === 'number') {
          const origTri = rec.filteredTriToOriginalTri
            ? rec.filteredTriToOriginalTri[hit.faceIndex]
            : hit.faceIndex;
          const shellIdx =
            origTri !== undefined && origTri < decomp.triangleToShell.length
              ? decomp.triangleToShell[origTri]
              : -1;
          if (shellIdx >= 0 && shellIdx < decomp.shells.length) {
            return this.describeTarget(`${rec.id}::piece_${shellIdx}`);
          }
        }
        return this.describeTarget(rec.id);
      }

      if (level === 'material') {
        return this.describeTarget(rec.id);
      }

      // level === 'mesh': return parent Mesh Object group if multi-material (e.g. Crocs), else primitive
      const group = this.groupById.get(rec.groupId);
      if (group && group.records.length > 1 && !group.autoExpand) {
        return this.describeTarget(group.id);
      }
      return this.describeTarget(rec.id);
    }

    return null;
  }

  // -------------------------------------------------------------------------
  // World-space bounding box for Camera Focus (supports multi-target & skinned meshes)
  // -------------------------------------------------------------------------

  public computeTargetsWorldBounds(targetIds: string[]): THREE.Box3 | null {
    if (!this.vrm || targetIds.length === 0) return null;

    this.vrm.scene.updateMatrixWorld(true);
    const box = new THREE.Box3();
    const v = new THREE.Vector3();

    for (const id of targetIds) {
      const resolved = this.resolveTarget(id);
      for (const { record, shellIndex } of resolved) {
        const mesh = record.mesh;
        const pos = mesh.geometry.attributes.position as THREE.BufferAttribute | undefined;
        if (!pos) continue;

        const isSkinned = Boolean(
          (mesh as THREE.SkinnedMesh).isSkinnedMesh && (mesh as THREE.SkinnedMesh).skeleton,
        );
        const skinned = mesh as THREE.SkinnedMesh;

        let vertexIndices: number[] | null = null;
        if (shellIndex !== null) {
          const decomp = this.ensureDecomposition(record);
          const shell = decomp.shells[shellIndex];
          if (shell) {
            const origIdx = record.originalIndex?.array as ArrayLike<number> | undefined;
            const set = new Set<number>();
            const step = Math.max(1, Math.floor(shell.triangleCount / 600));
            for (let i = 0; i < shell.triangleCount; i += step) {
              const t = shell.triangleIndices[i];
              if (origIdx) {
                set.add(origIdx[t * 3]);
                set.add(origIdx[t * 3 + 1]);
                set.add(origIdx[t * 3 + 2]);
              } else {
                set.add(t * 3);
                set.add(t * 3 + 1);
                set.add(t * 3 + 2);
              }
            }
            vertexIndices = Array.from(set);
          }
        }

        if (vertexIndices) {
          for (const vi of vertexIndices) {
            if (vi >= pos.count) continue;
            v.fromBufferAttribute(pos, vi);
            if (isSkinned) skinned.applyBoneTransform(vi, v);
            v.applyMatrix4(mesh.matrixWorld);
            box.expandByPoint(v);
          }
        } else {
          const step = Math.max(1, Math.floor(pos.count / 1200));
          for (let vi = 0; vi < pos.count; vi += step) {
            v.fromBufferAttribute(pos, vi);
            if (isSkinned) skinned.applyBoneTransform(vi, v);
            v.applyMatrix4(mesh.matrixWorld);
            box.expandByPoint(v);
          }
        }
      }
    }

    return box.isEmpty() ? null : box;
  }

  public computeItemWorldBounds(itemId: string): THREE.Box3 | null {
    return this.computeTargetsWorldBounds([itemId]);
  }

  public dispose(): void {
    this.clearAllOverlays();
    this.hoverMaterial.dispose();
    this.selectMaterial.dispose();
    this.records.length = 0;
    this.recordById.clear();
    this.meshToRecord.clear();
    this.groups.length = 0;
    this.groupById.clear();
    this.undoStack.length = 0;
    this.vrm = null;
  }
}
