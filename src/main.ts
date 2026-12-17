import * as THREE from 'three';
import { History, emptyDocument } from './core/history';
import { newPart, evaluateDocument, newDocument } from './core/model';
import type { Part, Feature, Sketch } from './core/types';
import { uid } from './core/types';
import { flatPatternSize, featureFarPlanes, featureCylinders } from './core/geometry';
import { serializeDocument, deserializeDocument, downloadFile, exportStl, openFileAsText, FILE_EXTENSION } from './core/io';
import { Viewport, type FaceCluster, type PickResult } from './viewport/viewport';
import { Ribbon, type RibbonTab } from './ui/ribbon';
import { StructureTree } from './ui/structure';
import { showDialog } from './ui/dialog';
import { SketchTool, type SketchMode } from './sketch/sketcher';

const canvas = document.getElementById('viewport') as HTMLCanvasElement;
const statusMessage = document.getElementById('status-message') as HTMLElement;
const statusCoords = document.getElementById('status-coords') as HTMLElement;
const docNameEl = document.getElementById('doc-name') as HTMLElement;
const selectionPanel = document.getElementById('selection-panel') as HTMLElement;

const history = new History(emptyDocument());
const doc = () => history.document;
const viewport = new Viewport(canvas);
const sketchTool = new SketchTool();
const tree = new StructureTree(document.getElementById('structure-pane') as HTMLElement);

let activePartId: string | null = null;
let activeSketchId: string | null = null;
let pendingMeasure: THREE.Vector3 | null = null;
void pendingMeasure;
let selectedCluster: FaceCluster | null = null;
void selectedCluster;

function activePart(): Part | null {
  return doc().parts.find(p => p.id === activePartId) ?? null;
}

function activeSketch(): Sketch | null {
  const p = activePart();
  return p?.sketches.find(s => s.id === activeSketchId) ?? null;
}

function setStatus(msg: string): void {
  statusMessage.textContent = msg;
}

function ensurePart(): Part {
  let p = activePart();
  if (!p) {
    p = newPart(`Pièce ${doc().parts.length + 1}`);
    history.commit(d => d.parts.push(p as Part));
    activePartId = p.id;
  }
  return p;
}

function refresh(): void {
  const ev = evaluateDocument(doc());
  viewport.setDocument(ev);
  viewport.setSketches(doc(), activePartId);
  viewport.setAnnotations(doc().annotations);
  tree.render(doc(), activePartId, {
    onSelectPart: id => { activePartId = id; activeSketchId = null; refresh(); },
    onDeletePart: id => {
      history.commit(d => { d.parts = d.parts.filter(p => p.id !== id); });
      if (activePartId === id) activePartId = null;
      refresh();
    },
    onTogglePart: id => {
      history.commit(d => {
        const p = d.parts.find(x => x.id === id);
        if (p) p.visible = !p.visible;
      });
      refresh();
    },
    onAddPart: () => {
      const p = newPart(`Pièce ${doc().parts.length + 1}`);
      history.commit(d => d.parts.push(p));
      activePartId = p.id;
      refresh();
    },
    onDeleteFeature: (partId, featureId) => {
      history.commit(d => {
        const p = d.parts.find(x => x.id === partId);
        if (p) p.features = p.features.filter(f => f.id !== featureId);
      });
      refresh();
    },
    onDeleteSketch: (partId, sketchId) => {
      history.commit(d => {
        const p = d.parts.find(x => x.id === partId);
        if (!p) return;
        p.sketches = p.sketches.filter(s => s.id !== sketchId);
        p.features = p.features.filter(f => !('profileId' in f) || f.profileId !== sketchId);
      });
      if (activeSketchId === sketchId) activeSketchId = null;
      refresh();
    },
    onRenamePart: id => {
      const p = doc().parts.find(x => x.id === id);
      if (!p) return;
      const name = window.prompt('Nom de la pièce :', p.name);
      if (name) {
        history.commit(d => { const t = d.parts.find(x => x.id === id); if (t) t.name = name; });
        refresh();
      }
    }
  });
  docNameEl.textContent = doc().name;
  updateRedoUndoButtons();
}

