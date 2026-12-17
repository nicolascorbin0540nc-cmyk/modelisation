import * as THREE from 'three';
import type { Shape2, Sketch, WorkPlane, Feature, Part, ExtrudeFeature, HoleFeature, SheetFlangeFeature } from './types';

export const MM = 1;

export function planeMatrix(plane: WorkPlane): THREE.Matrix4 {
  const m = new THREE.Matrix4();
  const e = m.elements;
  e[0] = plane.u.x; e[1] = plane.u.y; e[2] = plane.u.z;
  e[4] = plane.v.x; e[5] = plane.v.y; e[6] = plane.v.z;
  e[8] = plane.n.x; e[9] = plane.n.y; e[10] = plane.n.z;
  e[12] = plane.origin.x; e[13] = plane.origin.y; e[14] = plane.origin.z;
  return m;
}

export function shape2ToThree(shape: Shape2): THREE.Shape {
  if (shape.kind === 'circle') {
    const p = new THREE.Path();
    p.absarc(shape.cx, shape.cy, shape.r, 0, Math.PI * 2, false);
    return new THREE.Shape(p.getPoints(48));
  }
  if (shape.kind === 'rect') {
    const rot = shape.rot ?? 0;
    const cos = Math.cos(rot), sin = Math.sin(rot);
    const corners: [number, number][] = [
      [-shape.w / 2, -shape.h / 2], [shape.w / 2, -shape.h / 2],
      [shape.w / 2, shape.h / 2], [-shape.w / 2, shape.h / 2]
    ];
    const pts = corners.map(([x, y]) => ({
      x: shape.x + x * cos - y * sin,
      y: shape.y + x * sin + y * cos
    }));
    return new THREE.Shape(pts as THREE.Vector2[]);
  }
  return new THREE.Shape(shape.pts.map(p => new THREE.Vector2(p.x, p.y)));
}

export function extrudeProfileGeometry(sketch: Sketch, plane: WorkPlane, distance: number, flip: boolean, midplane: boolean): THREE.BufferGeometry | null {
  const shapes = sketch.shapes.map(shape2ToThree);
  if (!shapes.length || distance === 0) return null;
  const geo = new THREE.ExtrudeGeometry(shapes, {
    depth: Math.abs(distance),
    bevelEnabled: false,
    steps: 1
  });
  let z = 0;
  if (midplane) z = -Math.abs(distance) / 2;
  else if (flip) z = -Math.abs(distance);
  geo.translate(0, 0, z);
  geo.applyMatrix4(planeMatrix(plane));
  geo.computeVertexNormals();
  return geo;
}

export function revolveProfileGeometry(sketch: Sketch, plane: WorkPlane, axis: 'u' | 'v', angleDeg: number): THREE.BufferGeometry | null {
  const shapes = sketch.shapes;
  if (!shapes.length) return null;
  const parts: THREE.BufferGeometry[] = [];
  for (const s of shapes) {
    let outline: THREE.Vector2[];
    if (s.kind === 'circle') {
      outline = new THREE.Path().absarc(s.cx, s.cy, s.r, 0, Math.PI * 2).getPoints(48).map(p => p.clone());
    } else if (s.kind === 'rect') {
      const rot = s.rot ?? 0, cos = Math.cos(rot), sin = Math.sin(rot);
      outline = [[-s.w / 2, -s.h / 2], [s.w / 2, -s.h / 2], [s.w / 2, s.h / 2], [-s.w / 2, s.h / 2]]
        .map(([x, y]) => new THREE.Vector2(s.x + x * cos - y * sin, s.y + x * sin + y * cos));
    } else {
      outline = s.pts.map(p => new THREE.Vector2(p.x, p.y));
    }
    const lathePts = outline.map(p => new THREE.Vector2(Math.max(Math.abs(axis === 'u' ? p.y : p.x), 0.001), axis === 'u' ? p.x : p.y));
    const seg = Math.max(8, Math.round((angleDeg / 360) * 64));
    const lathe = new THREE.LatheGeometry(lathePts, seg, 0, (angleDeg * Math.PI) / 180);
    if (axis === 'u') {
      const m = new THREE.Matrix4().set(
        0, 1, 0, 0,
        1, 0, 0, 0,
        0, 0, -1, 0,
        0, 0, 0, 1
      );
      lathe.applyMatrix4(m);
    } else {
      const m = new THREE.Matrix4().set(
        1, 0, 0, 0,
        0, 1, 0, 0,
        0, 0, -1, 0,
        0, 0, 0, 1
      );
      lathe.applyMatrix4(m);
    }
    parts.push(lathe);
  }
  if (!parts.length) return null;
  const merged = mergeGeometries(parts);
  merged.applyMatrix4(planeMatrix(plane));
  merged.computeVertexNormals();
  return merged;
}

