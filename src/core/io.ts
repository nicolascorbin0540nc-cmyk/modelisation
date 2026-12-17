import type { Document } from './types';
import { evaluateDocument } from './model';

export const FILE_EXTENSION = 'dcd';

export function serializeDocument(doc: Document): string {
  return JSON.stringify(doc, null, 2);
}

export function deserializeDocument(json: string): Document {
  const doc = JSON.parse(json) as Document;
  if (!Array.isArray(doc.parts) || !Array.isArray(doc.planes)) {
    throw new Error('Format de fichier invalide');
  }
  return doc;
}

export function downloadFile(name: string, content: string, mime = 'application/json'): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

export function exportStl(doc: Document): string {
  const ev = evaluateDocument(doc);
  const lines: string[] = ['solid directcad'];
  for (const ep of ev.parts) {
    const geo = ep.geometry;
    if (!geo) continue;
    const pos = geo.attributes.position;
    const partName = ep.part.name.replace(/[^\w\- ]/g, '_');
    for (let i = 0; i + 2 < pos.count; i += 3) {
      const ax = pos.getX(i), ay = pos.getY(i), az = pos.getZ(i);
      const bx = pos.getX(i + 1), by = pos.getY(i + 1), bz = pos.getZ(i + 1);
      const cx = pos.getX(i + 2), cy = pos.getY(i + 2), cz = pos.getZ(i + 2);
      const ux = bx - ax, uy = by - ay, uz = bz - az;
      const vx = cx - ax, vy = cy - ay, vz = cz - az;
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len; ny /= len; nz /= len;
      lines.push(`facet normal ${nx.toExponential(6)} ${ny.toExponential(6)} ${nz.toExponential(6)}`);
      lines.push('  outer loop');
      for (const [px, py, pz] of [[ax, ay, az], [bx, by, bz], [cx, cy, cz]] as const) {
        lines.push(`    vertex ${px.toExponential(6)} ${py.toExponential(6)} ${pz.toExponential(6)}`);
      }
      lines.push('  endloop');
      lines.push(`endfacet`);
      void partName;
    }
  }
  lines.push('endsolid directcad');
  return lines.join('\n');
}

export function openFileAsText(accept = '.json,.dcd'): Promise<{ name: string; text: string } | null> {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      const reader = new FileReader();
      reader.onload = () => resolve({ name: file.name, text: String(reader.result) });
      reader.onerror = () => resolve(null);
      reader.readAsText(file);
    };
    input.click();
  });
}