function updateRedoUndoButtons(): void {
  (document.getElementById('qa-undo') as HTMLButtonElement).disabled = !history.canUndo();
  (document.getElementById('qa-redo') as HTMLButtonElement).disabled = !history.canRedo();
}

function stopSketchTool(): void {
  sketchTool.stop();
  viewport.setSketchPlane(null);
  selectionPanel.classList.add('hidden');
  selectionPanel.innerHTML = '';
}

async function startSketchTool(mode: SketchMode): Promise<void> {
  const part = ensurePart();
  const planeName = await showDialog('Nouvelle esquisse — plan de travail', [{
    key: 'plane', label: 'Plan', type: 'select',
    options: doc().planes.map(pl => ({ value: pl.id, label: pl.name }))
  }]);
  if (!planeName || typeof planeName.plane !== 'string') return;
  const plane = doc().planes.find(pl => pl.id === planeName.plane);
  if (!plane) return;
  const sk: Sketch = {
    id: uid('sk'),
    name: `Esquisse ${part.sketches.length + 1}`,
    planeId: plane.id,
    shapes: [],
    ownerPart: part.id
  };
  history.commit(d => {
    const p = d.parts.find(x => x.id === part.id);
    p?.sketches.push(sk);
  });
  activeSketchId = sk.id;
  sketchTool.start(viewport.scene, plane, mode, shape => {
    history.commit(d => {
      const p = d.parts.find(x => x.id === part.id);
      const s = p?.sketches.find(x => x.id === sk.id);
      s?.shapes.push(shape);
    });
    setStatus(`Forme ajoutée à ${sk.name}`);
    refresh();
  }, p => {
    statusCoords.textContent = p ? `x: ${p.x}  y: ${p.y} (mm)` : '';
  });
  viewport.setSketchPlane(plane);
  setStatus(`Esquisse ${sk.name} — mode ${mode === 'rect' ? 'rectangle (2 clics)' : mode === 'circle' ? 'cercle (centre + rayon)' : 'polyligne (clics, clic sur le 1er point pour fermer, Entrée pour terminer)'}`);
  refresh();
}

async function createExtrude(op: 'add' | 'cut'): Promise<void> {
  const part = activePart();
  const sk = activeSketch();
  if (!part || !sk || !sk.shapes.length) {
    setStatus('Sélectionnez une esquisse contenant au moins une forme.');
    return;
  }
  const r = await showDialog(op === 'add' ? 'Extruder — Ajouter matière' : 'Extruder — Enlever matière', [
    { key: 'distance', label: 'Profondeur (mm)', type: 'number', value: '20' },
    { key: 'flip', label: 'Sens inversé', type: 'checkbox', value: false },
    { key: 'midplane', label: 'Symétrique par rapport au plan', type: 'checkbox', value: false }
  ]);
  if (!r) return;
  const f: Feature = {
    id: uid('f'), kind: 'extrude',
    name: `${op === 'add' ? 'Protrusion' : 'Coupe'} ${part.features.length + 1}`,
    profileId: sk.id,
    distance: Number(r.distance) || 1,
    op, flip: Boolean(r.flip), midplane: Boolean(r.midplane), taper: 0
  };
  history.commit(d => { d.parts.find(x => x.id === part.id)?.features.push(f); });
  setStatus(`${f.name} créée.`);
  refresh();
}

