import * as THREE from 'three';
import {
  CANONICAL_BONE_MARKERS,
  chooseScaleBarLength,
  formatLength,
  type CameraPreset,
  type CameraProjection,
  type DisplayUnit,
  type PoseTelemetry,
  type ScreenshotPass,
} from '../core';
import type { HeightRulerState } from './inspectSceneHelpers';

export interface InspectOverlayRenderParams {
  ctx: CanvasRenderingContext2D;
  /** Target drawing rectangle inside `ctx` (allows split-view right-pane rendering cleanly). */
  rect: { x: number; y: number; width: number; height: number };
  /** Optional unobstructed live-viewport inset (px) used to keep floating tags clear of glass chrome. */
  safeInset?: { left: number; right: number; top: number; bottom: number };
  /** Logical scale multiplier (1 for live CSS canvas; screenshot scale factor when compositing). */
  fontScale?: number;
  camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  target: THREE.Vector3;
  pose: PoseTelemetry | null;
  avatarBounds?: {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    minZ: number;
    maxZ: number;
  } | null;
  heightRuler: HeightRulerState | null;
  originTips: {
    origin: THREE.Vector3;
    x: THREE.Vector3;
    y: THREE.Vector3;
    z: THREE.Vector3;
  } | null;
  unit: DisplayUnit;
  showOriginLabels: boolean;
  showHeightRulerLabels: boolean;
  showBoneMarkers: boolean;
  showMeasurements: boolean;
  showHud: boolean;
  hudMeta: {
    preset: CameraPreset | 'custom';
    projection: CameraProjection;
    pass: ScreenshotPass;
    modelName: string | null;
    frame: number;
    timeSec: number;
    clipName: string | null;
  };
}

// Single unified label style: dark box, off-white text, thin light outline
const UNIFIED_LABEL = {
  bg: 'rgba(20, 24, 30, 0.90)',
  fg: '#F1F5F9',
  border: 'rgba(226, 232, 240, 0.42)',
} as const;

// Amber (#FFB547) is reserved exclusively for the merged EYE / MOUTH tag next to the ruler
const AMBER_EYE_MOUTH_TAG = {
  bg: '#FFB547',
  fg: '#14181E',
  border: '#FFE0AE',
} as const;

const FOOT_MARKER_IDS = new Set([16, 17, 20, 21]);

const _proj = new THREE.Vector3();
const _viewPos = new THREE.Vector3();
const _worldA = new THREE.Vector3();
const _worldB = new THREE.Vector3();

function projectToRect(
  worldPos: THREE.Vector3,
  camera: THREE.Camera,
  rect: { x: number; y: number; width: number; height: number },
): { x: number; y: number; visible: boolean } {
  _proj.copy(worldPos).project(camera);
  const visible = _proj.z >= -1.05 && _proj.z <= 1.05;
  const x = rect.x + (_proj.x * 0.5 + 0.5) * rect.width;
  const y = rect.y + (-_proj.y * 0.5 + 0.5) * rect.height;
  return { x, y, visible };
}

function getCameraViewDepth(worldPos: THREE.Vector3, camera: THREE.Camera): number {
  _viewPos.copy(worldPos).applyMatrix4(camera.matrixWorldInverse);
  return -_viewPos.z;
}

/**
 * Computes meters-per-pixel at the camera's look-at target depth plane so the
 * HUD scale bar is geometrically accurate for both perspective and orthographic views.
 */
