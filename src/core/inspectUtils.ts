import type { DisplayUnit, InspectSettings, ModelWeightWarning } from './types';

export interface CanonicalBoneMarkerDef {
  id: number;
  bone: string;
  shortLabel: string;
  /** Whether to draw this marker by default on the 2D viewport/screenshot overlay. */
  overlayDefault: boolean;
}

/**
 * Canonical 1-based bone marker registry shared between `scene_get_pose`,
 * the live 2D viewport overlay, `viewport_screenshot`, and the Animation panel
 * Pose Telemetry card.
 */
export const CANONICAL_BONE_MARKERS: readonly CanonicalBoneMarkerDef[] = [
  { id: 1, bone: 'hips', shortLabel: 'Hips', overlayDefault: true },
  { id: 2, bone: 'spine', shortLabel: 'Spine', overlayDefault: false },
  { id: 3, bone: 'chest', shortLabel: 'Chest', overlayDefault: true },
  { id: 4, bone: 'neck', shortLabel: 'Neck', overlayDefault: false },
  { id: 5, bone: 'head', shortLabel: 'Head', overlayDefault: true },
  { id: 6, bone: 'leftShoulder', shortLabel: 'L.Shldr', overlayDefault: false },
  { id: 7, bone: 'leftUpperArm', shortLabel: 'L.Arm', overlayDefault: true },
  { id: 8, bone: 'leftLowerArm', shortLabel: 'L.Elbow', overlayDefault: true },
  { id: 9, bone: 'leftHand', shortLabel: 'L.Hand', overlayDefault: true },
  { id: 10, bone: 'rightShoulder', shortLabel: 'R.Shldr', overlayDefault: false },
  { id: 11, bone: 'rightUpperArm', shortLabel: 'R.Arm', overlayDefault: true },
  { id: 12, bone: 'rightLowerArm', shortLabel: 'R.Elbow', overlayDefault: true },
  { id: 13, bone: 'rightHand', shortLabel: 'R.Hand', overlayDefault: true },
  { id: 14, bone: 'leftUpperLeg', shortLabel: 'L.Hip', overlayDefault: true },
  { id: 15, bone: 'leftLowerLeg', shortLabel: 'L.Knee', overlayDefault: true },
  { id: 16, bone: 'leftFoot', shortLabel: 'L.Foot', overlayDefault: true },
  { id: 17, bone: 'leftToes', shortLabel: 'L.Toes', overlayDefault: true },
  { id: 18, bone: 'rightUpperLeg', shortLabel: 'R.Hip', overlayDefault: true },
  { id: 19, bone: 'rightLowerLeg', shortLabel: 'R.Knee', overlayDefault: true },
  { id: 20, bone: 'rightFoot', shortLabel: 'R.Foot', overlayDefault: true },
  { id: 21, bone: 'rightToes', shortLabel: 'R.Toes', overlayDefault: true },
  { id: 22, bone: 'leftMiddleDistal', shortLabel: 'L.Tip', overlayDefault: false },
  { id: 23, bone: 'rightMiddleDistal', shortLabel: 'R.Tip', overlayDefault: false },
  { id: 24, bone: 'upperChest', shortLabel: 'U.Chest', overlayDefault: false },
  { id: 25, bone: 'leftEye', shortLabel: 'L.Eye', overlayDefault: false },
  { id: 26, bone: 'rightEye', shortLabel: 'R.Eye', overlayDefault: false },
  { id: 27, bone: 'jaw', shortLabel: 'Jaw', overlayDefault: false },
] as const;

export const BONE_MARKER_BY_NAME: ReadonlyMap<string, CanonicalBoneMarkerDef> = new Map(
  CANONICAL_BONE_MARKERS.map((entry) => [entry.bone, entry]),
);

export const BONE_MARKER_BY_ID: ReadonlyMap<number, CanonicalBoneMarkerDef> = new Map(
  CANONICAL_BONE_MARKERS.map((entry) => [entry.id, entry]),
);

export function getBoneMarkerId(boneName: string): number | undefined {
  return BONE_MARKER_BY_NAME.get(boneName)?.id;
}

export function getBoneMarkerDef(boneName: string): CanonicalBoneMarkerDef | undefined {
  return BONE_MARKER_BY_NAME.get(boneName);
}

export const DEFAULT_INSPECT_SETTINGS: InspectSettings = {
  canvasMode: 'studio',
  studioColor: '#6d8094',
  studioGloss: 0.78,
  showGrid: true,
  gridSizeM: 8,
  unit: 'm',
  showBoneMarkers: true,
  showHeightRuler: true,
  showMeasurements: true,
  showHud: true,
  wireframe: false,
};

