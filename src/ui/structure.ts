import type { Document as CadDocument } from '../core/types';
import { evaluateDocument } from '../core/model';

export class StructureTree {
  private treeEl: HTMLElement;
  private volumeEl: HTMLElement;

  constructor(root: HTMLElement) {
    this.treeEl = root.querySelector('#structure-tree') as HTMLElement;
    this.volumeEl = document.createElement('div');
    this.volumeEl.className = 'structure-volume';
    root.appendChild(this.volumeEl);
  }

  render(
    doc: CadDocument,
    activePartId: string | null,
    callbacks: {
      onSelectPart: (id: string) => void;
      onDeletePart: (id: string) => void;
      onTogglePart: (id: string) => void;
      onAddPart: () => void;
      onDeleteFeature: (partId: string, featureId: string) => void;
      onDeleteSketch: (partId: string, sketchId: string) => void;
      onRenamePart: (id: string) => void;
    }
  ): void {
    this.treeEl.innerHTML = '';
    const header = document.createElement('div');
    header.className = 'tree-header';
    const add = document.createElement('button');
    add.textContent = '+ Pièce';
    add.onclick = callbacks.onAddPart;
    header.appendChild(add);
    this.treeEl.appendChild(header);

    for (const part of doc.parts) {
      const node = document.createElement('div');
      node.className = `tree-part ${part.id === activePartId ? 'active' : ''}`;
      const row = document.createElement('div');
      row.className = 'tree-row';
      const eye = document.createElement('button');
      eye.className = 'tree-eye';
      eye.textContent = part.visible ? '👁' : '−';
      eye.title = 'Afficher/Masquer';
      eye.onclick = () => callbacks.onTogglePart(part.id);
      const label = document.createElement('span');
      label.textContent = part.name;
      label.className = 'tree-label';
      label.ondblclick = () => callbacks.onRenamePart(part.id);
      const del = document.createElement('button');
      del.className = 'tree-del';
      del.textContent = '✕';
      del.title = 'Supprimer la pièce';
      del.onclick = () => callbacks.onDeletePart(part.id);
      row.append(eye, label, del);
      row.onclick = e => {
        if ((e.target as HTMLElement).tagName === 'BUTTON') return;
        callbacks.onSelectPart(part.id);
      };
      node.appendChild(row);

      const skGroup = document.createElement('div');
      skGroup.className = 'tree-sub';
      const skTitle = document.createElement('div');
      skTitle.className = 'tree-sub-title';
      skTitle.textContent = 'Esquisses';
      skGroup.appendChild(skTitle);
      for (const sk of part.sketches) {
        const r = document.createElement('div');
        r.className = 'tree-row sub';
        const s = document.createElement('span');
        s.textContent = sk.name;
        const d = document.createElement('button');
        d.className = 'tree-del';
        d.textContent = '✕';
        d.onclick = () => callbacks.onDeleteSketch(part.id, sk.id);
        r.append(s, d);
        skGroup.appendChild(r);
      }
      node.appendChild(skGroup);

      const fGroup = document.createElement('div');
      fGroup.className = 'tree-sub';
      const fTitle = document.createElement('div');
      fTitle.className = 'tree-sub-title';
      fTitle.textContent = 'Opérations';
      fGroup.appendChild(fTitle);
      for (const f of part.features) {
        const r = document.createElement('div');
        r.className = 'tree-row sub';
        const s = document.createElement('span');
        s.textContent = f.name;
        const d = document.createElement('button');
        d.className = 'tree-del';
        d.textContent = '✕';
        d.onclick = () => callbacks.onDeleteFeature(part.id, f.id);
        r.append(s, d);
        fGroup.appendChild(r);
      }
      node.appendChild(fGroup);
      this.treeEl.appendChild(node);
    }

    const ev = evaluateDocument(doc);
    this.volumeEl.textContent = `Volume total : ${ev.totalVolume.toFixed(1)} mm³`;
  }
}