async function createRevolve(op: 'add' | 'cut'): Promise<void> {
  const part = activePart();
  const sk = activeSketch();
  if (!part || !sk || !sk.shapes.length) {
    setStatus('Sélectionnez une esquisse contenant au moins une forme.');
    return;
  }
  const r = await showDialog(op === 'add' ? 'Révolution — Ajouter matière' : 'Révolution — Enlever matière', [
    { key: 'axis', label: 'Axe de révolution', type: 'select', options: [{ value: 'u', label: 'Axe U de l\'esquisse' }, { value: 'v', label: 'Axe V de l\'esquisse' }] },
    { key: 'angle', label: 'Angle (degrés)', type: 'number', value: '360' }
  ]);
  if (!r) return;
  const f: Feature = {
    id: uid('f'), kind: 'revolve',
    name: `Révolution ${part.features.length + 1}`,
    profileId: sk.id,
    axis: (r.axis === 'v' ? 'v' : 'u'),
    angle: Number(r.angle) || 360,
    op
  };
  history.commit(d => { d.parts.find(x => x.id === part.id)?.features.push(f); });
  setStatus(`${f.name} créée.`);
  refresh();
}

async function createHole(): Promise<void> {
  const part = activePart();
  const sk = activeSketch();
  if (!part || !sk || !sk.shapes.some(s => s.kind === 'circle')) {
    setStatus('Le perçage nécessite une esquisse avec un cercle.');
    return;
  }
  const r = await showDialog('Perçage', [
    { key: 'diameter', label: 'Diamètre (mm)', type: 'number', value: '8' },
    { key: 'throughAll', label: 'Traversant', type: 'checkbox', value: true },
    { key: 'depth', label: 'Profondeur si non traversant (mm)', type: 'number', value: '20' }
  ]);
  if (!r) return;
  const f: Feature = {
    id: uid('f'), kind: 'hole',
    name: `Perçage ${part.features.length + 1}`,
    profileId: sk.id,
    diameter: Number(r.diameter) || 5,
    depth: Number(r.depth) || 10,
    throughAll: Boolean(r.throughAll),
    op: 'cut'
  };
  history.commit(d => { d.parts.find(x => x.id === part.id)?.features.push(f); });
  setStatus(`${f.name} créée.`);
  refresh();
}

async function createPattern(): Promise<void> {
  const part = activePart();
  if (!part || !part.features.some(f => f.kind !== 'pattern')) {
    setStatus('Créez d\'abord une opération à dupliquer.');
    return;
  }
  const r = await showDialog('Réseau', [
    { key: 'target', label: 'Opération source', type: 'select', options: part.features.filter(f => f.kind !== 'pattern').map(f => ({ value: f.id, label: f.name })) },
    { key: 'mode', label: 'Type', type: 'select', options: [{ value: 'linear', label: 'Linéaire' }, { value: 'circular', label: 'Circulaire' }] },
    { key: 'count', label: 'Nombre total d\'occurrences', type: 'number', value: '4' },
    { key: 'dx', label: 'Pas X (mm, réseau linéaire)', type: 'number', value: '30' },
    { key: 'dy', label: 'Pas Y (mm)', type: 'number', value: '0' },
    { key: 'dz', label: 'Pas Z (mm)', type: 'number', value: '0' },
    { key: 'angle', label: 'Pas angulaire (°, réseau circulaire)', type: 'number', value: '45' }
  ]);
  if (!r) return;
  const f: Feature = {
    id: uid('f'), kind: 'pattern',
    name: `Réseau ${part.features.length + 1}`,
    targetId: String(r.target),
    mode: r.mode === 'circular' ? 'circular' : 'linear',
    count: Math.max(2, Number(r.count) || 2),
    dx: Number(r.dx) || 0, dy: Number(r.dy) || 0, dz: Number(r.dz) || 0,
    axisPoint: { x: 0, y: 0, z: 0 },
    axisDir: { x: 0, y: 0, z: 1 },
    angle: Number(r.angle) || 45
  };
  history.commit(d => { d.parts.find(x => x.id === part.id)?.features.push(f); });
  setStatus(`${f.name} créée.`);
  refresh();
}