export function computeMetersPerPixel(
  camera: THREE.PerspectiveCamera | THREE.OrthographicCamera,
  target: THREE.Vector3,
  viewportHeightPx: number,
): number {
  const safeH = Math.max(viewportHeightPx, 1);
  if ((camera as THREE.OrthographicCamera).isOrthographicCamera) {
    const ortho = camera as THREE.OrthographicCamera;
    const worldHeight = (ortho.top - ortho.bottom) / Math.max(ortho.zoom, 0.001);
    return Math.abs(worldHeight) / safeH;
  }
  const persp = camera as THREE.PerspectiveCamera;
  const dist = Math.max(persp.position.distanceTo(target), 0.05);
  const vFovRad = THREE.MathUtils.degToRad(persp.fov);
  const worldHeight = 2 * dist * Math.tan(vFovRad * 0.5);
  return worldHeight / safeH;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

interface ScreenBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

function rectIntersectionArea(a: ScreenBox, b: ScreenBox): number {
  const xOverlap = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  if (xOverlap <= 0) return 0;
  const yOverlap = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return xOverlap * yOverlap;
}

function measureLabelBoxLines(
  ctx: CanvasRenderingContext2D,
  lines: readonly string[],
  opts: {
    fontSize: number;
    padX?: number;
    padY?: number;
    lineGap?: number;
  },
): { w: number; h: number; lineH: number; padX: number; padY: number; lineGap: number } {
  ctx.save();
  ctx.font = `700 ${opts.fontSize}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
  let maxTextW = 0;
  for (const line of lines) {
    maxTextW = Math.max(maxTextW, ctx.measureText(line).width);
  }
  ctx.restore();

  const padX = opts.padX ?? Math.round(opts.fontSize * 0.5);
  const padY = opts.padY ?? Math.round(opts.fontSize * 0.28);
  const lineH = Math.ceil(opts.fontSize * 1.18);
  const lineGap = opts.lineGap ?? Math.round(opts.fontSize * 0.22);
  const w = Math.ceil(maxTextW) + padX * 2;
  const h = lines.length * lineH + Math.max(0, lines.length - 1) * lineGap + padY * 2;
  return { w, h, lineH, padX, padY, lineGap };
}

function drawLabelBoxLines(
  ctx: CanvasRenderingContext2D,
  lines: readonly string[],
  bx: number,
  by: number,
  dims: { w: number; h: number; lineH: number; padX: number; padY: number; lineGap: number },
  opts: {
    fontSize: number;
    bg?: string;
    fg?: string;
    border?: string;
  },
): ScreenBox {
  ctx.save();
  ctx.font = `700 ${opts.fontSize}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  drawRoundedRect(ctx, bx - 1, by - 1, dims.w + 2, dims.h + 2, 5);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
  ctx.fill();

  drawRoundedRect(ctx, bx, by, dims.w, dims.h, 4);
  ctx.fillStyle = opts.bg ?? UNIFIED_LABEL.bg;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = opts.border ?? UNIFIED_LABEL.border;
  ctx.stroke();

  ctx.fillStyle = opts.fg ?? UNIFIED_LABEL.fg;
  for (let i = 0; i < lines.length; i++) {
    const cy = by + dims.padY + i * (dims.lineH + dims.lineGap) + dims.lineH * 0.5 + 0.5;
    ctx.fillText(lines[i], bx + dims.padX, cy);
  }
  ctx.restore();

  return { x: bx, y: by, w: dims.w, h: dims.h };
}

function drawLabelBox(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  cy: number,
  opts: {
    fontSize: number;
    bg?: string;
    fg?: string;
    border?: string;
    align?: 'center' | 'left' | 'right';
    padX?: number;
    padY?: number;
    clampRect?: { x: number; y: number; width: number; height: number; margin?: number };
  },
): ScreenBox {
  ctx.save();
  ctx.font = `700 ${opts.fontSize}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
  ctx.textBaseline = 'middle';
  const metrics = ctx.measureText(text);
  const padX = opts.padX ?? Math.round(opts.fontSize * 0.48);
  const padY = opts.padY ?? Math.round(opts.fontSize * 0.24);
  const boxW = Math.ceil(metrics.width) + padX * 2;
  const boxH = Math.ceil(opts.fontSize * 1.18) + padY * 2;

  let bx = cx - boxW * 0.5;
  if (opts.align === 'left') bx = cx;
  else if (opts.align === 'right') bx = cx - boxW;
  let by = cy - boxH * 0.5;

  if (opts.clampRect) {
    const m = opts.clampRect.margin ?? 8;
    const minX = opts.clampRect.x + m;
    const maxX = opts.clampRect.x + opts.clampRect.width - m - boxW;
    const minY = opts.clampRect.y + m;
    const maxY = opts.clampRect.y + opts.clampRect.height - m - boxH;
    bx = Math.max(minX, Math.min(maxX, bx));
    by = Math.max(minY, Math.min(maxY, by));
  }

  // Subtle dark outer halo so labels separate cleanly over bright clothes
  drawRoundedRect(ctx, bx - 1, by - 1, boxW + 2, boxH + 2, 5);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
  ctx.fill();

  drawRoundedRect(ctx, bx, by, boxW, boxH, 4);
  ctx.fillStyle = opts.bg ?? UNIFIED_LABEL.bg;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = opts.border ?? UNIFIED_LABEL.border;
  ctx.stroke();

  ctx.fillStyle = opts.fg ?? UNIFIED_LABEL.fg;
  ctx.textAlign = 'center';
  ctx.fillText(text, bx + boxW * 0.5, by + boxH * 0.5 + 0.5);
  ctx.restore();

  return { x: bx, y: by, w: boxW, h: boxH };
}

/**
 * Renders the 2D inspection overlay with one unified label style (dark box, off-white
 * text, thin light outline), a single merged amber (#FFB547) EYE/MOUTH tag next to
 * the teal height ruler, far-edge R->M / L->M distance tags (leaving arms and chest
 * unobstructed), depth-faded ~20px bone markers, and the baked-in screenshot HUD.
 */
export function drawInspectOverlay2D(params: InspectOverlayRenderParams): void {
  const {
    ctx,
    rect,
    camera,
    target,
    pose,
    avatarBounds,
    heightRuler,
    originTips,
    unit,
    showOriginLabels,
    showHeightRulerLabels,
    showBoneMarkers,
    showMeasurements,
    showHud,
    hudMeta,
  } = params;

  if (rect.width < 16 || rect.height < 16) return;
  const scale = params.fontScale ?? 1;
  const inset = params.safeInset;
  const safeLeft = inset ? Math.max(0, Math.min(rect.width * 0.45, inset.left)) : 0;
  const safeRight = inset ? Math.max(0, Math.min(rect.width * 0.55, inset.right)) : 0;
  const safeTop = inset ? Math.max(0, Math.min(rect.height * 0.35, inset.top)) : 0;
  const safeBottom = inset ? Math.max(0, Math.min(rect.height * 0.45, inset.bottom)) : 0;
  const safeRect = {
    x: rect.x + safeLeft,
    y: rect.y + safeTop,
    width: Math.max(32, rect.width - safeLeft - safeRight),
    height: Math.max(32, rect.height - safeTop - safeBottom),
  };

  // Compute screen-space keep-out box for the avatar so floating tags never obscure the model
  let avatarScreenRect: ScreenBox | null = null;
  let avatarCenterScreenX = rect.x + rect.width * 0.5;
  {
    let minSX = Infinity;
    let maxSX = -Infinity;
    let minSY = Infinity;
    let maxSY = -Infinity;
    const addWorldPt = (wx: number, wy: number, wz: number) => {
      _worldA.set(wx, wy, wz);
      const p = projectToRect(_worldA, camera, rect);
      if (!p.visible) return;
      minSX = Math.min(minSX, p.x);
      maxSX = Math.max(maxSX, p.x);
      minSY = Math.min(minSY, p.y);
      maxSY = Math.max(maxSY, p.y);
    };

    if (avatarBounds) {
      const xs = [avatarBounds.minX, avatarBounds.maxX];
      const ys = [avatarBounds.minY, avatarBounds.maxY];
      const zs = [avatarBounds.minZ, avatarBounds.maxZ];
      for (const x of xs) {
        for (const y of ys) {
          for (const z of zs) {
            addWorldPt(x, y, z);
          }
        }
      }
      _worldA.set(
        (avatarBounds.minX + avatarBounds.maxX) * 0.5,
        (avatarBounds.minY + avatarBounds.maxY) * 0.5,
        (avatarBounds.minZ + avatarBounds.maxZ) * 0.5,
      );
      const centerP = projectToRect(_worldA, camera, rect);
      if (centerP.visible) avatarCenterScreenX = centerP.x;
    } else if (pose) {
      for (const b of Object.values(pose.bones)) {
        if (!b) continue;
        addWorldPt(b.position.x, b.position.y, b.position.z);
      }
      const hips = pose.bones.hips ?? pose.bones.head;
      if (hips) {
        _worldA.set(hips.position.x, hips.position.y, hips.position.z);
        const cp = projectToRect(_worldA, camera, rect);
        if (cp.visible) avatarCenterScreenX = cp.x;
      }
    }

    if (Number.isFinite(minSX) && Number.isFinite(maxSX)) {
      const pad = Math.round(8 * scale);
      avatarScreenRect = {
        x: minSX - pad,
        y: minSY - pad,
        w: Math.max(16, maxSX - minSX + pad * 2),
        h: Math.max(16, maxSY - minSY + pad * 2),
      };
    }
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.width, rect.height);
  ctx.clip();

  // 1. Long Axis X / Y / Z Labels (unified dark box, off-white text, thin light outline)
  if (showOriginLabels && originTips) {
    const labelSize = Math.max(10.5, Math.round(11 * scale));
    const axes: Array<{ label: string; pos: THREE.Vector3 }> = [
      { label: 'X', pos: originTips.x },
      { label: 'Y', pos: originTips.y },
      { label: 'Z', pos: originTips.z },
    ];
    for (const axis of axes) {
      const p = projectToRect(axis.pos, camera, rect);
      if (!p.visible) continue;
      if (p.x < rect.x + 8 || p.x > rect.x + rect.width - 8) continue;
      if (p.y < rect.y + 8 || p.y > rect.y + rect.height - 8) continue;
      drawLabelBox(ctx, axis.label, p.x, p.y, {
        fontSize: labelSize,
        padX: Math.round(4.5 * scale),
        padY: Math.round(1.5 * scale),
      });
    }
  }

  const rulerTickBoxes: ScreenBox[] = [];
  const edgeLabelBoxes: ScreenBox[] = [];

  // 2. Vertical Teal Height Ruler Tick Labels (0, 0.5, 1.0, 1.5, 2.0)
  if (showHeightRulerLabels && heightRuler && heightRuler.visible) {
    const tickFont = Math.max(10.5, Math.round(11 * scale));
    const xPos = heightRuler.anchorX + 0.055;
    const zPos = heightRuler.anchorZ;

    // Thick tick labels at 0, 0.5, 1.0, 1.5, 2.0 (and any higher 0.5 m step)
    const halfSteps = Math.round(heightRuler.maxHeightM / 0.5);
    for (let i = 0; i <= halfSteps; i++) {
      const h = i * 0.5;
      _worldA.set(xPos, h, zPos);
      const p = projectToRect(_worldA, camera, rect);
      if (!p.visible) continue;
      if (p.y < rect.y + 10 || p.y > rect.y + rect.height - 10) continue;
      const text =
        unit === 'm'
          ? i === 0
            ? '0'
            : h.toFixed(1)
          : formatLength(h, unit, { decimals: 0 });
      // Keep top-right ruler ticks from drawing directly under the live Blender axis gizmo
      const inGizmoCorner =
        !showHud &&
        p.x > safeRect.x + safeRect.width - Math.round(118 * scale) &&
        p.y < safeRect.y + Math.round(114 * scale);
      if (inGizmoCorner) continue;
      const tickBox = drawLabelBox(ctx, text, p.x + 4 * scale, p.y, {
        fontSize: tickFont,
        align: 'left',
        padX: Math.round(4.5 * scale),
        padY: Math.round(1.5 * scale),
        clampRect: { ...safeRect, margin: 8 },
      });
      rulerTickBoxes.push(tickBox);
    }
  }

  // 3. In-Viewport Measurements: Far-Edge R->M and L->M tags (elbow/wrist level, clear of axis gizmo) + Floor Penetration Alerts
  if (showMeasurements && pose) {
    const measFont = Math.max(11.5, Math.round(11.5 * scale));
    const edgeMargin = Math.round(12 * scale);
    // Keep clean breathing room below the top-right Blender axis gizmo (~110px from top)
    const minEdgeY = safeRect.y + Math.max(Math.round(140 * scale), Math.round(safeRect.height * 0.36));
    const maxEdgeY = safeRect.y + safeRect.height - Math.round(88 * scale);

    if (pose.face) {
      _worldA.set(pose.face.mouth.x, pose.face.mouth.y, pose.face.mouth.z);
      const mouthPt = projectToRect(_worldA, camera, rect);

      if (mouthPt.visible) {
        // R->M sits at the far left edge; L->M sits at the far right edge, anchored at elbow/wrist level
        const edgeHands: Array<{
          side: 'R' | 'L';
          edge: 'left' | 'right';
          hand: typeof pose.hands.right;
          elbowBone: typeof pose.bones.rightLowerArm;
        }> = [
          { side: 'R', edge: 'left', hand: pose.hands.right, elbowBone: pose.bones.rightLowerArm },
          { side: 'L', edge: 'right', hand: pose.hands.left, elbowBone: pose.bones.leftLowerArm },
        ];

        for (const { side, edge, hand, elbowBone } of edgeHands) {
          if (!hand || !hand.toMouth) continue;
          _worldB.set(hand.wrist.x, hand.wrist.y, hand.wrist.z);
          const wristPt = projectToRect(_worldB, camera, rect);

          let targetY = wristPt.visible ? wristPt.y : rect.y + rect.height * 0.46;
          if (elbowBone) {
            _worldB.set(elbowBone.position.x, elbowBone.position.y, elbowBone.position.z);
            const elbowPt = projectToRect(_worldB, camera, rect);
            if (elbowPt.visible) {
              // Anchor at elbow/wrist level (midway between elbow and wrist, never higher than elbow)
              targetY = wristPt.visible ? (elbowPt.y + wristPt.y) * 0.5 + 10 * scale : elbowPt.y + 14 * scale;
            }
          }

          const labelY = Math.max(minEdgeY, Math.min(maxEdgeY, targetY));
          const leftToolbarClear = !showHud ? Math.round(74 * scale) : edgeMargin;
          const labelX =
            edge === 'left' ? safeRect.x + leftToolbarClear : safeRect.x + safeRect.width - edgeMargin;
          const distLabel = `${side}→M ${formatLength(hand.toMouth.palmDistanceM, unit)}`;

          const edgeBox = drawLabelBox(ctx, distLabel, labelX, labelY, {
            fontSize: measFont,
            align: edge,
            padX: Math.round(6 * scale),
            padY: Math.round(2.5 * scale),
          });
          edgeLabelBoxes.push(edgeBox);
        }
      }
    }

    const formatClearance = (clearanceM: number): string =>
      unit === 'm'
        ? `${Math.round(clearanceM * 1000)} mm`
        : formatLength(clearanceM, unit);

    const drawDropLine = (pos: { x: number; y: number; z: number }) => {
      _worldA.set(pos.x, pos.y, pos.z);
      _worldB.set(pos.x, 0, pos.z);
      const pt = projectToRect(_worldA, camera, rect);
      const floorPt = projectToRect(_worldB, camera, rect);
      if (!pt.visible) return null;

      ctx.save();
      ctx.lineWidth = 2 * scale;
      ctx.strokeStyle = '#EF4444';
      ctx.beginPath();
      ctx.moveTo(pt.x, pt.y);
      ctx.lineTo(floorPt.x, floorPt.y);
      ctx.stroke();
      ctx.restore();

      return { pt, floorPt };
    };

    // Feet floor penetration alerts: merge into centered "FEET <offset>" when within 2 mm,
    // otherwise split R.FOOT (offset left of right ankle) and L.FOOT (offset right of left ankle)
    const leftFootAlert =
      pose.feet.leftSoleClearanceM !== null &&
      pose.feet.leftSoleClearanceM < -0.002 &&
      pose.bones.leftFoot
        ? {
            pos: pose.bones.leftFoot.position,
            clearanceM: pose.feet.leftSoleClearanceM,
          }
        : null;
    const rightFootAlert =
      pose.feet.rightSoleClearanceM !== null &&
      pose.feet.rightSoleClearanceM < -0.002 &&
      pose.bones.rightFoot
        ? {
            pos: pose.bones.rightFoot.position,
            clearanceM: pose.feet.rightSoleClearanceM,
          }
        : null;

    const leftFootProj = leftFootAlert ? drawDropLine(leftFootAlert.pos) : null;
    const rightFootProj = rightFootAlert ? drawDropLine(rightFootAlert.pos) : null;

    if (
      leftFootAlert &&
      rightFootAlert &&
      leftFootProj &&
      rightFootProj &&
      Math.abs(leftFootAlert.clearanceM - rightFootAlert.clearanceM) <= 0.00201
    ) {
      const avgClearance = (leftFootAlert.clearanceM + rightFootAlert.clearanceM) * 0.5;
      const midX = (leftFootProj.pt.x + rightFootProj.pt.x) * 0.5;
      const baseY =
        Math.max(
          leftFootProj.pt.y,
          leftFootProj.floorPt.y,
          rightFootProj.pt.y,
          rightFootProj.floorPt.y,
        ) +
        20 * scale;
      drawLabelBox(ctx, `FEET ${formatClearance(avgClearance)}`, midX, baseY, {
        fontSize: measFont,
        align: 'center',
        padX: Math.round(6 * scale),
        padY: Math.round(2.5 * scale),
        clampRect: { ...safeRect, margin: 10 },
      });
    } else {
      const sideOffsetPx = Math.round(12 * scale);
      let rightBox: { x: number; y: number; w: number; h: number } | null = null;
      if (rightFootAlert && rightFootProj) {
        rightBox = drawLabelBox(
          ctx,
          `R.FOOT ${formatClearance(rightFootAlert.clearanceM)}`,
          rightFootProj.pt.x - sideOffsetPx,
          Math.max(rightFootProj.pt.y, rightFootProj.floorPt.y) + 20 * scale,
          {
            fontSize: measFont,
            align: 'right',
            padX: Math.round(6 * scale),
            padY: Math.round(2.5 * scale),
            clampRect: { ...safeRect, margin: 10 },
          },
        );
      }
      if (leftFootAlert && leftFootProj) {
        let leftY = Math.max(leftFootProj.pt.y, leftFootProj.floorPt.y) + 20 * scale;
        // Guard against overlap from rear camera angles where right ankle projects right of left ankle
        if (rightBox) {
          const leftAnchorX = leftFootProj.pt.x + sideOffsetPx;
          const approxOverlapX = leftAnchorX < rightBox.x + rightBox.w + 4 && leftAnchorX + rightBox.w > rightBox.x - 4;
          const approxOverlapY = Math.abs(leftY - (rightBox.y + rightBox.h * 0.5)) < rightBox.h + 4;
          if (approxOverlapX && approxOverlapY) {
            leftY = rightBox.y + rightBox.h + Math.round(14 * scale);
          }
        }
        drawLabelBox(
          ctx,
          `L.FOOT ${formatClearance(leftFootAlert.clearanceM)}`,
          leftFootProj.pt.x + sideOffsetPx,
          leftY,
          {
            fontSize: measFont,
            align: 'left',
            padX: Math.round(6 * scale),
            padY: Math.round(2.5 * scale),
            clampRect: { ...safeRect, margin: 10 },
          },
        );
      }
    }

    // Hand floor penetration alerts (unchanged)
    const handAlerts: Array<{
      label: string;
      pos: { x: number; y: number; z: number };
      clearanceM: number;
    }> = [];
    if (pose.hands.left) {
      const minY = Math.min(
        pose.hands.left.wrist.y,
        pose.hands.left.palmCenter.y,
        pose.hands.left.fingertips.y,
      );
      if (minY < -0.002) {
        handAlerts.push({
          label: 'L.HAND',
          pos: pose.hands.left.palmCenter,
          clearanceM: minY,
        });
      }
    }
    if (pose.hands.right) {
      const minY = Math.min(
        pose.hands.right.wrist.y,
        pose.hands.right.palmCenter.y,
        pose.hands.right.fingertips.y,
      );
      if (minY < -0.002) {
        handAlerts.push({
          label: 'R.HAND',
          pos: pose.hands.right.palmCenter,
          clearanceM: minY,
        });
      }
    }

    for (const alert of handAlerts) {
      const proj = drawDropLine(alert.pos);
      if (!proj) continue;
      drawLabelBox(
        ctx,
        `${alert.label} ${formatClearance(alert.clearanceM)}`,
        proj.pt.x,
        Math.max(proj.pt.y, proj.floorPt.y) + 20 * scale,
        {
          fontSize: measFont,
          padX: Math.round(6 * scale),
          padY: Math.round(2.5 * scale),
          clampRect: { ...safeRect, margin: 10 },
        },
      );
    }
  }

  // Compact 2-line amber (#FFB547) EYE / MOUTH tag placed outward from the ruler,
  // strictly clear of the avatar model, Blender axis gizmo, ruler ticks, and edge labels.
  if (showHeightRulerLabels && heightRuler && heightRuler.visible) {
    const tagFont = Math.max(10.5, Math.round(11 * scale));
    const zPos = heightRuler.anchorZ;
    const hasEye = heightRuler.eyeHeightM !== null && heightRuler.eyeHeightM > 0.05;
    const hasMouth = heightRuler.mouthHeightM !== null && heightRuler.mouthHeightM > 0.05;
    if (hasEye || hasMouth) {
      const midH =
        hasEye && hasMouth
          ? (heightRuler.eyeHeightM! + heightRuler.mouthHeightM!) * 0.5
          : hasEye
            ? heightRuler.eyeHeightM!
            : heightRuler.mouthHeightM!;

      _worldA.set(heightRuler.anchorX + 0.052, midH, zPos);
      const tickPt = projectToRect(_worldA, camera, rect);
      if (tickPt.visible) {
        const lines: string[] = [];
        if (hasEye) lines.push(`EYE ${formatLength(heightRuler.eyeHeightM!, unit)}`);
        if (hasMouth) lines.push(`MOUTH ${formatLength(heightRuler.mouthHeightM!, unit)}`);

        const badgeOpts = {
          fontSize: tagFont,
          padX: Math.round(5.5 * scale),
          padY: Math.round(3 * scale),
          lineGap: Math.round(2.5 * scale),
        };
        const dims = measureLabelBoxLines(ctx, lines, badgeOpts);
        const margin = Math.round(10 * scale);
        const leftSafeMargin = !showHud ? Math.round(74 * scale) : margin;
        const minX = safeRect.x + leftSafeMargin;
        const maxX = Math.max(minX, safeRect.x + safeRect.width - margin - dims.w);
        const minY = safeRect.y + margin;
        const maxY = Math.max(minY, safeRect.y + safeRect.height - margin - dims.h);

        const uiObstacles: ScreenBox[] = [...rulerTickBoxes, ...edgeLabelBoxes];
        if (!showHud) {
          const gizmoSize = Math.round(112 * scale);
          uiObstacles.push({
            x: safeRect.x + safeRect.width - gizmoSize,
            y: safeRect.y,
            w: gizmoSize,
            h: gizmoSize + Math.round(6 * scale),
          });
          // Clear the floating left viewport camera/inspect toolbar
          uiObstacles.push({
            x: safeRect.x,
            y: safeRect.y,
            w: Math.round(74 * scale),
            h: Math.min(safeRect.height, Math.round(340 * scale)),
          });
          // Clear the top-left HUD stack (FPS pill, Inspect health button, Wardrobe bar)
          uiObstacles.push({
            x: safeRect.x + leftSafeMargin,
            y: safeRect.y,
            w: Math.min(safeRect.width - leftSafeMargin - gizmoSize, Math.round(300 * scale)),
            h: Math.round(52 * scale),
          });
        } else {
          uiObstacles.push({
            x: safeRect.x + margin,
            y: safeRect.y + margin,
            w: Math.min(safeRect.width * 0.6, Math.round(360 * scale)),
            h: Math.round(86 * scale),
          });
        }

        const toolbarH = Math.round(58 * scale);
        uiObstacles.push({
          x: safeRect.x + safeRect.width - Math.round(420 * scale),
          y: safeRect.y + safeRect.height - toolbarH,
          w: Math.round(420 * scale),
          h: toolbarH,
        });

        const outwardSign = tickPt.x >= avatarCenterScreenX ? 1 : -1;
        const baseOutX =
          outwardSign > 0
            ? tickPt.x + Math.round(10 * scale)
            : tickPt.x - Math.round(18 * scale) - dims.w;
        const baseY = tickPt.y - dims.h * 0.5;

        const candidates: Array<{ x: number; y: number }> = [];
        for (const dy of [0, 26, -26, 48, -48, 72, -72]) {
          candidates.push({ x: baseOutX, y: baseY + dy * scale });
        }
        if (outwardSign > 0) {
          for (const dy of [0, 30, -30, 56]) {
            candidates.push({ x: tickPt.x + Math.round(38 * scale), y: baseY + dy * scale });
          }
        }
        const gizmoBottom = safeRect.y + Math.round(118 * scale);
        candidates.push({ x: maxX, y: Math.max(gizmoBottom, baseY) });
        if (avatarScreenRect) {
          candidates.push({
            x: avatarScreenRect.x + avatarScreenRect.w + Math.round(10 * scale),
            y: baseY,
          });
          candidates.push({
            x: avatarScreenRect.x - dims.w - Math.round(10 * scale),
            y: baseY,
          });
          candidates.push({
            x: avatarScreenRect.x + (avatarScreenRect.w - dims.w) * 0.5,
            y: avatarScreenRect.y - dims.h - Math.round(10 * scale),
          });
        }
        candidates.push({ x: minX, y: showHud ? safeRect.y + Math.round(104 * scale) : minY });

        let bestBox: ScreenBox = {
          x: Math.max(minX, Math.min(maxX, baseOutX)),
          y: Math.max(minY, Math.min(maxY, baseY)),
          w: dims.w,
          h: dims.h,
        };
        let bestScore = Infinity;

        for (const cand of candidates) {
          const cx = Math.max(minX, Math.min(maxX, Math.round(cand.x)));
          const cy = Math.max(minY, Math.min(maxY, Math.round(cand.y)));
          const box: ScreenBox = { x: cx, y: cy, w: dims.w, h: dims.h };

          const avatarOverlap = avatarScreenRect ? rectIntersectionArea(box, avatarScreenRect) : 0;
          let uiOverlap = 0;
          for (const obs of uiObstacles) {
            uiOverlap += rectIntersectionArea(box, obs);
          }
          const dist = Math.hypot(
            cx + dims.w * 0.5 - (tickPt.x + outwardSign * 34 * scale),
            cy + dims.h * 0.5 - tickPt.y,
          );
          const score = avatarOverlap * 2000 + uiOverlap * 400 + dist;
          if (score < bestScore) {
            bestScore = score;
            bestBox = box;
          }
        }

        const nearestEdgeX = Math.max(bestBox.x, Math.min(bestBox.x + bestBox.w, tickPt.x));
        const nearestEdgeY = Math.max(bestBox.y, Math.min(bestBox.y + bestBox.h, tickPt.y));
        const gapDist = Math.hypot(nearestEdgeX - tickPt.x, nearestEdgeY - tickPt.y);
        if (gapDist > 3) {
          ctx.save();
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(tickPt.x, tickPt.y);
          ctx.lineTo(nearestEdgeX, nearestEdgeY);
          ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)';
          ctx.lineWidth = 3 * scale;
          ctx.stroke();

          ctx.strokeStyle = AMBER_EYE_MOUTH_TAG.bg;
          ctx.lineWidth = 1.5 * scale;
          ctx.stroke();
          ctx.restore();
        }

        drawLabelBoxLines(ctx, lines, bestBox.x, bestBox.y, dims, {
          fontSize: tagFont,
          bg: AMBER_EYE_MOUTH_TAG.bg,
          fg: AMBER_EYE_MOUTH_TAG.fg,
          border: AMBER_EYE_MOUTH_TAG.border,
        });
      }
    }
  }

  // 4. Numbered Key Bone Markers (~20px diameter, bold numbers, far-side depth-faded)
  if (showBoneMarkers && pose) {
    const markerRadius = Math.max(9.5, Math.round(10 * scale));
    const markerFont = Math.max(10.5, Math.round(11 * scale));

    interface ProjectedMarker {
      id: number;
      jointX: number;
      jointY: number;
      drawX: number;
      drawY: number;
      viewDepth: number;
      isFarSide: boolean;
      clipped: boolean;
    }

    const projected: ProjectedMarker[] = [];
    const markerLookup = new Map((pose.markers ?? []).map((m) => [m.id, m]));

    // Determine avatar centerline view-space depth so far-side markers fade cleanly
    let centerDepth = 0;
    let centerCount = 0;
    for (const coreBone of ['hips', 'chest'] as const) {
      const b = pose.bones[coreBone];
      if (!b) continue;
      _worldA.set(b.position.x, b.position.y, b.position.z);
      centerDepth += getCameraViewDepth(_worldA, camera);
      centerCount += 1;
    }

    for (const def of CANONICAL_BONE_MARKERS) {
      const bone = pose.bones[def.bone];
      if (!bone) continue;
      const summary = markerLookup.get(def.id);
      const clipped = Boolean(summary?.clipped);
      if (!def.overlayDefault && !clipped) continue;

      _worldA.set(bone.position.x, bone.position.y, bone.position.z);
      const p = projectToRect(_worldA, camera, rect);
      if (!p.visible) continue;
      if (
        p.x < rect.x - 10 ||
        p.x > rect.x + rect.width + 10 ||
        p.y < rect.y - 10 ||
        p.y > rect.y + rect.height + 10
      ) {
        continue;
      }

      const viewDepth = getCameraViewDepth(_worldA, camera);

      // Keep foot/toe markers gently lifted clear of the floor X/Z axis lines
      const isFoot = FOOT_MARKER_IDS.has(def.id);
      const liftY = isFoot && bone.position.y < 0.14 ? 13 * scale : 0;

      projected.push({
        id: def.id,
        jointX: p.x,
        jointY: p.y,
        drawX: p.x,
        drawY: p.y - liftY,
        viewDepth,
        isFarSide: false,
        clipped,
      });
    }

    if (centerCount > 0) {
      centerDepth /= centerCount;
    } else if (projected.length > 0) {
      centerDepth = projected.reduce((acc, m) => acc + m.viewDepth, 0) / projected.length;
    }

    // Only fade markers on the far side when overlapping closer markers on screen (side/oblique views)
    // or lying well behind the torso centerline, so open T-pose limbs stay crisp in 3/4 views.
    const sideOverlapPx = markerRadius * 3.4;
    for (const m of projected) {
      if (m.viewDepth <= centerDepth + 0.045) {
        m.isFarSide = false;
        continue;
      }
      const nearFrontMarker = projected.some(
        (other) =>
          other !== m &&
          other.viewDepth < m.viewDepth - 0.04 &&
          Math.hypot(other.jointX - m.jointX, other.jointY - m.jointY) < sideOverlapPx,
      );
      m.isFarSide = nearFrontMarker || m.viewDepth > centerDepth + 0.18;
    }

    // Gentle overlap separation where far-side markers yield to front markers
    const minDist = markerRadius * 2.15;
    for (let iter = 0; iter < 3; iter++) {
      for (let i = 0; i < projected.length; i++) {
        for (let j = i + 1; j < projected.length; j++) {
          const a = projected[i];
          const b = projected[j];
          const dx = b.drawX - a.drawX;
          const dy = b.drawY - a.drawY;
          const d = Math.hypot(dx, dy);
          if (d < minDist) {
            const nx = d > 0.01 ? dx / d : 1;
            const ny = d > 0.01 ? dy / d : 0;
            const gap = minDist - d;
            const weightA = a.isFarSide && !b.isFarSide ? 0.85 : !a.isFarSide && b.isFarSide ? 0.15 : 0.5;
            const weightB = 1 - weightA;
            a.drawX -= nx * gap * weightA;
            a.drawY -= ny * gap * weightA;
            b.drawX += nx * gap * weightB;
            b.drawY += ny * gap * weightB;
          }
        }
      }
    }

    // Draw back-to-front so far-side faded markers sit cleanly behind front markers
    projected.sort((a, b) => b.viewDepth - a.viewDepth);

    ctx.save();
    ctx.font = `700 ${markerFont}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (const m of projected) {
      ctx.globalAlpha = m.isFarSide ? (m.clipped ? 0.85 : 0.34) : 1.0;

      const offsetDist = Math.hypot(m.drawX - m.jointX, m.drawY - m.jointY);
      if (offsetDist > markerRadius * 0.85) {
        ctx.strokeStyle = m.clipped ? 'rgba(239, 68, 68, 0.85)' : 'rgba(226, 232, 240, 0.55)';
        ctx.lineWidth = 1.2 * scale;
        ctx.beginPath();
        ctx.moveTo(m.jointX, m.jointY);
        ctx.lineTo(m.drawX, m.drawY);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(m.jointX, m.jointY, 2.2 * scale, 0, Math.PI * 2);
        ctx.fillStyle = m.clipped ? '#EF4444' : '#F1F5F9';
        ctx.fill();
      }

      // Subtle outer dark halo
      ctx.beginPath();
      ctx.arc(m.drawX, m.drawY, markerRadius + 1, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.38)';
      ctx.fill();

      // Marker disc (~20px diameter)
      ctx.beginPath();
      ctx.arc(m.drawX, m.drawY, markerRadius, 0, Math.PI * 2);
      ctx.fillStyle = m.clipped ? '#DC2626' : UNIFIED_LABEL.bg;
      ctx.fill();
      ctx.lineWidth = 1.25;
      ctx.strokeStyle = m.clipped ? '#FECACA' : UNIFIED_LABEL.border;
      ctx.stroke();

      ctx.fillStyle = m.clipped ? '#FFFFFF' : UNIFIED_LABEL.fg;
      ctx.fillText(String(m.id), m.drawX, m.drawY + 0.5);
    }
    ctx.restore();
  }

  // 5. Baked-In Corner HUD (16px+ monospace, unified dark box + off-white text + thin light outline)
  if (showHud) {
    const hudFont = Math.max(16, Math.round(16 * scale));
    const padX = Math.round(14 * scale);
    const padY = Math.round(10 * scale);
    const lineH = Math.round(hudFont * 1.42);
    const margin = Math.round(12 * scale);

    const presetLabel = hudMeta.preset.toUpperCase();
    const projLabel = hudMeta.projection === 'orthographic' ? 'ORTHO' : 'PERSP';
    const passTag = hudMeta.pass !== 'beauty' ? ` · ${hudMeta.pass.toUpperCase()}` : '';
    const rawModel = hudMeta.modelName ? hudMeta.modelName : 'No model';
    const modelLabel = rawModel.length > 26 ? `${rawModel.slice(0, 25)}…` : rawModel;

    const line1 = `${presetLabel} ${projLabel}${passTag}  |  ${modelLabel}`;
    const timeStr = `f${hudMeta.frame} · ${hudMeta.timeSec.toFixed(2)}s`;
    const mpp = computeMetersPerPixel(camera, target, rect.height);
    const scaleBar = chooseScaleBarLength(mpp, unit, Math.round(92 * scale));
    const line2Prefix = `${timeStr}  |  ${unit}  |  ${scaleBar.label}`;

    ctx.save();
    ctx.font = `700 ${hudFont}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';

    const w1 = ctx.measureText(line1).width;
    const w2Prefix = ctx.measureText(line2Prefix).width;
    const barGap = Math.round(10 * scale);
    const barW = Math.min(Math.round(rect.width * 0.28), Math.max(32, scaleBar.pixels));
    const contentW = Math.max(w1, w2Prefix + barGap + barW);
    const boxW = Math.min(rect.width - margin * 2, Math.ceil(contentW) + padX * 2);
    const boxH = lineH * 2 + padY * 2;
    const bx = rect.x + margin;
    const by = rect.y + margin;

    // Outer halo for contrast over light & dark garments
    drawRoundedRect(ctx, bx - 1.5, by - 1.5, boxW + 3, boxH + 3, 10);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.38)';
    ctx.fill();

    drawRoundedRect(ctx, bx, by, boxW, boxH, 8);
    ctx.fillStyle = UNIFIED_LABEL.bg;
    ctx.fill();
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = UNIFIED_LABEL.border;
    ctx.stroke();

    ctx.save();
    drawRoundedRect(ctx, bx + 2, by + 2, boxW - 4, boxH - 4, 6);
    ctx.clip();

    const y1 = by + padY + lineH * 0.5;
    const y2 = by + padY + lineH * 1.5;

    ctx.fillStyle = UNIFIED_LABEL.fg;
    ctx.fillText(line1, bx + padX, y1);

    ctx.fillStyle = '#CBD5E1';
    ctx.fillText(line2Prefix, bx + padX, y2);

    // Calibrated graphical scale bar with crisp end-caps
    const barX = bx + padX + w2Prefix + barGap;
    if (barX + barW <= bx + boxW - padX * 0.5) {
      const capH = Math.round(5 * scale);
      ctx.strokeStyle = UNIFIED_LABEL.fg;
      ctx.lineWidth = Math.max(2, Math.round(2 * scale));
      ctx.beginPath();
      ctx.moveTo(barX, y2);
      ctx.lineTo(barX + barW, y2);
      ctx.moveTo(barX, y2 - capH);
      ctx.lineTo(barX, y2 + capH);
      ctx.moveTo(barX + barW, y2 - capH);
      ctx.lineTo(barX + barW, y2 + capH);
      ctx.stroke();
    }

    ctx.restore();
    ctx.restore();
  }

  ctx.restore();
}
