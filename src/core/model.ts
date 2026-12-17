import * as THREE from 'three';
import { Brush, Evaluator, SUBTRACTION, ADDITION } from 'three-bvh-csg';
import type { Document, Part, Sketch, WorkPlane, Feature } from './types';
import { uid } from './types';
import { extrudeProfileGeometry, revolveProfileGeometry, holeCylinderGeometry, sheetFlangeGeometry, featureCylinders, featureFarPlanes } from './geometry';

export function defaultPlanes(): WorkPlane[] {
  return [
    { id: 'plane_xy', name: 'XY (Dessus)', origin: { x: 0, y: 0, z: 0 }, u: { x: 1, y: 0, z: 0 }, v: { x: 0, y: 1, z: 0 }, n: { x: 0, y: 0, z: 1 } },
    { id: 'plane_xz', name: 'XZ (Face)', origin: { x: 0, y: 0, z: 0 }, u: { x: 1, y: 0, z: 0 }, v: { x: 0, y: 0, z: 1 }, n: { x: 0, y: -1, z: 0 } },
    { id: 'plane_yz', name: 'YZ (Droite)', origin: { x: 0, y: 0, z: 0 }, u: { x: 0, y: 1, z: 0 }, v: { x: 0, y: 0, z: 1 }, n: { x: 1, y: 0, z: 0 } }
  ];
}

export function newDocument(name = 'Sans nom'): Document {
  return {
    name,
    planes: defaultPlanes(),
    parts: [],
    annotations: []
  };
}

export function newPart(name: string): Part {
  return {
    id: uid('part'),
    name,
    color: '#8aa4c8',
    visible: true,
    position: { x: 0, y: 0, z: 0 },
    rotationDeg: { x: 0, y: 0, z: 0 },
    sketches: [],
    features: []
  };
}

export function planeOf(doc: Document, id: string): WorkPlane | undefined {
  return doc.planes.find(p => p.id === id);
}

export function sketchOf(part: Part, id: string): Sketch | undefined {
  return part.sketches.find(s => s.id === id);
}

export interface EvaluatedPart {
  part: Part;
  geometry: THREE.BufferGeometry | null;
  volume: number;
  error?: string;
}

export interface EvaluatedDoc {
  doc: Document;
  parts: EvaluatedPart[];
  totalVolume: number;
}

const evaluator = new Evaluator();
evaluator.attributes = ['position', 'normal'];

function partTransformMatrix(part: Part): THREE.Matrix4 {
  const m = new THREE.Matrix4();
  const rot = new THREE.Euler(
    (part.rotationDeg.x * Math.PI) / 180,
    (part.rotationDeg.y * Math.PI) / 180,
    (part.rotationDeg.z * Math.PI) / 180
  );
  m.makeRotationFromEuler(rot);
  m.setPosition(part.position.x, part.position.y, part.position.z);
  return m;
}

function patternTransforms(f: Extract<Feature, { kind: 'pattern' }>): THREE.Matrix4[] {
  const out: THREE.Matrix4[] = [];
  for (let i = 1; i < Math.max(1, f.count); i++) {
    const m = new THREE.Matrix4();
    if (f.mode === 'linear') {
      m.makeTranslation(f.dx * i, f.dy * i, f.dz * i);
    } else {
      const axis = new THREE.Vector3(f.axisDir.x, f.axisDir.y, f.axisDir.z).normalize();
      const q = new THREE.Quaternion().setFromAxisAngle(axis, (f.angle * i * Math.PI) / 180);
      const pivot = new THREE.Vector3(f.axisPoint.x, f.axisPoint.y, f.axisPoint.z);
      m.makeRotationFromQuaternion(q);
      const t = pivot.clone().sub(pivot.clone().applyQuaternion(q));
      m.setPosition(t);
    }
    out.push(m);
  }
  return out;
}

function sketchPlane(part: Part, doc: Document, profileId: string): { sk: Sketch; pl: WorkPlane } | null {
  const sk = sketchOf(part, profileId);
  if (!sk) return null;
  const pl = planeOf(doc, sk.planeId);
  if (!pl) return null;
  return { sk, pl };
}

