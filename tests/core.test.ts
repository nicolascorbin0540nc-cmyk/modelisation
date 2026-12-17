import { describe, it, expect } from 'vitest';
import { newDocument, newPart, evaluatePart, planeOf, volumeOf } from '../src/core/model';
import type { Part, Sketch, Document } from '../src/core/types';
import { uid } from '../src/core/types';
import { flatPatternSize } from '../src/core/geometry';
import { History } from '../src/core/history';
import { serializeDocument, deserializeDocument } from '../src/core/io';

function setup(): { doc: Document; part: Part } {
  const doc = newDocument('test');
  const part = newPart('P1');
  doc.parts.push(part);
  return { doc, part };
}

function addRectSketch(doc: Document, part: Part, w: number, h: number): Sketch {
  const sk: Sketch = {
    id: uid('sk'), name: 'Esquisse 1', planeId: 'plane_xy',
    shapes: [{ kind: 'rect', x: 0, y: 0, w, h }],
    ownerPart: part.id
  };
  part.sketches.push(sk);
  void doc;
  return sk;
}

describe('noyau géométrique', () => {
  it('extrude un rectangle au volume attendu', () => {
    const { doc, part } = setup();
    const sk = addRectSketch(doc, part, 40, 30);
    part.features.push({
      id: uid('f'), kind: 'extrude', name: 'Protrusion 1', profileId: sk.id,
      distance: 10, op: 'add', flip: false, midplane: false, taper: 0
    });
    const ev = evaluatePart(part, doc);
    expect(ev.error).toBeUndefined();
    expect(ev.volume).toBeGreaterThan(40 * 30 * 10 * 0.98);
    expect(ev.volume).toBeLessThan(40 * 30 * 10 * 1.02);
  });

  it('une coupe enlève de la matière', () => {
    const { doc, part } = setup();
    const base = addRectSketch(doc, part, 40, 30);
    part.features.push({
      id: uid('f'), kind: 'extrude', name: 'Base', profileId: base.id,
      distance: 10, op: 'add', flip: false, midplane: false, taper: 0
    });
    const pocketSketch: Sketch = {
      id: uid('sk'), name: 'Poche', planeId: 'plane_xy',
      shapes: [{ kind: 'rect', x: 0, y: 0, w: 20, h: 20 }],
      ownerPart: part.id
    };
    part.sketches.push(pocketSketch);
    part.features.push({
      id: uid('f'), kind: 'extrude', name: 'Poche', profileId: pocketSketch.id,
      distance: 5, op: 'cut', flip: false, midplane: false, taper: 0
    });
    const ev = evaluatePart(part, doc);
    const expected = 40 * 30 * 10 - 20 * 20 * 5;
    expect(ev.volume).toBeGreaterThan(expected * 0.95);
    expect(ev.volume).toBeLessThan(expected * 1.05);
  });

  it('un perçage traversant soustrait le cylindre', () => {
    const { doc, part } = setup();
    const base = addRectSketch(doc, part, 40, 40);
    part.features.push({
      id: uid('f'), kind: 'extrude', name: 'Base', profileId: base.id,
      distance: 20, op: 'add', flip: false, midplane: false, taper: 0
    });
    const holeSketch: Sketch = {
      id: uid('sk'), name: 'Trou', planeId: 'plane_xy',
      shapes: [{ kind: 'circle', cx: 0, cy: 0, r: 5 }],
      ownerPart: part.id
    };
    part.sketches.push(holeSketch);
    part.features.push({
      id: uid('f'), kind: 'hole', name: 'Trou 1', profileId: holeSketch.id,
      diameter: 10, depth: 20, throughAll: true, op: 'cut'
    });
    const ev = evaluatePart(part, doc);
    const expected = 40 * 40 * 20 - Math.PI * 25 * 20;
    expect(ev.volume).toBeGreaterThan(expected * 0.94);
    expect(ev.volume).toBeLessThan(expected * 1.06);
  });

  it('un réseau linéaire multiplie les volumes ajoutés', () => {
    const { doc, part } = setup();
    const base = addRectSketch(doc, part, 200, 60);
    part.features.push({
      id: uid('f'), kind: 'extrude', name: 'Base', profileId: base.id,
      distance: 10, op: 'add', flip: false, midplane: false, taper: 0
    });
    const bossSketch: Sketch = {
      id: uid('sk'), name: 'Tétons', planeId: 'plane_xy',
      shapes: [{ kind: 'circle', cx: 10, cy: 30, r: 5 }],
      ownerPart: part.id
    };
    part.sketches.push(bossSketch);
    const bossId = uid('f');
    part.features.push({
      id: bossId, kind: 'extrude', name: 'Teton', profileId: bossSketch.id,
      distance: 10, op: 'add', flip: false, midplane: false, taper: 0
    });
    part.features.push({
      id: uid('f'), kind: 'pattern', name: 'Réseau 1', targetId: bossId,
      mode: 'linear', count: 3, dx: 30, dy: 0, dz: 0,
      axisPoint: { x: 0, y: 0, z: 0 }, axisDir: { x: 0, y: 0, z: 1 }, angle: 0
    });
    const ev = evaluatePart(part, doc);
    const expected = 200 * 60 * 10 + 3 * Math.PI * 25 * 10;
    expect(ev.volume).toBeGreaterThan(expected * 0.94);
    expect(ev.volume).toBeLessThan(expected * 1.06);
  });

  it('révolution 360° d\'un cercle excentré donne un tore', () => {
    const { doc, part } = setup();
    const sk: Sketch = {
      id: uid('sk'), name: 'Profil tore', planeId: 'plane_xy',
      shapes: [{ kind: 'circle', cx: 0, cy: 30, r: 10 }],
      ownerPart: part.id
    };
    part.sketches.push(sk);
    part.features.push({
      id: uid('f'), kind: 'revolve', name: 'Tore', profileId: sk.id,
      axis: 'u', angle: 360, op: 'add'
    });
    const ev = evaluatePart(part, doc);
    const torus = 2 * Math.PI * Math.PI * 30 * 100;
    expect(ev.volume).toBeGreaterThan(torus * 0.8);
    expect(ev.volume).toBeLessThan(torus * 1.25);
  });

  it('calcule le dépliage de tôle', () => {
    const { doc, part } = setup();
    const sk = addRectSketch(doc, part, 50, 40);
    part.features.push({
      id: uid('f'), kind: 'sheetWall', name: 'Paroi 1', profileId: sk.id,
      thickness: 2, flip: false
    });
    part.features.push({
      id: uid('f'), kind: 'sheetFlange', name: 'Flange 1', wallId: part.features[0].id,
      edge: 'u1', angle: 90, length: 20, radius: 2, flip: false
    });
    const size = flatPatternSize(sk, part.features);
    expect(size).not.toBeNull();
    expect(size!.width).toBeGreaterThan(50);
    expect(size!.height).toBeCloseTo(40, 0);
  });
});