async function createSheetWall(): Promise<void> {
  const part = activePart();
  const sk = activeSketch();
  if (!part || !sk || !sk.shapes.length) {
    setStatus('La paroi de tôle nécessite une esquisse.');
    return;
  }
  const r = await showDialog('Tôle — Paroi', [
    { key: 'thickness', label: 'Épaisseur (mm)', type: 'number', value: '2' }
  ]);
  if (!r) return;
  const f: Feature = {
    id: uid('f'), kind: 'sheetWall',
    name: `Paroi ${part.features.length + 1}`,
    profileId: sk.id,
    thickness: Math.max(0.2, Number(r.thickness) || 2),
    flip: false
  };
  history.commit(d => { d.parts.find(x => x.id === part.id)?.features.push(f); });
  setStatus(`${f.name} créée.`);
  refresh();
}

async function createFlange(): Promise<void> {
  const part = activePart();
  if (!part) return;
  const walls = part.features.filter((f): f is Extract<Feature, { kind: 'sheetWall' }> => f.kind === 'sheetWall');
  if (!walls.length) {
    setStatus('Créez d\'abord une paroi de tôle.');
    return;
  }
  const r = await showDialog('Tôle — Flange', [
    { key: 'wall', label: 'Paroi de base', type: 'select', options: walls.map(w => ({ value: w.id, label: w.name })) },
    { key: 'edge', label: 'Arête', type: 'select', options: [
      { value: 'u0', label: 'Bord U min (gauche)' }, { value: 'u1', label: 'Bord U max (droite)' },
      { value: 'v0', label: 'Bord V min (bas)' }, { value: 'v1', label: 'Bord V max (haut)' }
    ] },
    { key: 'angle', label: 'Angle (90° = perpendiculaire)', type: 'number', value: '90' },
    { key: 'length', label: 'Longueur (mm)', type: 'number', value: '20' },
    { key: 'radius', label: 'Rayon de pliage (mm)', type: 'number', value: '2' }
  ]);
  if (!r) return;
  const f: Feature = {
    id: uid('f'), kind: 'sheetFlange',
    name: `Flange ${part.features.length + 1}`,
    wallId: String(r.wall),
    edge: r.edge as 'u0' | 'u1' | 'v0' | 'v1',
    angle: Math.min(180, Math.max(0, Number(r.angle) || 90)),
    length: Number(r.length) || 20,
    radius: Number(r.radius) || 2,
    flip: false
  };
  history.commit(d => { d.parts.find(x => x.id === part.id)?.features.push(f); });
  setStatus(`${f.name} créée.`);
  refresh();
}

function computeFlatPattern(): void {
  const part = activePart();
  const sk = activeSketch();
  if (!part || !sk) {
    setStatus('Sélectionnez une pièce de tôle avec son esquisse.');
    return;
  }
  const size = flatPatternSize(sk, part.features);
  if (!size) {
    setStatus('Aucune paroi de tôle trouvée.');
    return;
  }
  setStatus(`Dépliage : ${size.width.toFixed(1)} × ${size.height.toFixed(1)} mm (K=0,5)`);
}

async function transformPart(): Promise<void> {
  const part = activePart();
  if (!part) {
    setStatus('Sélectionnez une pièce dans la structure.');
    return;
  }
  const r = await showDialog(`Déplacer / Pivoter — ${part.name}`, [
    { key: 'dx', label: 'Translation X (mm)', type: 'number', value: '0' },
    { key: 'dy', label: 'Translation Y (mm)', type: 'number', value: '0' },
    { key: 'dz', label: 'Translation Z (mm)', type: 'number', value: '0' },
    { key: 'rx', label: 'Rotation X (°)', type: 'number', value: '0' },
    { key: 'ry', label: 'Rotation Y (°)', type: 'number', value: '0' },
    { key: 'rz', label: 'Rotation Z (°)', type: 'number', value: '0' }
  ]);
  if (!r) return;
  history.commit(d => {
    const p = d.parts.find(x => x.id === part.id);
    if (!p) return;
    p.position = {
      x: p.position.x + Number(r.dx || 0),
      y: p.position.y + Number(r.dy || 0),
      z: p.position.z + Number(r.dz || 0)
    };
    p.rotationDeg = {
      x: p.rotationDeg.x + Number(r.rx || 0),
      y: p.rotationDeg.y + Number(r.ry || 0),
      z: p.rotationDeg.z + Number(r.rz || 0)
    };
  });
  refresh();
}