export function evaluateFeatureGeometry(f: Feature, part: Part, doc: Document): { geo: THREE.BufferGeometry | null; op: 'add' | 'cut' } | null {
  if (f.kind === 'extrude') {
    const sp = sketchPlane(part, doc, f.profileId);
    if (!sp) return null;
    return { geo: extrudeProfileGeometry(sp.sk, sp.pl, f.distance, f.flip, f.midplane), op: f.op };
  }
  if (f.kind === 'revolve') {
    const sp = sketchPlane(part, doc, f.profileId);
    if (!sp) return null;
    return { geo: revolveProfileGeometry(sp.sk, sp.pl, f.axis, f.angle), op: f.op };
  }
  if (f.kind === 'hole') {
    const sp = sketchPlane(part, doc, f.profileId);
    if (!sp) return null;
    return { geo: holeCylinderGeometry(sp.sk, sp.pl, f.diameter, f.depth, f.throughAll), op: 'cut' };
  }
  if (f.kind === 'sheetWall') {
    const sp = sketchPlane(part, doc, f.profileId);
    if (!sp) return null;
    return { geo: extrudeProfileGeometry(sp.sk, sp.pl, f.thickness, f.flip, true), op: 'add' };
  }
  if (f.kind === 'sheetFlange') {
    const wall = part.features.find((w): w is Extract<Feature, { kind: 'sheetWall' }> => w.kind === 'sheetWall' && w.id === f.wallId);
    if (!wall) return null;
    const sp = sketchPlane(part, doc, wall.profileId);
    if (!sp) return null;
    const shape = sp.sk.shapes[0];
    if (!shape) return null;
    return { geo: sheetFlangeGeometry(sp.pl, shape, f, wall.thickness), op: 'add' };
  }
  return null;
}

export function evaluatePart(part: Part, doc: Document): EvaluatedPart {
  let base: Brush | null = null;
  try {
    for (const f of part.features) {
      if (f.kind === 'pattern') {
        const target = part.features.find(t => t.id === f.targetId);
        if (!target || target.kind === 'pattern') continue;
        for (const m of patternTransforms(f)) {
          const r = evaluateFeatureGeometry(target, part, doc);
          if (!r || !r.geo) continue;
          r.geo.applyMatrix4(m);
          base = applyOp(base, r.geo, r.op);
        }
        continue;
      }
      const r = evaluateFeatureGeometry(f, part, doc);
      if (!r || !r.geo) continue;
      base = applyOp(base, r.geo, r.op);
    }
  } catch (e) {
    return { part, geometry: base?.geometry ?? null, volume: 0, error: String(e) };
  }
  if (!base) return { part, geometry: null, volume: 0 };
  const geo = base.geometry;
  geo.applyMatrix4(partTransformMatrix(part));
  return { part, geometry: geo, volume: geo ? volumeOf(geo) : 0 };
}

function applyOp(base: Brush | null, geo: THREE.BufferGeometry, op: 'add' | 'cut'): Brush | null {
  const brush = new Brush(geo);
  brush.updateMatrixWorld();
  if (!base) {
    if (op === 'cut') return null;
    return brush;
  }
  const result = evaluator.evaluate(base, brush, op === 'cut' ? SUBTRACTION : ADDITION);
  const out = new Brush(result.geometry.clone());
  out.updateMatrixWorld();
  return out;
}

export function volumeOf(geo: THREE.BufferGeometry): number {
  const pos = geo.attributes.position;
  if (!pos || !pos.count) return 0;
  const index = geo.index;
  const v = (i: number) => index ? index.getX(i) : i;
  let vol = 0;
  for (let i = 0; i + 2 < (index ? index.count : pos.count); i += 3) {
    const a = v(i), b = v(i + 1), c = v(i + 2);
    const ax = pos.getX(a), ay = pos.getY(a), az = pos.getZ(a);
    const bx = pos.getX(b), by = pos.getY(b), bz = pos.getZ(b);
    const cx = pos.getX(c), cy = pos.getY(c), cz = pos.getZ(c);
    vol += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
  }
  return Math.abs(vol);
}

export function evaluateDocument(doc: Document): EvaluatedDoc {
  const parts: EvaluatedPart[] = [];
  let total = 0;
  for (const p of doc.parts) {
    if (!p.visible) { parts.push({ part: p, geometry: null, volume: 0 }); continue; }
    const ep = evaluatePart(p, doc);
    parts.push(ep);
    total += ep.volume;
  }
  return { doc, parts, totalVolume: total };
}

export function faceContext(doc: Document, part: Part) {
  return {
    farPlanes: featureFarPlanes(part, id => planeOf(doc, id)),
    cylinders: featureCylinders(part, id => planeOf(doc, id))
  };
}
