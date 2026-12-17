export interface Vec2 { x: number; y: number }
export interface Vec3 { x: number; y: number; z: number }

export interface WorkPlane {
  id: string;
  name: string;
  origin: Vec3;
  u: Vec3;
  v: Vec3;
  n: Vec3;
}

export type Shape2 =
  | { kind: 'circle'; cx: number; cy: number; r: number }
  | { kind: 'rect'; x: number; y: number; w: number; h: number; rot?: number }
  | { kind: 'polygon'; pts: Vec2[]; closed: true };

export interface Sketch {
  id: string;
  name: string;
  planeId: string;
  shapes: Shape2[];
  ownerPart: string;
}

export type BooleanOp = 'add' | 'cut';

export interface ExtrudeFeature {
  id: string;
  kind: 'extrude';
  name: string;
  profileId: string;
  distance: number;
  op: BooleanOp;
  flip: boolean;
  midplane: boolean;
  taper: number;
}

export interface RevolveFeature {
  id: string;
  kind: 'revolve';
  name: string;
  profileId: string;
  axis: 'u' | 'v';
  angle: number;
  op: BooleanOp;
}

export interface HoleFeature {
  id: string;
  kind: 'hole';
  name: string;
  profileId: string;
  diameter: number;
  depth: number;
  throughAll: boolean;
  op: 'cut';
}

export interface PatternFeature {
  id: string;
  kind: 'pattern';
  name: string;
  targetId: string;
  mode: 'linear' | 'circular';
  count: number;
  dx: number;
  dy: number;
  dz: number;
  axisPoint: Vec3;
  axisDir: Vec3;
  angle: number;
}

export interface SheetWallFeature {
  id: string;
  kind: 'sheetWall';
  name: string;
  profileId: string;
  thickness: number;
  flip: boolean;
}

export interface SheetFlangeFeature {
  id: string;
  kind: 'sheetFlange';
  name: string;
  wallId: string;
  edge: 'u0' | 'u1' | 'v0' | 'v1';
  angle: number;
  length: number;
  radius: number;
  flip: boolean;
}

export type Feature =
  | ExtrudeFeature
  | RevolveFeature
  | HoleFeature
  | PatternFeature
  | SheetWallFeature
  | SheetFlangeFeature;

export interface Part {
  id: string;
  name: string;
  color: string;
  visible: boolean;
  position: Vec3;
  rotationDeg: Vec3;
  sketches: Sketch[];
  features: Feature[];
}

export interface Annotation {
  id: string;
  kind: 'distance' | 'note';
  a: Vec3;
  b?: Vec3;
  text: string;
  partId?: string;
}

export interface Document {
  name: string;
  planes: WorkPlane[];
  parts: Part[];
  annotations: Annotation[];
}

export function uid(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}`;
}
