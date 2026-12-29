import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import * as THREE from 'three';
import type { AxisViewDirection } from '../../../engine';
import { BenchWorkbenchService } from '../../services/bench-workbench.service';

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
  { id: '+x', dir: [1, 0, 0], positive: true, label: 'X', hoverLabel: 'X', color: '#E04F44', dimColor: '#983732' },
  { id: '-x', dir: [-1, 0, 0], positive: false, label: '', hoverLabel: '-X', color: '#E04F44', dimColor: '#983732' },
  { id: '+y', dir: [0, 1, 0], positive: true, label: 'Y', hoverLabel: 'Y', color: '#57B847', dimColor: '#3A7D34' },
  { id: '-y', dir: [0, -1, 0], positive: false, label: '', hoverLabel: '-Y', color: '#57B847', dimColor: '#3A7D34' },
  { id: '+z', dir: [0, 0, 1], positive: true, label: 'Z', hoverLabel: 'Z', color: '#3B82F6', dimColor: '#2B5AA8' },
  { id: '-z', dir: [0, 0, -1], positive: false, label: '', hoverLabel: '-Z', color: '#3B82F6', dimColor: '#2B5AA8' },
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

@Component({
  selector: 'app-blender-axis-gizmo',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <canvas
      #gizmoCanvas
      role="application"
      aria-label="3D view axis gizmo — click X, Y, or Z to align view, drag to orbit"
      title="Click X / Y / Z to align view (click again to flip) · Drag to orbit"
      class="ais-axis-gizmo ais-glass-shell"
      [style.cursor]="cursorStyle()"
      (pointerdown)="onPointerDown($event)"
      (pointermove)="onPointerMove($event)"
      (pointerup)="onPointerUp($event)"
      (pointercancel)="onPointerCancel($event)"
      (pointerenter)="onPointerEnter()"
      (pointerleave)="onPointerLeave()"
    ></canvas>
  `,
  styles: [
    `
      .ais-axis-gizmo {
        width: 84px;
        height: 84px;
        border-radius: 50%;
        touch-action: none;
        user-select: none;
        display: block;
      }

      @media (min-width: 768px) {
        .ais-axis-gizmo {
          width: 96px;
          height: 96px;
        }
      }
    `,
  ],
})
export class BlenderAxisGizmoComponent {
  private readonly workbench = inject(BenchWorkbenchService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly canvasRef = viewChild<ElementRef<HTMLCanvasElement>>('gizmoCanvas');

  readonly cursorStyle = signal<'grab' | 'grabbing' | 'pointer'>('grab');

  private projected: ProjectedAxis[] = [];
  private hoveredAxis: AxisViewDirection | null = null;
  private pointerInside = false;
  private drag: {
    pointerId: number;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    dragging: boolean;
  } | null = null;
  private rafId = 0;

  constructor() {
    effect((onCleanup) => {
      const canvas = this.canvasRef()?.nativeElement;
      const ready = this.workbench.engineReady();
      void ready;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const camQuat = new THREE.Quaternion();
      const invQuat = new THREE.Quaternion();
      const tmpVec = new THREE.Vector3();

      const draw = () => {
        this.rafId = window.requestAnimationFrame(draw);

        const cssW = Math.max(canvas.clientWidth, 1);
        const cssH = Math.max(canvas.clientHeight, 1);
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const pxW = Math.round(cssW * dpr);
        const pxH = Math.round(cssH * dpr);
        if (canvas.width !== pxW || canvas.height !== pxH) {
          canvas.width = pxW;
          canvas.height = pxH;
        }

        const engine = this.workbench.getEngine();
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

        items.sort((a, b) => a.sz - b.sz);
        this.projected = items;

        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, cssW, cssH);

        const isActive = this.pointerInside || Boolean(this.drag?.dragging);
        const hovered = this.drag?.dragging ? null : this.hoveredAxis;

        if (isActive) {
          ctx.beginPath();
          ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
          ctx.fillStyle = this.drag?.dragging
            ? 'rgba(255, 255, 255, 0.13)'
            : 'rgba(255, 255, 255, 0.08)';
          ctx.fill();
        }

        for (const item of items) {
          const { spec, sx, sy, sz, radius } = item;
          const isHovered = hovered === spec.id;
          const isFront = sz >= -0.05;
          const baseColor = isFront || isHovered ? spec.color : spec.dimColor;
          const drawR = isHovered ? radius + 1.4 : radius;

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

            ctx.font = `700 ${cssW >= 90 ? 11 : 10}px Inter, ui-sans-serif, system-ui, sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = isHovered ? '#FFFFFF' : '#14171C';
            ctx.fillText(spec.label, sx, sy + 0.5);
          } else if (isHovered) {
            ctx.fillStyle = spec.color;
            ctx.fill();
            ctx.lineWidth = 1.5;
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
            ctx.stroke();

            ctx.font = `700 ${cssW >= 90 ? 9.5 : 9}px Inter, ui-sans-serif, system-ui, sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = '#FFFFFF';
            ctx.fillText(spec.hoverLabel, sx, sy + 0.5);
          } else {
            ctx.fillStyle = 'rgba(25, 25, 25, 0.72)';
            ctx.globalAlpha = isFront ? 0.95 : 0.55;
            ctx.fill();
            ctx.lineWidth = 1.8;
            ctx.strokeStyle = baseColor;
            ctx.stroke();
            ctx.globalAlpha = 1;
          }
        }

        ctx.restore();
      };

      this.rafId = window.requestAnimationFrame(draw);
      onCleanup(() => {
        window.cancelAnimationFrame(this.rafId);
      });
    });

    this.destroyRef.onDestroy(() => {
      window.cancelAnimationFrame(this.rafId);
    });
  }

  private hitTestAxis(localX: number, localY: number): AxisViewDirection | null {
    for (let i = this.projected.length - 1; i >= 0; i--) {
      const item = this.projected[i];
      const dx = localX - item.sx;
      const dy = localY - item.sy;
      const hitR = Math.max(item.radius + 4, 14);
      if (dx * dx + dy * dy <= hitR * hitR) {
        return item.spec.id;
      }
    }
    return null;
  }

  private getLocalCoords(e: PointerEvent): { x: number; y: number } {
    const rect = (e.currentTarget as HTMLCanvasElement).getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  onPointerDown(e: PointerEvent): void {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.stopPropagation();
    (e.currentTarget as HTMLCanvasElement).setPointerCapture(e.pointerId);
    this.drag = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      dragging: false,
    };
  }

  onPointerMove(e: PointerEvent): void {
    const drag = this.drag;
    if (drag && drag.pointerId === e.pointerId) {
      const totalDist = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
      if (!drag.dragging && totalDist > DRAG_THRESHOLD_PX) {
        drag.dragging = true;
        this.cursorStyle.set('grabbing');
      }
      if (drag.dragging) {
        const dx = e.clientX - drag.lastX;
        const dy = e.clientY - drag.lastY;
        drag.lastX = e.clientX;
        drag.lastY = e.clientY;
        this.workbench.getEngine()?.orbitCamera(-dx * ORBIT_DEG_PER_PX, -dy * ORBIT_DEG_PER_PX);
      }
      return;
    }

    this.pointerInside = true;
    const { x, y } = this.getLocalCoords(e);
    const hit = this.hitTestAxis(x, y);
    this.hoveredAxis = hit;
    this.cursorStyle.set(hit ? 'pointer' : 'grab');
  }

  onPointerUp(e: PointerEvent): void {
    const drag = this.drag;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const wasDragging = drag.dragging;
    this.drag = null;
    const target = e.currentTarget as HTMLCanvasElement;
    if (target.hasPointerCapture(e.pointerId)) {
      target.releasePointerCapture(e.pointerId);
    }

    const { x, y } = this.getLocalCoords(e);
    if (!wasDragging) {
      const hit = this.hitTestAxis(x, y);
      if (hit) {
        this.workbench.getEngine()?.setCameraAxisView(hit, false);
      }
    }

    const nextHover = this.hitTestAxis(x, y);
    this.hoveredAxis = nextHover;
    this.cursorStyle.set(nextHover ? 'pointer' : 'grab');
  }

  onPointerCancel(e: PointerEvent): void {
    if (this.drag?.pointerId === e.pointerId) {
      this.drag = null;
    }
    this.hoveredAxis = null;
    this.pointerInside = false;
    this.cursorStyle.set('grab');
  }

  onPointerEnter(): void {
    this.pointerInside = true;
  }

  onPointerLeave(): void {
    this.pointerInside = false;
    if (!this.drag) {
      this.hoveredAxis = null;
      this.cursorStyle.set('grab');
    }
  }
}