function showFacePanel(pick: PickResult): void {
  const part = doc().parts.find(p => p.id === pick.partId);
  if (!part) return;
  const farPlanes = featureFarPlanes(part, id => doc().planes.find(pl => pl.id === id));
  const cyls = featureCylinders(part, id => doc().planes.find(pl => pl.id === id));
  selectionPanel.innerHTML = '';
  selectionPanel.classList.remove('hidden');
  const title = document.createElement('h3');
  title.textContent = 'Sélection';
  selectionPanel.appendChild(title);

  let handled = false;
  if (pick.cluster) {
    const cl = pick.cluster;
    const pt = cl.planePoint;
    for (const fp of farPlanes) {
      const same = Math.abs(cl.normal.dot(fp.normal)) > 0.99 &&
        Math.abs(new THREE.Vector3(pt.x, pt.y, pt.z).clone().sub(fp.point).dot(fp.normal)) < 0.6;
      if (!same) continue;
      handled = true;
      const label = document.createElement('p');
      label.textContent = `Face de « ${fp.feature.name} »`;
      const input = document.createElement('input');
      input.type = 'number';
      input.step = '0.1';
      input.placeholder = 'Déplacement (mm)';
      const apply = document.createElement('button');
      apply.textContent = 'Déplacer la face';
      apply.onclick = () => {
        const delta = Number(input.value) || 0;
        history.commit(d => {
          const p = d.parts.find(x => x.id === part.id);
          const f = p?.features.find(x => x.id === fp.feature.id);
          if (!f) return;
          if (f.kind === 'extrude') {
            const dirMatches = cl.normal.dot(new THREE.Vector3(fp.normal.x, fp.normal.y, fp.normal.z)) > 0;
            const sign = dirMatches ? 1 : -1;
            if (f.midplane) f.distance = Math.abs(f.distance) + 2 * delta * sign;
            else f.distance = f.distance + delta * sign;
          } else if (f.kind === 'hole') {
            const downMatches = cl.normal.dot(new THREE.Vector3(fp.normal.x, fp.normal.y, fp.normal.z)) < 0;
            f.depth = Math.max(0.1, f.depth + (downMatches ? delta : -delta));
          }
        });
        setStatus(`Face de « ${fp.feature.name} » déplacée de ${Number(input.value)} mm.`);
        refresh();
      };
      selectionPanel.append(label, input, apply);
      break;
    }
    if (!handled) {
      for (const c of cyls) {
        const axis = new THREE.Vector3(c.axis.x, c.axis.y, c.axis.z);
        const point = new THREE.Vector3(c.point.x, c.point.y, c.point.z);
        const rel = pick.point.clone().sub(point);
        const radial = rel.sub(axis.clone().multiplyScalar(rel.dot(axis)));
        const isCyl = Math.abs(radial.length() - c.radius) < 0.4 && Math.abs(Math.abs(cl.normal.dot(radial.normalize())) - 1) > 0.99 - 0.05;
        if (!isCyl) continue;
        handled = true;
        const label = document.createElement('p');
        label.textContent = `Perçage « ${c.feature.name} » (⌀ ${(c.radius * 2).toFixed(2)} mm)`;
        const input = document.createElement('input');
        input.type = 'number';
        input.placeholder = 'Nouveau diamètre (mm)';
        const apply = document.createElement('button');
        apply.textContent = 'Modifier le diamètre';
        apply.onclick = () => {
          const d = Number(input.value);
          if (!d || d <= 0) return;
          history.commit(dd => {
            const p = dd.parts.find(x => x.id === part.id);
            const f = p?.features.find(x => x.id === c.feature.id);
            if (f && f.kind === 'hole') f.diameter = d;
          });
          setStatus(`Diamètre de « ${c.feature.name} » : ${d} mm.`);
          refresh();
        };
        selectionPanel.append(label, input, apply);
        break;
      }
    }
  }
  if (!handled) {
    const info = document.createElement('p');
    info.textContent = 'Point mesuré à ce clic. Utilisez « Mesurer » pour une cote.';
    selectionPanel.appendChild(info);
    const measureBtn = document.createElement('button');
    measureBtn.textContent = 'Mesurer depuis ce point';
    measureBtn.onclick = () => { pendingMeasure = pick.point.clone(); setStatus('Cliquez le second point à mesurer.'); };
    selectionPanel.appendChild(measureBtn);
  }
  const closeBtn = document.createElement('button');
  closeBtn.textContent = 'Fermer';
  closeBtn.className = 'close';
  closeBtn.onclick = () => {
    selectionPanel.classList.add('hidden');
    viewport.highlight(null);

  };
  selectionPanel.appendChild(closeBtn);
}

