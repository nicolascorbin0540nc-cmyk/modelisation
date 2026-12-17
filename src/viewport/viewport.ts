import * as THREE from 'three';
import type { Document as CadDocument, WorkPlane, Annotation } from '../core/types';
import type { EvaluatedDoc } from '../core/model';

export interface FaceCluster {
  partId: string;
  triangleIndices: number[];
  normal: THREE.Vector3;
  planePoint: THREE.Vector3;
  centroid: THREE.Vector3;
  area: number;
  kind: 'planar' | 'cylindrical';
}

export interface PickResult {
  partId: string;
  point: THREE.Vector3;
  cluster: FaceCluster | null;
}

export type DisplayMode = 'shaded' | 'wireframe' | 'shadedEdges';

export class Viewport {
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  private raycaster = new THREE.Raycaster();
  private partMeshes = new Map<string, THREE.Mesh>();
  private edgeLines = new Map<string, THREE.LineSegments>();
  private sketchGroup = new THREE.Group();
  private annotationGroup = new THREE.Group();
  private highlightMesh: THREE.Mesh;
  private grid: THREE.GridHelper;
  private planeAxes: THREE.Group;
  private target = new THREE.Vector3(0, 0, 0);
  private spherical = new THREE.Spherical(300, Math.PI / 3, Math.PI / 4);
  private mode: DisplayMode = 'shadedEdges';
  private sectionPlane: THREE.Plane | null = null;
  private clippingPlanes: THREE.Plane[] = [];
  private evDoc: EvaluatedDoc | null = null;
  private clustersByPart = new Map<string, FaceCluster[]>();
  private dragState: { button: number; lastX: number; lastY: number; moved: boolean } | null = null;

