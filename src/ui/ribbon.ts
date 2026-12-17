export interface RibbonButton {
  id: string;
  label: string;
  icon?: string;
  action: () => void;
}

export interface RibbonGroup {
  title: string;
  buttons: RibbonButton[];
}

export interface RibbonTab {
  id: string;
  title: string;
  groups: RibbonGroup[];
}

export class Ribbon {
  private tabsEl: HTMLElement;
  private panelEl: HTMLElement;
  private activeTab = '';

  constructor(private root: HTMLElement, private tabs: RibbonTab[]) {
    this.tabsEl = document.createElement('div');
    this.tabsEl.className = 'ribbon-tabs';
    this.panelEl = document.createElement('div');
    this.panelEl.className = 'ribbon-panel';
    this.root.append(this.tabsEl, this.panelEl);
    for (const tab of tabs) {
      const b = document.createElement('button');
      b.textContent = tab.title;
      b.dataset.tab = tab.id;
      b.onclick = () => this.setTab(tab.id);
      this.tabsEl.appendChild(b);
    }
    this.setTab(tabs[0]?.id ?? '');
  }

  setTab(id: string): void {
    this.activeTab = id;
    for (const b of this.tabsEl.querySelectorAll('button')) {
      b.classList.toggle('active', (b as HTMLElement).dataset.tab === id);
    }
    this.panelEl.innerHTML = '';
    const tab = this.tabs.find(t => t.id === id);
    if (!tab) return;
    for (const group of tab.groups) {
      const g = document.createElement('div');
      g.className = 'ribbon-group';
      const title = document.createElement('div');
      title.className = 'ribbon-group-title';
      title.textContent = group.title;
      const btns = document.createElement('div');
      btns.className = 'ribbon-group-buttons';
      for (const btn of group.buttons) {
        const b = document.createElement('button');
        b.className = 'ribbon-btn';
        b.innerHTML = `<span class="icon">${btn.icon ?? '▪'}</span><span class="lbl">${btn.label}</span>`;
        b.title = btn.label;
        b.id = `rb-${btn.id}`;
        b.onclick = btn.action;
        btns.appendChild(b);
      }
      g.append(btns, title);
      this.panelEl.appendChild(g);
    }
  }

  get current(): string { return this.activeTab; }
}