viewport.onPick = r => {
  if (r) {

    viewport.highlight(r.cluster);
    showFacePanel(r);
  } else {
    selectionPanel.classList.add('hidden');
    viewport.highlight(null);

  }
};
viewport.onHoverCoords = p => {
  if (!sketchTool.active() && p) statusCoords.textContent = `x: ${p.x.toFixed(1)}  y: ${p.y.toFixed(1)}  z: ${p.z.toFixed(1)}`;
};

canvas.addEventListener('click', e => {
  if (sketchTool.active()) sketchTool.pick(e, viewport.camera, canvas);
});
canvas.addEventListener('mousemove', e => {
  if (sketchTool.active()) sketchTool.hover(e, viewport.camera, canvas);
});
canvas.addEventListener('dblclick', () => {
  if (sketchTool.active() && sketchTool.currentMode() === 'polyline') sketchTool.endPolyline();
});

async function measure(): Promise<void> {
  pendingMeasure = null;
  setStatus('Mesure : cliquez le premier point sur une pièce.');
  const first = await waitPick();
  if (!first) { setStatus('Mesure annulée.'); return; }
  setStatus('Mesure : cliquez le second point.');
  const second = await waitPick();
  if (!second) { setStatus('Mesure annulée.'); return; }
  const dist = first.point.distanceTo(second.point);
  history.commit(d => {
    d.annotations.push({
      id: uid('an'), kind: 'distance',
      a: { x: first.point.x, y: first.point.y, z: first.point.z },
      b: { x: second.point.x, y: second.point.y, z: second.point.z },
      text: `${dist.toFixed(2)} mm`
    });
  });
  setStatus(`Distance : ${dist.toFixed(2)} mm`);
  refresh();
}

function waitPick(): Promise<PickResult | null> {
  return new Promise(resolve => {
    const prev = viewport.onPick;
    viewport.onPick = r => {
      viewport.onPick = prev;
      if (r) {

        viewport.highlight(r.cluster);
      }
      resolve(r);
    };
  });
}

async function addNote(): Promise<void> {
  setStatus('Note : cliquez un point pour placer l\'annotation.');
  const r = await waitPick();
  if (!r) { setStatus('Note annulée.'); return; }
  const text = window.prompt('Texte de la note :', 'Note');
  if (!text) return;
  history.commit(d => {
    d.annotations.push({
      id: uid('an'), kind: 'note',
      a: { x: r.point.x, y: r.point.y, z: r.point.z },
      text
    });
  });
  refresh();
}