  onPick: ((r: PickResult | null) => void) | null = null;
  onHoverCoords: ((p: THREE.Vector3 | null) => void) | null = null;

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.renderer.localClippingEnabled = true;
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100000);
    this.camera.up.set(0, 0, 1);
    this.scene.background = new THREE.Color(0x2b2f36);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.1));
    const dir = new THREE.DirectionalLight(0xffffff, 1.4);
    dir.position.set(200, -300, 400);
    this.scene.add(dir);
    this.grid = new THREE.GridHelper(400, 40, 0x556677, 0x3a424d);
    this.grid.rotation.x = Math.PI / 2;
    this.scene.add(this.grid);
    this.scene.add(this.sketchGroup);
    this.scene.add(this.annotationGroup);
    this.highlightMesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({
      color: 0xffcc00, emissive: 0x554400, transparent: true, opacity: 0.85, depthTest: false
    }));
    this.highlightMesh.renderOrder = 10;
    this.highlightMesh.visible = false;
    this.scene.add(this.highlightMesh);
    this.planeAxes = new THREE.Group();
    this.scene.add(this.planeAxes);
    this.bindEvents();
    this.updateCamera();
    this.resize();
    this.animate();
  }

  private bindEvents(): void {
    this.canvas.addEventListener('mousedown', e => {
      this.dragState = { button: e.button, lastX: e.clientX, lastY: e.clientY, moved: false };
    });
    this.canvas.addEventListener('mousemove', e => {
      const ds = this.dragState;
      if (!ds) {
        const p = this.rayToGround(e);
        this.onHoverCoords?.(p);
        return;
      }
      const dx = e.clientX - ds.lastX, dy = e.clientY - ds.lastY;
      if (Math.abs(dx) + Math.abs(dy) > 2) ds.moved = true;
      if (ds.button === 1 && !e.shiftKey) this.orbit(dx, dy);
      else if ((ds.button === 1 && e.shiftKey) || ds.button === 2) this.pan(dx, dy);
      ds.lastX = e.clientX;
      ds.lastY = e.clientY;
    });
    this.canvas.addEventListener('mouseup', e => {
      const ds = this.dragState;
      this.dragState = null;
      if (ds && !ds.moved && ds.button === 0) this.pick(e);
    });
    this.canvas.addEventListener('contextmenu', e => e.preventDefault());
    this.canvas.addEventListener('wheel', e => {
      e.preventDefault();
      this.spherical.radius *= e.deltaY > 0 ? 1.12 : 0.89;
      this.spherical.radius = THREE.MathUtils.clamp(this.spherical.radius, 2, 50000);
      this.updateCamera();
    }, { passive: false });
    window.addEventListener('resize', () => this.resize());
  }

  private orbit(dx: number, dy: number): void {
    this.spherical.theta -= dx * 0.006;
    this.spherical.phi = THREE.MathUtils.clamp(this.spherical.phi - dy * 0.006, 0.02, Math.PI - 0.02);
    this.updateCamera();
  }

  private pan(dx: number, dy: number): void {
    const scale = this.spherical.radius * 0.0015;
    const right = new THREE.Vector3().setFromSpherical(this.spherical).cross(this.camera.up).normalize();
    const up = new THREE.Vector3().crossVectors(this.camera.up, right).normalize();
    this.target.addScaledVector(right, -dx * scale).addScaledVector(up, dy * scale);
    this.updateCamera();
  }

  private updateCamera(): void {
    this.camera.position.setFromSpherical(this.spherical).add(this.target);
    this.camera.lookAt(this.target);
  }

  resize(): void {
    const w = this.canvas.clientWidth || 800;
    const h = this.canvas.clientHeight || 600;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private animate = (): void => {
    requestAnimationFrame(this.animate);
    this.renderer.render(this.scene, this.camera);
  };

  private rayFromEvent(e: MouseEvent): THREE.Ray {
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    return this.raycaster.ray.clone();
  }

  private rayToGround(e: MouseEvent): THREE.Vector3 | null {
    const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
    const p = new THREE.Vector3();
    return this.rayFromEvent(e).intersectPlane(plane, p) ? p : null;
  }

  private computeClusters(partId: string, geo: THREE.BufferGeometry): FaceCluster[] {
    const pos = geo.attributes.position;
    const groups = new Map<string, FaceCluster>();
    for (let i = 0; i + 2 < pos.count; i += 3) {
      const a = new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i));
      const b = new THREE.Vector3(pos.getX(i + 1), pos.getY(i + 1), pos.getZ(i + 1));
      const c = new THREE.Vector3(pos.getX(i + 2), pos.getY(i + 2), pos.getZ(i + 2));
      const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a));
      const area2 = n.length();
      if (area2 < 1e-12) continue;
      n.divideScalar(area2);
      const d = n.dot(a);
      const key = `${n.x.toFixed(2)}|${n.y.toFixed(2)}|${n.z.toFixed(2)}|${d.toFixed(1)}`;
      let cl = groups.get(key);
      if (!cl) {
        cl = { partId, triangleIndices: [], normal: n.clone(), planePoint: a.clone(), centroid: new THREE.Vector3(), area: 0, kind: 'planar' };
        groups.set(key, cl);
      }
      cl.triangleIndices.push(i / 3);
      cl.area += area2 / 2;
      cl.centroid.add(a).add(b).add(c);
    }
    const out: FaceCluster[] = [];
    for (const cl of groups.values()) {
      cl.centroid.divideScalar(cl.triangleIndices.length * 3);
      out.push(cl);
    }
    return out;
  }

  setDocument(ev: EvaluatedDoc): void {
    this.evDoc = ev;
    this.clustersByPart.clear();
    const seen = new Set<string>();
    for (const ep of ev.parts) {
      seen.add(ep.part.id);
      let mesh = this.partMeshes.get(ep.part.id);
      const color = new THREE.Color(ep.part.color);
      if (!mesh) {
        mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({
          color, metalness: 0.1, roughness: 0.6, side: THREE.DoubleSide, clippingPlanes: this.clippingPlanes
        }));
        this.scene.add(mesh);
        this.partMeshes.set(ep.part.id, mesh);
      }
      (mesh.material as THREE.MeshStandardMaterial).color = color;
      (mesh.material as THREE.MeshStandardMaterial).clippingPlanes = this.clippingPlanes;
      mesh.geometry?.dispose();
      mesh.geometry = ep.geometry ?? new THREE.BufferGeometry();
      mesh.visible = ep.part.visible;
      let edges = this.edgeLines.get(ep.part.id);
      if (!edges) {
        edges = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x111318 }));
        this.scene.add(edges);
        this.edgeLines.set(ep.part.id, edges);
      }
      edges.visible = this.mode === 'shadedEdges' && mesh.visible;
      if (ep.geometry && this.mode === 'shadedEdges') {
        edges.geometry?.dispose();
        edges.geometry = new THREE.EdgesGeometry(ep.geometry, 25);
      }
      this.clustersByPart.set(ep.part.id, ep.geometry ? this.computeClusters(ep.part.id, ep.geometry) : []);
    }
    for (const [id, mesh] of [...this.partMeshes]) {
      if (!seen.has(id)) {
        this.scene.remove(mesh);
        this.partMeshes.delete(id);
        const el = this.edgeLines.get(id);
        if (el) { this.scene.remove(el); this.edgeLines.delete(id); }
      }
    }
  }

  setDisplayMode(mode: DisplayMode): void {
    this.mode = mode;
    for (const [id, mesh] of this.partMeshes) {
      (mesh.material as THREE.MeshStandardMaterial).wireframe = mode === 'wireframe';
      const edges = this.edgeLines.get(id);
      if (edges) edges.visible = mode === 'shadedEdges' && mesh.visible;
    }
    if (mode === 'shadedEdges' && this.evDoc) this.setDocument(this.evDoc);
  }

  setSection(enabled: boolean, axis: 'x' | 'y' | 'z', position: number, flip = false): void {
    if (!enabled) {
      this.clippingPlanes.length = 0;
      this.sectionPlane = null;
      return;
    }
    const normal = new THREE.Vector3(axis === 'x' ? 1 : 0, axis === 'y' ? 1 : 0, axis === 'z' ? 1 : 0);
    if (flip) normal.negate();
    this.sectionPlane = new THREE.Plane(normal, -position);
    this.clippingPlanes.length = 0;
    this.clippingPlanes.push(this.sectionPlane);
  }

  setSketchPlane(plane: WorkPlane | null): void {
    this.planeAxes.clear();
    if (!plane) return;
    const o = new THREE.Vector3(plane.origin.x, plane.origin.y, plane.origin.z);
    const u = new THREE.Vector3(plane.u.x, plane.u.y, plane.u.z);
    const v = new THREE.Vector3(plane.v.x, plane.v.y, plane.v.z);
    const mkLine = (a: THREE.Vector3, b: THREE.Vector3, color: number) => {
      const g = new THREE.BufferGeometry().setFromPoints([a, b]);
      return new THREE.Line(g, new THREE.LineBasicMaterial({ color }));
    };
    this.planeAxes.add(mkLine(o.clone().addScaledVector(u, -100), o.clone().addScaledVector(u, 100), 0xff5555));
    this.planeAxes.add(mkLine(o.clone().addScaledVector(v, -100), o.clone().addScaledVector(v, 100), 0x55ff55));
  }

  setSketches(doc: CadDocument, activePartId: string | null): void {
    this.sketchGroup.clear();
    for (const part of doc.parts) {
      if (part.id !== activePartId) continue;
      const pl = doc.planes.find(p => p.id === '') ?? null;
      void pl;
      for (const sk of part.sketches) {
        const plane = doc.planes.find(p => p.id === sk.planeId);
        if (!plane) continue;
        const o = new THREE.Vector3(plane.origin.x, plane.origin.y, plane.origin.z);
        const u = new THREE.Vector3(plane.u.x, plane.u.y, plane.u.z);
        const v = new THREE.Vector3(plane.v.x, plane.v.y, plane.v.z);
        const toWorld = (x: number, y: number) => o.clone().addScaledVector(u, x).addScaledVector(v, y);
        for (const s of sk.shapes) {
          let pts: THREE.Vector3[] = [];
          if (s.kind === 'circle') {
            for (let i = 0; i <= 48; i++) {
              const a = (i / 48) * Math.PI * 2;
              pts.push(toWorld(s.cx + s.r * Math.cos(a), s.cy + s.r * Math.sin(a)));
            }
          } else if (s.kind === 'rect') {
            const rot = s.rot ?? 0, cos = Math.cos(rot), sin = Math.sin(rot);
            const cs: [number, number][] = [[-s.w / 2, -s.h / 2], [s.w / 2, -s.h / 2], [s.w / 2, s.h / 2], [-s.w / 2, s.h / 2], [-s.w / 2, -s.h / 2]];
            pts = cs.map(([x, y]) => toWorld(s.x + x * cos - y * sin, s.y + x * sin + y * cos));
          } else {
            pts = s.pts.map(p => toWorld(p.x, p.y));
            if (s.pts.length > 2) pts.push(pts[0].clone());
          }
          const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x66ddff }));
          this.sketchGroup.add(line);
        }
      }
    }
  }

  setAnnotations(annotations: Annotation[]): void {
    this.annotationGroup.clear();
    for (const an of annotations) {
      const a = new THREE.Vector3(an.a.x, an.a.y, an.a.z);
      if (an.kind === 'note') {
        this.addLabel(a, an.text, 0xffffff);
        continue;
      }
      if (!an.b) continue;
      const b = new THREE.Vector3(an.b.x, an.b.y, an.b.z);
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([a, b]),
        new THREE.LineBasicMaterial({ color: 0xffee55 })
      );
      this.annotationGroup.add(line);
      const dist = a.distanceTo(b);
      this.addLabel(a.clone().add(b).multiplyScalar(0.5), an.text || `${dist.toFixed(2)} mm`, 0xffee55);
    }
  }

  private addLabel(p: THREE.Vector3, text: string, color: number): void {
    const cv = document.createElement('canvas');
    cv.width = 256; cv.height = 64;
    const ctx = cv.getContext('2d')!;
    ctx.fillStyle = 'rgba(20,22,26,0.85)';
    ctx.fillRect(0, 0, 256, 64);
    ctx.strokeStyle = `#${color.toString(16).padStart(6, '0')}`;
    ctx.strokeRect(1, 1, 254, 62);
    ctx.fillStyle = '#ffffff';
    ctx.font = '28px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 128, 34);
    const tex = new THREE.CanvasTexture(cv);
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false }));
    sprite.scale.set(40, 10, 1);
    sprite.position.copy(p);
    this.annotationGroup.add(sprite);
  }

  highlight(cluster: FaceCluster | null): void {
    if (!cluster) {
      this.highlightMesh.visible = false;
      return;
    }
    const mesh = this.partMeshes.get(cluster.partId);
    if (!mesh) return;
    const pos = mesh.geometry.attributes.position;
    const verts: number[] = [];
    for (const ti of cluster.triangleIndices) {
      const i = ti * 3;
      for (let k = 0; k < 3; k++) {
        verts.push(pos.getX(i + k), pos.getY(i + k), pos.getZ(i + k));
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    this.highlightMesh.geometry.dispose();
    this.highlightMesh.geometry = g;
    this.highlightMesh.visible = true;
  }

  private pick(e: MouseEvent): void {
    const ray = this.rayFromEvent(e);
    this.raycaster.ray.copy(ray);
    const meshes = [...this.partMeshes.values()].filter(m => m.visible);
    const hits = this.raycaster.intersectObjects(meshes, false);
    if (!hits.length) {
      this.onPick?.(null);
      return;
    }
    const hit = hits[0];
    const partId = [...this.partMeshes.entries()].find(([, m]) => m === hit.object)?.[0] ?? '';
    const faceIndex = hit.faceIndex ?? 0;
    const clusters = this.clustersByPart.get(partId) ?? [];
    let best: FaceCluster | null = null;
    for (const cl of clusters) {
      if (cl.triangleIndices.includes(faceIndex)) { best = cl; break; }
    }
    this.onPick?.({ partId, point: hit.point.clone(), cluster: best });
  }

  frameAll(): void {
    const box = new THREE.Box3();
    let any = false;
    for (const mesh of this.partMeshes.values()) {
      if (!mesh.visible || !mesh.geometry.attributes.position?.count) continue;
      box.expandByObject(mesh);
      any = true;
    }
    if (!any) return;
    box.getCenter(this.target);
    const size = box.getSize(new THREE.Vector3()).length() || 100;
    this.spherical.radius = size * 1.8;
    this.updateCamera();
  }

  setView(view: 'iso' | 'front' | 'top' | 'right'): void {
    const angles: Record<string, [number, number]> = {
      iso: [Math.PI / 3, Math.PI / 4],
      front: [Math.PI / 2, Math.PI],
      top: [0.02, Math.PI],
      right: [Math.PI / 2, Math.PI / 2]
    };
    const [phi, theta] = angles[view];
    this.spherical.phi = phi;
    this.spherical.theta = theta;
    this.updateCamera();
  }
}