export function holeCylinderGeometry(sketch: Sketch, plane: WorkPlane, diameter: number, depth: number, throughAll: boolean): THREE.BufferGeometry | null {
  const circles = sketch.shapes.filter((s): s is Extract<Shape2, { kind: 'circle' }> => s.kind === 'circle');
  if (!circles.length) return null;
  const r = diameter / 2;
  const d = throughAll ? 10000 : depth;
  const parts = circles.map(c => {
    const g = new THREE.CylinderGeometry(r, r, d, 32, 1, true);
    g.translate(c.cx, c.cy, throughAll ? 0 : -d / 2 - 0.0001);
    return g;
  });
  const merged = mergeGeometries(parts);
  merged.applyMatrix4(planeMatrix(plane));
  merged.computeVertexNormals();
  return merged;
}

export function sheetFlangeGeometry(plane: WorkPlane, shape: Shape2, flange: SheetFlangeFeature, thickness: number): THREE.BufferGeometry | null {
  const bounds = shapeBounds(shape);
  if (!bounds) return null;
  const alongU = flange.edge === 'u0' || flange.edge === 'u1';
  const len = alongU ? bounds.vmax - bounds.vmin : bounds.umax - bounds.umin;
  const pos = flange.edge === 'u0' ? bounds.umin : flange.edge === 'u1' ? bounds.umax : flange.edge === 'v0' ? bounds.vmin : bounds.vmax;
  const centerAlong = alongU ? (bounds.umax + bounds.umin) / 2 : (bounds.vmax + bounds.vmin) / 2;
  const g = new THREE.BoxGeometry(alongU ? thickness : len, flange.length, thickness);
  const angleRad = ((180 - flange.angle) * Math.PI) / 180;
  const local = new THREE.Matrix4();
  if (alongU) {
    local.makeRotationZ(angleRad * (flange.edge === 'u0' ? -1 : 1));
    local.setPosition(pos + (flange.edge === 'u0' ? thickness / 2 : -thickness / 2), centerAlong, (flange.length / 2) * (flange.flip ? -1 : 1));
  } else {
    local.makeRotationX(angleRad * (flange.edge === 'v0' ? 1 : -1));
    local.setPosition(centerAlong, pos + (flange.edge === 'v0' ? thickness / 2 : -thickness / 2), (flange.length / 2) * (flange.flip ? -1 : 1));
  }
  if (alongU) {
    const swap = new THREE.Matrix4().set(
      0, 1, 0, 0,
      1, 0, 0, 0,
      0, 0, 1, 0,
      0, 0, 0, 1
    );
    local.premultiply(swap);
  }
  g.applyMatrix4(local);
  g.applyMatrix4(planeMatrix(plane));
  g.computeVertexNormals();
  return g;
}

export interface ShapeBounds { umin: number; umax: number; vmin: number; vmax: number }

export function shapeBounds(shape: Shape2): ShapeBounds | null {
  if (shape.kind === 'circle') {
    return { umin: shape.cx - shape.r, umax: shape.cx + shape.r, vmin: shape.cy - shape.r, vmax: shape.cy + shape.r };
  }
  if (shape.kind === 'rect') {
    const rot = shape.rot ?? 0, cos = Math.abs(Math.cos(rot)), sin = Math.abs(Math.sin(rot));
    const w = shape.w * cos + shape.h * sin, h = shape.w * sin + shape.h * cos;
    return { umin: shape.x - w / 2, umax: shape.x + w / 2, vmin: shape.y - h / 2, vmax: shape.y + h / 2 };
  }
  if (!shape.pts.length) return null;
  const xs = shape.pts.map(p => p.x), ys = shape.pts.map(p => p.y);
  return { umin: Math.min(...xs), umax: Math.max(...xs), vmin: Math.min(...ys), vmax: Math.max(...ys) };
}

export function sketchBounds(sketch: Sketch): ShapeBounds | null {
  let b: ShapeBounds | null = null;
  for (const s of sketch.shapes) {
    const sb = shapeBounds(s);
    if (!sb) continue;
    b = b ? {
      umin: Math.min(b.umin, sb.umin), umax: Math.max(b.umax, sb.umax),
      vmin: Math.min(b.vmin, sb.vmin), vmax: Math.max(b.vmax, sb.vmax)
    } : sb;
  }
  return b;
}