async function setSection(): Promise<void> {
  const r = await showDialog('Plan de coupe', [
    { key: 'enabled', label: 'Activer', type: 'checkbox', value: true },
    { key: 'axis', label: 'Axe', type: 'select', options: [
      { value: 'x', label: 'X' }, { value: 'y', label: 'Y' }, { value: 'z', label: 'Z' }
    ] },
    { key: 'pos', label: 'Position (mm)', type: 'number', value: '0' }
  ]);
  if (!r) return;
  viewport.setSection(Boolean(r.enabled), (r.axis as 'x' | 'y' | 'z'), Number(r.pos) || 0);
  setStatus(Boolean(r.enabled) ? 'Plan de coupe actif.' : 'Plan de coupe désactivé.');
}

function ribbonTabs(): RibbonTab[] {
  return [
    {
      id: 'fichier', title: 'Fichier', groups: [
        { title: 'Session', buttons: [
          { id: 'new', label: 'Nouveau', icon: '📄', action: async () => {
            const name = window.prompt('Nom de la session :', 'Nouvelle session');
            if (name === null) return;
            history.replace(newDocument(name));
            activePartId = null;
            activeSketchId = null;
            refresh();
            setStatus('Nouvelle session créée.');
          } },
          { id: 'open', label: 'Charger', icon: '📂', action: async () => {
            const f = await openFileAsText(`.${FILE_EXTENSION},.json`);
            if (!f) return;
            try {
              history.replace(deserializeDocument(f.text));
              activePartId = doc().parts[0]?.id ?? null;
              refresh();
              setStatus(`Modèle « ${f.name} » chargé.`);
            } catch (err) {
              setStatus(`Erreur de chargement : ${String(err)}`);
            }
          } },
          { id: 'save', label: 'Sauvegarder', icon: '💾', action: () => {
            downloadFile(`${doc().name}.${FILE_EXTENSION}`, serializeDocument(doc()));
            setStatus('Modèle sauvegardé.');
          } },
          { id: 'stl', label: 'Exporter STL', icon: '△', action: () => {
            downloadFile(`${doc().name}.stl`, exportStl(doc()), 'model/stl');
            setStatus('Export STL effectué.');
          } }
        ] }
      ]
    },
    {
      id: 'esquisse', title: 'Esquisse', groups: [
        { title: 'Profils et plans de travail', buttons: [
          { id: 'sk-rect', label: 'Rectangle', icon: '▭', action: () => startSketchTool('rect') },
          { id: 'sk-circle', label: 'Cercle', icon: '◯', action: () => startSketchTool('circle') },
          { id: 'sk-poly', label: 'Polyligne', icon: '⌂', action: () => startSketchTool('polyline') },
          { id: 'sk-stop', label: 'Terminer l\'esquisse', icon: '✓', action: () => {
            sketchTool.endPolyline();
            stopSketchTool();
            setStatus('Esquisse terminée.');
          } }
        ] }
      ]
    },
    {
      id: 'modeliser', title: 'Modéliser', groups: [
        { title: 'Usinage de pièces', buttons: [
          { id: 'extrude-add', label: 'Extruder (ajouter)', icon: '⬆', action: () => createExtrude('add') },
          { id: 'extrude-cut', label: 'Extruder (enlever)', icon: '⬇', action: () => createExtrude('cut') },
          { id: 'revolve-add', label: 'Révolution (ajouter)', icon: '⟳', action: () => createRevolve('add') },
          { id: 'revolve-cut', label: 'Révolution (enlever)', icon: '⟲', action: () => createRevolve('cut') },
          { id: 'hole', label: 'Perçage', icon: '⊙', action: () => createHole() },
          { id: 'pattern', label: 'Réseau', icon: '⋯', action: () => createPattern() }
        ] }
      ]
    },
    {
      id: 'modifier3d', title: 'Modifier 3D', groups: [
        { title: 'Modification directe', buttons: [
          { id: 'sel-info', label: 'Sélectionner une face', icon: '🖱', action: () => setStatus('Cliquez une face : déplacement de face ou diamètre dans le panneau.') },
          { id: 'move-part', label: 'Déplacer / Pivoter pièce', icon: '✥', action: () => transformPart() }
        ] }
      ]
    },
    {
      id: 'toles', title: 'Tôles', groups: [
        { title: 'SheetMetal', buttons: [
          { id: 'sheet-wall', label: 'Paroi', icon: '▭', action: () => createSheetWall() },
          { id: 'sheet-flange', label: 'Flange', icon: '∟', action: () => createFlange() },
          { id: 'sheet-flat', label: 'Dépliage', icon: '📏', action: () => computeFlatPattern() }
        ] }
      ]
    },
    {
      id: 'annotation', title: 'Annotation', groups: [
        { title: 'Base', buttons: [
          { id: 'measure', label: 'Mesurer', icon: '↔', action: () => measure() },
          { id: 'note', label: 'Note', icon: '📝', action: () => addNote() }
        ] }
      ]
    },
    {
      id: 'visualiser', title: 'Visualiser', groups: [
        { title: 'Affichage', buttons: [
          { id: 'view-shaded', label: 'Ombré', icon: '◍', action: () => viewport.setDisplayMode('shaded') },
          { id: 'view-edges', label: 'Ombré + arêtes', icon: '◔', action: () => viewport.setDisplayMode('shadedEdges') },
          { id: 'view-wire', label: 'Filaire', icon: '◌', action: () => viewport.setDisplayMode('wireframe') },
          { id: 'section', label: 'Plan de coupe', icon: '✂', action: () => setSection() }
        ] },
        { title: 'Vues standard', buttons: [
          { id: 'v-iso', label: 'Isométrique', icon: '◈', action: () => viewport.setView('iso') },
          { id: 'v-front', label: 'Face', icon: '▣', action: () => viewport.setView('front') },
          { id: 'v-top', label: 'Dessus', icon: '▤', action: () => viewport.setView('top') },
          { id: 'v-right', label: 'Droite', icon: '▥', action: () => viewport.setView('right') },
          { id: 'v-frame', label: 'Cadrer', icon: '⤢', action: () => viewport.frameAll() }
        ] }
      ]
    }
  ];
}