export function formatLength(
  meters: number,
  unit: DisplayUnit,
  options?: { signed?: boolean; decimals?: number },
): string {
  if (!Number.isFinite(meters)) return '—';
  const sign = options?.signed ? (meters >= 0 ? '+' : '−') : meters < 0 ? '−' : '';
  const abs = Math.abs(meters);
  if (unit === 'mm') {
    const mm = abs * 1000;
    const dec = options?.decimals ?? 0;
    return `${sign}${mm.toFixed(dec)} mm`;
  }
  if (unit === 'cm') {
    const cm = abs * 100;
    const dec = options?.decimals ?? (cm >= 100 ? 0 : 1);
    return `${sign}${cm.toFixed(dec)} cm`;
  }
  const dec = options?.decimals ?? 2;
  return `${sign}${abs.toFixed(dec)} m`;
}

/**
 * Picks a clean human-readable scale bar length (1-2-5 sequence in meters)
 * whose on-screen width stays close to `targetPx`.
 */
export function chooseScaleBarLength(
  metersPerPixel: number,
  unit: DisplayUnit,
  targetPx = 96,
): { meters: number; pixels: number; label: string } {
  const safeMpp = Number.isFinite(metersPerPixel) && metersPerPixel > 1e-6 ? metersPerPixel : 0.002;
  const rawMeters = safeMpp * targetPx;
  const steps = [0.01, 0.02, 0.05, 0.1, 0.2, 0.25, 0.5, 1.0, 2.0, 5.0];
  let best = steps[0];
  let bestErr = Infinity;
  for (const s of steps) {
    const err = Math.abs(Math.log(s / rawMeters));
    if (err < bestErr) {
      bestErr = err;
      best = s;
    }
  }
  const pixels = Math.max(24, Math.round(best / safeMpp));
  let label: string;
  if (unit === 'mm') {
    label = `${Math.round(best * 1000)} mm`;
  } else if (unit === 'cm') {
    label = `${Math.round(best * 100)} cm`;
  } else {
    label = best < 1 ? `${Math.round(best * 100)} cm` : `${best.toFixed(best % 1 === 0 ? 0 : 1)} m`;
  }
  return { meters: best, pixels, label };
}

/**
 * Evaluates decoded texture footprint, triangle count, and draw calls to flag
 * heavy VRM models that may cause slow rendering or mobile OOM.
 */
export function assessModelWeight(model: {
  sizeBytes?: number;
  textureMemoryBytes?: number;
  triangleCount?: number;
  drawCalls?: number;
}): ModelWeightWarning | null {
  const texBytes = model.textureMemoryBytes ?? 0;
  const fileBytes = model.sizeBytes ?? 0;
  const tris = model.triangleCount ?? 0;
  const draws = model.drawCalls ?? 0;

  const texMb = texBytes / (1024 * 1024);
  const fileMb = fileBytes / (1024 * 1024);

  const reasons: string[] = [];
  let severity: 'amber' | 'red' | null = null;

  const escalate = (next: 'amber' | 'red') => {
    if (severity === 'red') return;
    severity = next;
  };

  if (texMb >= 200) {
    escalate('red');
    reasons.push(
      fileMb > 0.5
        ? `${texMb.toFixed(1)} MB decoded textures (inside ${fileMb.toFixed(1)} MB file)`
        : `${texMb.toFixed(1)} MB decoded textures`,
    );
  } else if (texMb >= 100 || (texMb >= 64 && fileMb > 0 && texMb / fileMb >= 6)) {
    escalate('amber');
    reasons.push(
      fileMb > 0.5
        ? `${texMb.toFixed(1)} MB decoded textures (inside ${fileMb.toFixed(1)} MB file)`
        : `${texMb.toFixed(1)} MB decoded textures`,
    );
  }

  if (tris >= 150_000) {
    escalate('red');
    reasons.push(`${(tris / 1000).toFixed(0)}k triangles`);
  } else if (tris >= 80_000) {
    escalate('amber');
    reasons.push(`${(tris / 1000).toFixed(0)}k triangles`);
  }

  if (draws >= 100) {
    escalate('red');
    reasons.push(`${draws} draw calls`);
  } else if (draws >= 50) {
    escalate('amber');
    reasons.push(`${draws} draw calls`);
  }

  if (!severity || reasons.length === 0) return null;

  let headline = 'Heavy model';
  if (texMb >= 100) {
    headline = `Heavy textures · ${texMb.toFixed(0)} MB`;
  } else if (tris >= 80_000) {
    headline = `High poly · ${(tris / 1000).toFixed(0)}k tris`;
  } else if (draws >= 50) {
    headline = `High draw calls · ${draws}`;
  }

  return {
    severity,
    headline,
    reasons,
  };
}

/**
 * Masks the secret session segment of a Cloud MCP URL (`.../mcp/<sessionId>`)
 * so screen shares and screenshots never expose the live credential.
 */
export function maskMcpUrl(url: string): string {
  if (!url) return '';
  const match = url.match(/^(https?:\/\/[^/]+\/mcp\/)([^/?#]+)(.*)$/i);
  if (!match) {
    if (url.length <= 14) return '••••••••••••';
    return `${url.slice(0, 12)}••••••••••••`;
  }
  const [, prefix, token, suffix] = match;
  const tail = token.length >= 6 ? token.slice(-4) : '';
  return `${prefix}••••••••••••${tail ? tail : ''}${suffix}`;
}
