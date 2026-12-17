import * as THREE from 'three';
import type { Shape2, Vec2, WorkPlane } from '../core/types';

export type SketchMode = 'rect' | 'circle' | 'polyline';

export class SketchTool {
  private plane: WorkPlane | null = null;
  private mode: SketchMode = 'rect';
  private points: Vec2[] = [];
  private preview: THREE.Line | null = null;
  private scene: THREE.Scene | null = null;
  private onShape: ((shape: Shape2) => void) | null = null;
  private onMove: ((p: Vec2 | null) => void) | null = null;
  private raycaster = new THREE.Raycaster();

  active(): boolean { return this.plane !== null; }
  currentMode(): SketchMode { return this.mode; }
  currentPlane(): WorkPlane | null { return this.plane; }

  start(scene: THREE.Scene, plane: WorkPlane, mode: SketchMode, onShape: (shape: Shape2) => void, onMove: (p: Vec2 | null) => void): void {
    this.scene = scene;
    this.plane = plane;
    this.mode = mode;
    this.points = [];
    this.onShape = onShape;
    this.onMove = onMove;
  }

  stop(): void {
    this.plane = null;
    this.points = [];
    this.clearPreview();
    this.onShape = null;
    this.onMove = null;
  }

  private clearPreview(): void {
    if (this.preview) {
      this.preview.removeFromParent();
      this.preview.geometry.dispose();
      this.preview = null;
    }
  }

  private planeFromWorkplane(wp: WorkPlane): THREE.Plane {
    const n = new THREE.Vector3(wp.n.x, wp.n.y, wp.n.z).normalize();
    return new THREE.Plane().setFromNormalAndCoplanarPoint(
      n,
      new THREE.Vector3(wp.origin.x, wp.origin.y, wp.origin.z)
    );
  }

  private coordsFrom(e: MouseEvent, camera: THREE.PerspectiveCamera, canvas: HTMLCanvasElement): Vec2 | null {
    if (!this.plane) return null;
    const rect = canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1
    );
    this.raycaster.setFromCamera(ndc, camera);
    const hit = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(this.planeFromWorkplane(this.plane), hit)) return null;
    const o = new THREE.Vector3(this.plane.origin.x, this.plane.origin.y, this.plane.origin.z);
    const u = new THREE.Vector3(this.plane.u.x, this.plane.u.y, this.plane.u.z);
    const v = new THREE.Vector3(this.plane.v.x, this.plane.v.y, this.plane.v.z);
    const rel = hit.clone().sub(o);
    return { x: Math.round(rel.dot(u)), y: Math.round(rel.dot(v)) };
  }

  pick(e: MouseEvent, camera: THREE.PerspectiveCamera, canvas: HTMLCanvasElement): void {
    const p = this.coordsFrom(e, camera, canvas);
    if (!p || !this.plane) return;
    this.points.push(p);
    this.updatePreview();
    const n = this.points.length;
    if (this.mode === 'rect' && n === 2) {
      const [a, b] = this.points;
      this.emit({ kind: 'rect', x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) });
    } else if (this.mode === 'circle' && n === 2) {
      const [a, b] = this.points;
      this.emit({ kind: 'circle', cx: a.x, cy: a.y, r: Math.max(Math.hypot(b.x - a.x, b.y - a.y), 0.5) });
    } else if (this.mode === 'polyline' && n >= 3 && p.x === this.points[0].x && p.y === this.points[0].y) {
      this.emit({ kind: 'polygon', pts: this.points.slice(0, -1), closed: true });
    }
  }

  hover(e: MouseEvent, camera: THREE.PerspectiveCamera, canvas: HTMLCanvasElement): void {
    const p = this.coordsFrom(e, camera, canvas);
    this.onMove?.(p);
  }

  endPolyline(): void {
    if (!this.active()) return;
    if (this.mode === 'polyline' && this.points.length >= 3) {
      this.emit({ kind: 'polygon', pts: [...this.points], closed: true });
    }
  }

  private emit(shape: Shape2): void {
    this.points = [];
    this.clearPreview();
    this.onShape?.(shape);
  }

  private updatePreview(): void {
    this.clearPreview();
    if (!this.plane || !this.points.length || !this.scene) return;
    const o = new THREE.Vector3(this.plane.origin.x, this.plane.origin.y, this.plane.origin.z);
    const u = new THREE.Vector3(this.plane.u.x, this.plane.u.y, this.plane.u.z);
    const v = new THREE.Vector3(this.plane.v.x, this.plane.v.y, this.plane.v.z);
    const toWorld = (p: Vec2) => o.clone().addScaledVector(u, p.x).addScaledVector(v, p.y);
    const pts = this.points.map(toWorld);
    if (pts.length >= 2) {
      this.preview = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color: 0x66ddff })
      );
      this.preview.renderOrder = 5;
      this.scene.add(this.preview);
    }
  }
}