describe('historique', () => {
  it('annule et rétablit une modification', () => {
    const doc = newDocument('h');
    const h = new History(doc);
    h.commit(d => { d.parts.push(newPart('P1')); });
    expect(h.document.parts).toHaveLength(1);
    expect(h.canUndo()).toBe(true);
    h.undo();
    expect(h.document.parts).toHaveLength(0);
    h.redo();
    expect(h.document.parts).toHaveLength(1);
  });
});

describe('E/S', () => {
  it('sérialise et relit un document', () => {
    const doc = newDocument('io');
    const part = newPart('P1');
    doc.parts.push(part);
    addRectSketch(doc, part, 10, 10);
    const json = serializeDocument(doc);
    const back = deserializeDocument(json);
    expect(back.name).toBe('io');
    expect(back.parts[0].sketches[0].shapes[0]).toEqual({ kind: 'rect', x: 0, y: 0, w: 10, h: 10 });
    expect(back.planes.map(p => p.id)).toContain('plane_xy');
  });
});

describe('plans par défaut', () => {
  it('fournit les trois plans de travail', () => {
    const doc = newDocument();
    expect(planeOf(doc, 'plane_xy')).toBeDefined();
    expect(planeOf(doc, 'plane_xz')).toBeDefined();
    expect(planeOf(doc, 'plane_yz')).toBeDefined();
  });

  it('volumeOf sur une géométrie vide vaut 0', async () => {
    const { BufferGeometry } = await import('three');
    expect(volumeOf(new BufferGeometry())).toBe(0);
  });
});
