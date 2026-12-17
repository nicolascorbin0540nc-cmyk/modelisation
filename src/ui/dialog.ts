export interface DialogField {
  key: string;
  label: string;
  type: 'number' | 'text' | 'checkbox' | 'select';
  value?: string | boolean;
  options?: { value: string; label: string }[];
  step?: string;
}

export function showDialog(title: string, fields: DialogField[]): Promise<Record<string, string | boolean> | null> {
  return new Promise(resolve => {
    const overlay = document.createElement('div');
    overlay.className = 'dialog-overlay';
    const box = document.createElement('div');
    box.className = 'dialog';
    box.innerHTML = `<h3>${title}</h3>`;
    const inputs: Record<string, HTMLInputElement | HTMLSelectElement> = {};
    for (const f of fields) {
      const row = document.createElement('label');
      row.className = 'dialog-row';
      row.textContent = f.label;
      let input: HTMLInputElement | HTMLSelectElement;
      if (f.type === 'select') {
        const sel = document.createElement('select');
        for (const o of f.options ?? []) {
          const opt = document.createElement('option');
          opt.value = o.value;
          opt.textContent = o.label;
          sel.appendChild(opt);
        }
        if (typeof f.value === 'string') sel.value = f.value;
        input = sel;
      } else {
        input = document.createElement('input');
        input.type = f.type === 'checkbox' ? 'checkbox' : f.type === 'number' ? 'number' : 'text';
        if (f.type === 'number') input.step = f.step ?? 'any';
        if (f.type === 'checkbox') input.checked = Boolean(f.value);
        else input.value = String(f.value ?? '');
      }
      inputs[f.key] = input;
      row.appendChild(input);
      box.appendChild(row);
    }
    const actions = document.createElement('div');
    actions.className = 'dialog-actions';
    const ok = document.createElement('button');
    ok.textContent = 'OK';
    const cancel = document.createElement('button');
    cancel.textContent = 'Annuler';
    const close = (result: Record<string, string | boolean> | null) => {
      overlay.remove();
      resolve(result);
    };
    ok.onclick = () => {
      const out: Record<string, string | boolean> = {};
      for (const f of fields) {
        const el = inputs[f.key];
        out[f.key] = f.type === 'checkbox' ? (el as HTMLInputElement).checked : el.value;
      }
      close(out);
    };
    cancel.onclick = () => close(null);
    overlay.onclick = e => { if (e.target === overlay) close(null); };
    actions.append(ok, cancel);
    box.appendChild(actions);
    overlay.appendChild(box);
    document.body.appendChild(overlay);
    (inputs[fields[0]?.key] as HTMLElement | undefined)?.focus();
  });
}

export function showConfirm(message: string): Promise<boolean> {
  return showDialog(message, []).then(r => r !== null);
}