export function flatPatternSize(sketch: Sketch, features: Feature[]): { width: number; height: number } | null {
  const wall = features.find((f): f is Extract<Feature, { kind: 'sheetWall' }> => f.kind === 'sheetWall');
  if (!wall) return null;
  const b = sketchBounds(sketch);
  if (!b) return null;
  const kFactor = 0.5;
  let umin = b.umin, umax = b.umax, vmin = b.vmin, vmax = b.vmax;
  for (const f of features) {
    if (f.kind !== 'sheetFlange') continue;
    const alongU = f.edge === 'u0' || f.edge === 'u1';
    const dev = f.length + f.radius * ((180 - f.angle) * Math.PI / 180) * kFactor;
    if (alongU) {
      if (f.edge === 'u0') umin -= dev; else umax += dev;
    } else {
      if (f.edge === 'v0') vmin -= dev; else vmax += dev;
    }
  }
  return { width: umax - umin, height: vmax - vmin };
}

export function mergeGeometries(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let vCount = 0, iCount = 0;
  for (const g of geos) {
    if (g.index) { vCount += g.attributes.position.count; iCount += g.index.count; }
  }
  const pos = new Float32Array(vCount * 3);
  const idx = new Uint32Array(iCount);
  let vo = 0, io = 0;
  for (const g of geos) {
    const gp = g.attributes.position.array as ArrayLike<number>;
    pos.set(gp as unknown as number[], vo * 3);
    if (g.index) {
      const gi = g.index.array as ArrayLike<number>;
      for (let i = 0; i < g.index.count; i++) idx[io + i] = gi[i] + vo;
      io += g.index.count;
    }
    vo += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  if (iCount) out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeVertexNormals();
  return out;
}

export function computeVolume(geo: THREE.BufferGeometry): number {
  const pos = geo.attributes.position;
  let vol = 0;
  for (let i = 0; i < pos.count; i += 3) {
    const ax = pos.getX(i), ay = pos.getY(i), az = pos.getZ(i);
    const bx = pos.getX(i + 1), by = pos.getY(i + 1), bz = pos.getZ(i + 1);
    const cx = pos.getX(i + 2), cy = pos.getY(i + 2), cz = pos.getZ(i + 2);
    vol += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
  }
  return Math.abs(vol);
}

export interface FeaturePlaneInfo {
  feature: Feature;
  plane: WorkPlane;
  normal: THREE.Vector3;
  point: THREE.Vector3;
  role: 'far';
}

export function featureFarPlanes(part: Part, planeOf: (id: string) => WorkPlane | undefined): FeaturePlaneInfo[] {
  const out: FeaturePlaneInfo[] = [];
  for (const f of part.features) {
    if (f.kind === 'extrude') {
      const plane = planeOf((f as ExtrudeFeature).profileId);
      if (!plane) continue;
      const d = f.midplane ? Math.abs(f.distance) / 2 : Math.abs(f.distance);
      const s = f.midplane ? 1 : (f.flip ? -1 : 1);
      const n = new THREE.Vector3(plane.n.x, plane.n.y, plane.n.z).multiplyScalar(s);
      const p = new THREE.Vector3(plane.origin.x, plane.origin.y, plane.origin.z).add(n.clone().multiplyScalar(d));
      out.push({ feature: f, plane, normal: n, point: p, role: 'far' });
    }
    if (f.kind === 'hole') {
      const plane = planeOf((f as HoleFeature).profileId);
      if (!plane || f.throughAll) continue;
      const n = new THREE.Vector3(plane.n.x, plane.n.y, plane.n.z);
      const p = new THREE.Vector3(plane.origin.x, plane.origin.y, plane.origin.z).add(n.clone().multiplyScalar(-f.depth));
      out.push({ feature: f, plane, normal: n, point: p, role: 'far' });
    }
  }
  return out;
}

export function featureCylinders(part: Part, planeOf: (id: string) => WorkPlane | undefined): { feature: Feature; axis: THREE.Vector3; point: THREE.Vector3; radius: number }[] {
  const out: { feature: Feature; axis: THREE.Vector3; point: THREE.Vector3; radius: number }[] = [];
  for (const f of part.features) {
    if (f.kind !== 'hole') continue;
    const plane = planeOf((f as HoleFeature).profileId);
    if (!plane) continue;
    const sketch = part.sketches.find(s => s.id === (f as HoleFeature).profileId);
    if (!sketch) continue;
    for (const s of sketch.shapes) {
      if (s.kind !== 'circle') continue;
      const axis = new THREE.Vector3(plane.n.x, plane.n.y, plane.n.z);
      const point = new THREE.Vector3(plane.origin.x, plane.origin.y, plane.origin.z)
        .add(new THREE.Vector3(plane.u.x, plane.u.y, plane.u.z).multiplyScalar(s.cx))
        .add(new THREE.Vector3(plane.v.x, plane.v.y, plane.v.z).multiplyScalar(s.cy));
      out.push({ feature: f, axis, point, radius: s.r });
    }
  }
  return out;
}
