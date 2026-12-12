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
  /** Logical scale multiplier (1 for live CSS canvas; screenshot scale factor when compositing). */
  fontScale?: number;
  camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  target: THREE.Vector3;
  pose: PoseTelemetry | null;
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

const _proj = new THREE.Vector3();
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

function drawPillTag(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  cy: number,
  opts: {
    fontSize: number;
    bg: string;
    fg: string;
    border: string;
    align?: 'center' | 'left' | 'right';
    padX?: number;
    padY?: number;
  },
): void {
  ctx.save();
  ctx.font = `700 ${opts.fontSize}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
  ctx.textBaseline = 'middle';
  const metrics = ctx.measureText(text);
  const padX = opts.padX ?? Math.round(opts.fontSize * 0.45);
  const padY = opts.padY ?? Math.round(opts.fontSize * 0.25);
  const boxW = Math.ceil(metrics.width) + padX * 2;
  const boxH = Math.ceil(opts.fontSize * 1.18) + padY * 2;

  let bx = cx - boxW * 0.5;
  if (opts.align === 'left') bx = cx;
  else if (opts.align === 'right') bx = cx - boxW;
  const by = cy - boxH * 0.5;

  // Dark outer halo for readability on light/bright garments
  drawRoundedRect(ctx, bx - 1, by - 1, boxW + 2, boxH + 2, 5);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
  ctx.fill();

  drawRoundedRect(ctx, bx, by, boxW, boxH, 4);
  ctx.fillStyle = opts.bg;
  ctx.fill();
  ctx.lineWidth = 1.25;
  ctx.strokeStyle = opts.border;
  ctx.stroke();

  ctx.fillStyle = opts.fg;
  ctx.textAlign = 'center';
  ctx.fillText(text, bx + boxW * 0.5, by + boxH * 0.5 + 0.5);
  ctx.restore();
}

/**
 * Renders the 2D inspection overlay (origin axis labels, height ruler callouts,
 * palm-to-mouth measurement vectors, negative floor clearance red highlights,
 * numbered bone markers matching `scene_get_pose`, and the baked-in corner HUD).
 */
export function drawInspectOverlay2D(params: InspectOverlayRenderParams): void {
  const {
    ctx,
    rect,
    camera,
    target,
    pose,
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

  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.width, rect.height);
  ctx.clip();

  // 1. Compact Origin Gizmo X / Y / Z Labels
  if (showOriginLabels && originTips) {
    const labelSize = Math.max(11, Math.round(11 * scale));
    const axes: Array<{ label: string; pos: THREE.Vector3; bg: string; border: string }> = [
      { label: 'X', pos: originTips.x, bg: 'rgba(180, 44, 36, 0.92)', border: '#FCA5A5' },
      { label: 'Y', pos: originTips.y, bg: 'rgba(34, 134, 62, 0.92)', border: '#86EFAC' },
      { label: 'Z', pos: originTips.z, bg: 'rgba(37, 99, 235, 0.92)', border: '#93C5FD' },
    ];
    for (const axis of axes) {
      const p = projectToRect(axis.pos, camera, rect);
      if (!p.visible) continue;
      if (p.x < rect.x - 16 || p.x > rect.x + rect.width + 16) continue;
      if (p.y < rect.y - 16 || p.y > rect.y + rect.height + 16) continue;
      drawPillTag(ctx, axis.label, p.x, p.y, {
        fontSize: labelSize,
        bg: axis.bg,
        fg: '#FFFFFF',
        border: axis.border,
        padX: Math.round(4 * scale),
        padY: Math.round(1.5 * scale),
      });
    }
  }

  // 2. Vertical Height Ruler Tick Labels + Eye & Mouth Marks
  if (showHeightRulerLabels && heightRuler && heightRuler.visible) {
    const tickFont = Math.max(11, Math.round(11 * scale));
    const tagFont = Math.max(11, Math.round(11.5 * scale));
    const xPos = heightRuler.anchorX + 0.055;
    const zPos = heightRuler.anchorZ;

    // Major ticks every 0.5 m
    const halfSteps = Math.round(heightRuler.maxHeightM / 0.5);
    for (let i = 0; i <= halfSteps; i++) {
      const h = i * 0.5;
      _worldA.set(xPos, h, zPos);
      const p = projectToRect(_worldA, camera, rect);
      if (!p.visible) continue;
      const text = formatLength(h, unit, { decimals: unit === 'm' ? 1 : 0 });
      drawPillTag(ctx, text, p.x + 4 * scale, p.y, {
        fontSize: tickFont,
        bg: 'rgba(20, 23, 28, 0.82)',
        fg: '#E2E8F0',
        border: 'rgba(255,255,255,0.28)',
        align: 'left',
        padX: Math.round(4 * scale),
        padY: Math.round(1.5 * scale),
      });
    }

    // Eye & Mouth marks (staggered if very close vertically in screen space)
    let eyeScreenY: number | null = null;
    if (heightRuler.eyeHeightM !== null && heightRuler.eyeHeightM > 0.05) {
      _worldA.set(heightRuler.anchorX - 0.12, heightRuler.eyeHeightM, zPos);
      const p = projectToRect(_worldA, camera, rect);
      if (p.visible) {
        eyeScreenY = p.y;
        const label = `EYE ${formatLength(heightRuler.eyeHeightM, unit)}`;
        drawPillTag(ctx, label, p.x - 4 * scale, p.y, {
          fontSize: tagFont,
          bg: 'rgba(20, 23, 28, 0.9)',
          fg: '#F8FAFC',
          border: '#94A3B8',
          align: 'right',
          padX: Math.round(5 * scale),
          padY: Math.round(2 * scale),
        });
      }
    }

    if (heightRuler.mouthHeightM !== null && heightRuler.mouthHeightM > 0.05) {
      _worldA.set(heightRuler.anchorX - 0.12, heightRuler.mouthHeightM, zPos);
      const p = projectToRect(_worldA, camera, rect);
      if (p.visible) {
        let drawY = p.y;
        const minGap = Math.round(20 * scale);
        if (eyeScreenY !== null && Math.abs(drawY - eyeScreenY) < minGap) {
          drawY = eyeScreenY + minGap;
        }
        const label = `MOUTH ${formatLength(heightRuler.mouthHeightM, unit)}`;
        drawPillTag(ctx, label, p.x - 4 * scale, drawY, {
          fontSize: tagFont,
          bg: 'rgba(20, 23, 28, 0.9)',
          fg: '#FDE68A',
          border: '#D97706',
          align: 'right',
          padX: Math.round(5 * scale),
          padY: Math.round(2 * scale),
        });
      }
    }
  }

  // 3. In-Viewport Measurements: Palm-to-Mouth lines & Red Floor-Penetration Callouts
  if (showMeasurements && pose) {
    const measFont = Math.max(12, Math.round(12 * scale));

    // Palm-to-mouth measurement lines
    if (pose.face) {
      _worldA.set(pose.face.mouth.x, pose.face.mouth.y, pose.face.mouth.z);
      const mouthPt = projectToRect(_worldA, camera, rect);

      if (mouthPt.visible) {
        // Mouth crosshair dot
        ctx.save();
        ctx.beginPath();
        ctx.arc(mouthPt.x, mouthPt.y, 3.5 * scale, 0, Math.PI * 2);
        ctx.fillStyle = '#FDE68A';
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = '#111418';
        ctx.stroke();
        ctx.restore();

        const hands: Array<{ side: 'L' | 'R'; hand: typeof pose.hands.left }> = [
          { side: 'L', hand: pose.hands.left },
          { side: 'R', hand: pose.hands.right },
        ];

        for (const { side, hand } of hands) {
          if (!hand || !hand.toMouth) continue;
          _worldB.set(hand.palmCenter.x, hand.palmCenter.y, hand.palmCenter.z);
          const palmPt = projectToRect(_worldB, camera, rect);
          if (!palmPt.visible) continue;

          // Dashed measurement line with dark casing for contrast on any garment
          ctx.save();
          ctx.setLineDash([5 * scale, 4 * scale]);
          ctx.lineWidth = 3 * scale;
          ctx.strokeStyle = 'rgba(15, 18, 22, 0.72)';
          ctx.beginPath();
          ctx.moveTo(palmPt.x, palmPt.y);
          ctx.lineTo(mouthPt.x, mouthPt.y);
          ctx.stroke();

          ctx.lineWidth = 1.6 * scale;
          ctx.strokeStyle = '#F8FAFC';
          ctx.beginPath();
          ctx.moveTo(palmPt.x, palmPt.y);
          ctx.lineTo(mouthPt.x, mouthPt.y);
          ctx.stroke();
          ctx.restore();

          // Distance label placed 42% from palm toward mouth with slight side offset
          const lx = palmPt.x + (mouthPt.x - palmPt.x) * 0.42 + (side === 'L' ? 16 : -16) * scale;
          const ly = palmPt.y + (mouthPt.y - palmPt.y) * 0.42;
          const distLabel = `${side}→M ${formatLength(hand.toMouth.palmDistanceM, unit)}`;
          drawPillTag(ctx, distLabel, lx, ly, {
            fontSize: measFont,
            bg: 'rgba(17, 20, 26, 0.90)',
            fg: '#F8FAFC',
            border: 'rgba(255,255,255,0.45)',
            padX: Math.round(5 * scale),
            padY: Math.round(2 * scale),
          });
        }
      }
    }

    // Negative floor clearance red callouts for feet and hands
    const floorAlerts: Array<{
      label: string;
      pos: { x: number; y: number; z: number };
      clearanceM: number;
    }> = [];

    if (
      pose.feet.leftSoleClearanceM !== null &&
      pose.feet.leftSoleClearanceM < -0.002 &&
      pose.bones.leftFoot
    ) {
      floorAlerts.push({
        label: 'L.FOOT',
        pos: pose.bones.leftFoot.position,
        clearanceM: pose.feet.leftSoleClearanceM,
      });
    }
    if (
      pose.feet.rightSoleClearanceM !== null &&
      pose.feet.rightSoleClearanceM < -0.002 &&
      pose.bones.rightFoot
    ) {
      floorAlerts.push({
        label: 'R.FOOT',
        pos: pose.bones.rightFoot.position,
        clearanceM: pose.feet.rightSoleClearanceM,
      });
    }
    if (pose.hands.left) {
      const minY = Math.min(
        pose.hands.left.wrist.y,
        pose.hands.left.palmCenter.y,
        pose.hands.left.fingertips.y,
      );
      if (minY < -0.002) {
        floorAlerts.push({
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
        floorAlerts.push({
          label: 'R.HAND',
          pos: pose.hands.right.palmCenter,
          clearanceM: minY,
        });
      }
    }

    for (const alert of floorAlerts) {
      _worldA.set(alert.pos.x, alert.pos.y, alert.pos.z);
      _worldB.set(alert.pos.x, 0, alert.pos.z);
      const pt = projectToRect(_worldA, camera, rect);
      const floorPt = projectToRect(_worldB, camera, rect);
      if (!pt.visible) continue;

      ctx.save();
      ctx.lineWidth = 2.2 * scale;
      ctx.strokeStyle = '#EF4444';
      ctx.beginPath();
      ctx.moveTo(pt.x, pt.y);
      ctx.lineTo(floorPt.x, floorPt.y);
      ctx.stroke();
      ctx.restore();

      // Always show negative floor clearance in mm (or active unit if mm/cm) for high precision
      const clearStr =
        unit === 'm'
          ? `${Math.round(alert.clearanceM * 1000)} mm`
          : formatLength(alert.clearanceM, unit);
      drawPillTag(ctx, `${alert.label} ${clearStr}`, pt.x, Math.max(pt.y, floorPt.y) + 22 * scale, {
        fontSize: measFont,
        bg: 'rgba(185, 28, 28, 0.95)',
        fg: '#FFFFFF',
        border: '#FCA5A5',
        padX: Math.round(6 * scale),
        padY: Math.round(2.5 * scale),
      });
    }
  }

  // 4. Numbered Key Bone Markers (matching `scene_get_pose` canonical IDs)
  if (showBoneMarkers && pose) {
    const markerRadius = Math.max(9.5, Math.round(10 * scale));
    const markerFont = Math.max(11, Math.round(11 * scale));

    interface ProjectedMarker {
      id: number;
      jointX: number;
      jointY: number;
      drawX: number;
      drawY: number;
      clipped: boolean;
    }

    const projected: ProjectedMarker[] = [];
    const markerLookup = new Map((pose.markers ?? []).map((m) => [m.id, m]));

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
      projected.push({
        id: def.id,
        jointX: p.x,
        jointY: p.y,
        drawX: p.x,
        drawY: p.y,
        clipped,
      });
    }

    // Light 3-iteration overlap nudge so markers never stack unreadably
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
            const push = (minDist - d) * 0.5;
            a.drawX -= nx * push;
            a.drawY -= ny * push;
            b.drawX += nx * push;
            b.drawY += ny * push;
          }
        }
      }
    }

    ctx.save();
    ctx.font = `700 ${markerFont}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (const m of projected) {
      const offsetDist = Math.hypot(m.drawX - m.jointX, m.drawY - m.jointY);
      if (offsetDist > markerRadius * 0.7) {
        // Leader line back to true joint position
        ctx.strokeStyle = m.clipped ? 'rgba(239, 68, 68, 0.9)' : 'rgba(255, 255, 255, 0.72)';
        ctx.lineWidth = 1.4 * scale;
        ctx.beginPath();
        ctx.moveTo(m.jointX, m.jointY);
        ctx.lineTo(m.drawX, m.drawY);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(m.jointX, m.jointY, 2.5 * scale, 0, Math.PI * 2);
        ctx.fillStyle = m.clipped ? '#EF4444' : '#FFFFFF';
        ctx.fill();
      }

      // Outer dark halo
      ctx.beginPath();
      ctx.arc(m.drawX, m.drawY, markerRadius + 1.5, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
      ctx.fill();

      // Marker disc
      ctx.beginPath();
      ctx.arc(m.drawX, m.drawY, markerRadius, 0, Math.PI * 2);
      ctx.fillStyle = m.clipped ? '#DC2626' : 'rgba(18, 22, 27, 0.90)';
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = m.clipped ? '#FECACA' : '#F8FAFC';
      ctx.stroke();

      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(String(m.id), m.drawX, m.drawY + 0.5);
    }
    ctx.restore();
  }

  // 5. Baked-In Corner HUD (16px+ monospace on dark pill with outline/halo)
  if (showHud) {
    // Guarantee >= 16px monospace on typical screenshot/viewport sizes so it survives vision downscaling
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

    // Outer white+dark halo so dark pill separates over dark hair AND white clothes
    drawRoundedRect(ctx, bx - 2, by - 2, boxW + 4, boxH + 4, 12);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.fill();

    drawRoundedRect(ctx, bx, by, boxW, boxH, 10);
    ctx.fillStyle = 'rgba(15, 18, 22, 0.92)';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.55)';
    ctx.stroke();

    // Clip text inside box cleanly
    ctx.save();
    drawRoundedRect(ctx, bx + 2, by + 2, boxW - 4, boxH - 4, 8);
    ctx.clip();

    const y1 = by + padY + lineH * 0.5;
    const y2 = by + padY + lineH * 1.5;

    ctx.fillStyle = '#F8FAFC';
    ctx.fillText(line1, bx + padX, y1);

    ctx.fillStyle = '#CBD5E1';
    ctx.fillText(line2Prefix, bx + padX, y2);

    // Calibrated graphical scale bar with crisp end-caps
    const barX = bx + padX + w2Prefix + barGap;
    if (barX + barW <= bx + boxW - padX * 0.5) {
      const capH = Math.round(5 * scale);
      ctx.strokeStyle = '#F8FAFC';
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
