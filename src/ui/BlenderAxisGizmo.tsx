import { type PointerEvent as ReactPointerEvent, type RefObject, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import type { AxisViewDirection, VrmBenchEngine } from '../engine';

interface BlenderAxisGizmoProps {
  engineRef: RefObject<VrmBenchEngine | null>;
  engineReady: boolean;
}

interface AxisSpec {
  id: AxisViewDirection;
  dir: readonly [number, number, number];
  positive: boolean;
  label: string;
  hoverLabel: string;
  color: string;
  dimColor: string;
}

const AXES: readonly AxisSpec[] = [
  {
    id: '+x',
    dir: [1, 0, 0],
    positive: true,
    label: 'X',
    hoverLabel: 'X',
    color: '#E04F44',
    dimColor: '#983732',
  },
  {
    id: '-x',
    dir: [-1, 0, 0],
    positive: false,
    label: '',
    hoverLabel: '-X',
    color: '#E04F44',
    dimColor: '#983732',
  },
  {
    id: '+y',
    dir: [0, 1, 0],
    positive: true,
    label: 'Y',
    hoverLabel: 'Y',
    color: '#57B847',
    dimColor: '#3A7D34',
  },
  {
    id: '-y',
    dir: [0, -1, 0],
    positive: false,
    label: '',
    hoverLabel: '-Y',
    color: '#57B847',
    dimColor: '#3A7D34',
  },
  {
    id: '+z',
    dir: [0, 0, 1],
    positive: true,
    label: 'Z',
    hoverLabel: 'Z',
    color: '#3B82F6',
    dimColor: '#2B5AA8',
  },
  {
    id: '-z',
    dir: [0, 0, -1],
    positive: false,
    label: '',
    hoverLabel: '-Z',
    color: '#3B82F6',
    dimColor: '#2B5AA8',
  },
];

interface ProjectedAxis {
  spec: AxisSpec;
  sx: number;
  sy: number;
  sz: number;
  radius: number;
}

const DRAG_THRESHOLD_PX = 4;
const ORBIT_DEG_PER_PX = 0.55;

/**
 * Interactive Blender-style 3D viewport navigation axis gizmo.
 * - Live-tracks camera orientation via `requestAnimationFrame` with zero React re-renders.
 * - Click any ±X / ±Y / ±Z orb to snap to that orthographic axial view (click again to flip).
 * - Drag anywhere on the gizmo to orbit the 3D viewport camera around its target.
 */
export function BlenderAxisGizmo({ engineRef, engineReady }: BlenderAxisGizmoProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const projectedRef = useRef<ProjectedAxis[]>([]);
  const hoveredAxisRef = useRef<AxisViewDirection | null>(null);
  const pointerInsideRef = useRef(false);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    dragging: boolean;
  } | null>(null);

  const [cursorStyle, setCursorStyle] = useState<'grab' | 'grabbing' | 'pointer'>('grab');

  const hitTestAxis = (localX: number, localY: number): AxisViewDirection | null => {
    const projected = projectedRef.current;
    // Iterate front-to-back (projectedRef is sorted back-to-front) so front orbs win overlap
    for (let i = projected.length - 1; i >= 0; i--) {
      const item = projected[i];
      const dx = localX - item.sx;
      const dy = localY - item.sy;
      const hitR = Math.max(item.radius + 4, 14);
      if (dx * dx + dy * dy <= hitR * hitR) {
        return item.spec.id;
      }
    }
    return null;
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const camQuat = new THREE.Quaternion();
    const invQuat = new THREE.Quaternion();
    const tmpVec = new THREE.Vector3();

    let rafId = 0;

    const draw = () => {
      rafId = window.requestAnimationFrame(draw);

      const cssW = Math.max(canvas.clientWidth, 1);
      const cssH = Math.max(canvas.clientHeight, 1);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const pxW = Math.round(cssW * dpr);
      const pxH = Math.round(cssH * dpr);
      if (canvas.width !== pxW || canvas.height !== pxH) {
        canvas.width = pxW;
        canvas.height = pxH;
      }

      const engine = engineRef.current;
      if (engine) {
        engine.getCameraQuaternion(camQuat);
        invQuat.copy(camQuat).invert();
      } else {
        invQuat.identity();
      }

      const cx = cssW * 0.5;
      const cy = cssH * 0.5;
      const outerR = Math.min(cx, cy) - 2;
      const armLen = outerR - 13;
      const posR = cssW >= 90 ? 10.5 : 9.5;
      const negR = cssW >= 90 ? 7.8 : 7.0;

      const items: ProjectedAxis[] = AXES.map((spec) => {
        tmpVec.set(spec.dir[0], spec.dir[1], spec.dir[2]).applyQuaternion(invQuat);
        return {
          spec,
          sx: cx + tmpVec.x * armLen,
          sy: cy - tmpVec.y * armLen,
          sz: tmpVec.z,
          radius: spec.positive ? posR : negR,
        };
      });

      // Back-to-front painter sort (Three.js camera looks down -Z, so larger sz is closer)
      items.sort((a, b) => a.sz - b.sz);
      projectedRef.current = items;

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);

      const isActive = pointerInsideRef.current || Boolean(dragRef.current?.dragging);
      const hovered = dragRef.current?.dragging ? null : hoveredAxisRef.current;

      // Authentic Blender subtle circular backdrop on hover/drag
      if (isActive) {
        ctx.beginPath();
        ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
        ctx.fillStyle = dragRef.current?.dragging
          ? 'rgba(255, 255, 255, 0.13)'
          : 'rgba(255, 255, 255, 0.08)';
        ctx.fill();
      }

      // Draw each axis (spokes for positive axes + orbs in depth-sorted order)
      for (const item of items) {
        const { spec, sx, sy, sz, radius } = item;
        const isHovered = hovered === spec.id;
        const isFront = sz >= -0.05;
        const baseColor = isFront || isHovered ? spec.color : spec.dimColor;
        const drawR = isHovered ? radius + 1.4 : radius;

        // Draw positive axis spoke from center up to the orb border
        if (spec.positive) {
          const dx = sx - cx;
          const dy = sy - cy;
          const len = Math.hypot(dx, dy);
          if (len > drawR + 1) {
            const endX = cx + (dx / len) * (len - drawR + 0.5);
            const endY = cy + (dy / len) * (len - drawR + 0.5);
            ctx.beginPath();
            ctx.moveTo(cx, cy);
            ctx.lineTo(endX, endY);
            ctx.strokeStyle = baseColor;
            ctx.lineWidth = 2.1;
            ctx.lineCap = 'round';
            ctx.globalAlpha = isFront || isHovered ? 0.96 : 0.62;
            ctx.stroke();
            ctx.globalAlpha = 1;
          }
        }

        // Draw orb
        ctx.beginPath();
        ctx.arc(sx, sy, drawR, 0, Math.PI * 2);

        if (spec.positive) {
          ctx.fillStyle = baseColor;
          ctx.globalAlpha = isFront || isHovered ? 1 : 0.78;
          ctx.fill();
          ctx.globalAlpha = 1;

          if (isHovered) {
            ctx.lineWidth = 1.5;
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
            ctx.stroke();
          }

          // Blender-style bold dark label on positive orbs, crisp white on hover
          ctx.font = `700 ${cssW >= 90 ? 11 : 10}px ui-sans-serif, system-ui, -apple-system, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = isHovered ? '#FFFFFF' : '#14171C';
          ctx.fillText(spec.label, sx, sy + 0.5);
        } else {
          // Negative axis orb: dark hollow fill with colored ring (fills + labels on hover like Blender)
          if (isHovered) {
            ctx.fillStyle = spec.color;
            ctx.fill();
            ctx.lineWidth = 1.5;
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
            ctx.stroke();

            ctx.font = `700 ${cssW >= 90 ? 9.5 : 9}px ui-sans-serif, system-ui, -apple-system, sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = '#FFFFFF';
            ctx.fillText(spec.hoverLabel, sx, sy + 0.5);
          } else {
            ctx.fillStyle = 'rgba(28, 32, 39, 0.72)';
            ctx.globalAlpha = isFront ? 0.95 : 0.55;
            ctx.fill();
            ctx.lineWidth = 1.8;
            ctx.strokeStyle = baseColor;
            ctx.stroke();
            ctx.globalAlpha = 1;
          }
        }
      }

      ctx.restore();
    };

    rafId = window.requestAnimationFrame(draw);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [engineRef, engineReady]);

  const getLocalCoords = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      dragging: false,
    };
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (drag && drag.pointerId === e.pointerId) {
      const totalDist = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
      if (!drag.dragging && totalDist > DRAG_THRESHOLD_PX) {
        drag.dragging = true;
        setCursorStyle('grabbing');
      }
      if (drag.dragging) {
        const dx = e.clientX - drag.lastX;
        const dy = e.clientY - drag.lastY;
        drag.lastX = e.clientX;
        drag.lastY = e.clientY;
        engineRef.current?.orbitCamera(-dx * ORBIT_DEG_PER_PX, -dy * ORBIT_DEG_PER_PX);
      }
      return;
    }

    pointerInsideRef.current = true;
    const { x, y } = getLocalCoords(e);
    const hit = hitTestAxis(x, y);
    hoveredAxisRef.current = hit;
    setCursorStyle(hit ? 'pointer' : 'grab');
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const wasDragging = drag.dragging;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    if (!wasDragging) {
      const { x, y } = getLocalCoords(e);
      const hit = hitTestAxis(x, y);
      if (hit) {
        engineRef.current?.setCameraAxisView(hit, false);
      }
    }

    const { x, y } = getLocalCoords(e);
    const nextHover = hitTestAxis(x, y);
    hoveredAxisRef.current = nextHover;
    setCursorStyle(nextHover ? 'pointer' : 'grab');
  };

  const handlePointerCancel = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (dragRef.current?.pointerId === e.pointerId) {
      dragRef.current = null;
    }
    hoveredAxisRef.current = null;
    pointerInsideRef.current = false;
    setCursorStyle('grab');
  };

  const handlePointerEnter = () => {
    pointerInsideRef.current = true;
  };

  const handlePointerLeave = () => {
    pointerInsideRef.current = false;
    if (!dragRef.current) {
      hoveredAxisRef.current = null;
      setCursorStyle('grab');
    }
  };

  return (
    <canvas
      ref={canvasRef}
      role="application"
      aria-label="3D view axis gizmo — click X, Y, or Z to align view, drag to orbit"
      title="Click X / Y / Z to align view (click again to flip) · Drag to orbit"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onPointerEnter={handlePointerEnter}
      onPointerLeave={handlePointerLeave}
      className={`h-[84px] w-[84px] touch-none select-none md:h-[96px] md:w-[96px] ${
        cursorStyle === 'grabbing'
          ? 'cursor-grabbing'
          : cursorStyle === 'pointer'
            ? 'cursor-pointer'
            : 'cursor-grab'
      }`}
    />
  );
}