new Ribbon(document.getElementById('ribbon') as HTMLElement, ribbonTabs());

(document.getElementById('qa-new') as HTMLElement).onclick = () => {
  history.replace(newDocument('Sans nom'));
  activePartId = null;
  activeSketchId = null;
  refresh();
};
(document.getElementById('qa-undo') as HTMLElement).onclick = () => {
  if (history.undo()) { refresh(); setStatus('Annulé.'); }
};
(document.getElementById('qa-redo') as HTMLElement).onclick = () => {
  if (history.redo()) { refresh(); setStatus('Rétabli.'); }
};
(document.getElementById('qa-save') as HTMLElement).onclick = () => {
  downloadFile(`${doc().name}.${FILE_EXTENSION}`, serializeDocument(doc()));
  setStatus('Modèle sauvegardé.');
};
(document.getElementById('qa-open') as HTMLElement).onclick = async () => {
  const f = await openFileAsText(`.${FILE_EXTENSION},.json`);
  if (!f) return;
  try {
    history.replace(deserializeDocument(f.text));
    activePartId = doc().parts[0]?.id ?? null;
    refresh();
    setStatus(`Modèle « ${f.name} » chargé.`);
  } catch (err) {
    setStatus(`Erreur de chargement : ${String(err)}`);
  }
};

window.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    stopSketchTool();
    setStatus('Outil annulé.');
  }
  if (e.key === 'Enter' && sketchTool.active() && sketchTool.currentMode() === 'polyline') {
    sketchTool.endPolyline();
  }
});

setStatus('Prêt. Créez une pièce puis une esquisse pour démarrer.');
refresh();
