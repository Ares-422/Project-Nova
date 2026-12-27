// src/ui/debug/DebugShell.js
//
// Layout of the debug panel: icon rail (pages) → view switcher → one view at a time,
// a status bar with global actions, and a command search (Ctrl+K).
// DebugSystem builds the controls; this file only decides where they live.

const PAGE_KEY = 'nova.debug.tab';
const VIEW_KEY = 'nova.debug.view.';

// Simple 24×24 line icons.
const ICONS = {
  debug: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20c1-4 4-6 7.5-6s6.5 2 7.5 6"/>',
  poses: '<circle cx="12" cy="4.5" r="2"/><path d="M5 9l7 1 7-1M12 10v5m0 0l-4 6m4-6l4 6"/>',
  animations:
    '<path d="M3 6h18M3 12h18M3 18h18"/><circle cx="8" cy="6" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="10" cy="18" r="2"/>',
  vfx: '<path d="M11 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2zM18.5 16v5M16 18.5h5"/>',
  shader: '<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5v17a8.5 8.5 0 000-17z" fill="currentColor"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l5 5"/>',
};
const icon = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;

export const PAGES = [
  ['debug', 'Avatar'],
  ['poses', 'Poses'],
  ['animations', 'Timeline'],
  ['vfx', 'Effects'],
  ['shader', 'Shader'],
];

function node(tag, className = '', text = '') {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

function button(className, text, onClick) {
  const element = node('button', className, text);
  element.type = 'button';
  element.addEventListener('click', onClick);
  return element;
}

const titleOf = (section) => section.querySelector(':scope > summary')?.textContent ?? '';

/** Turns a collapsible section into a static block with a heading. */
function block(section) {
  section.open = true;
  section.classList.add('dbg-block');
  section.querySelector(':scope > summary')?.addEventListener('click', (e) => e.preventDefault());
  return section;
}

// ---------------------------------------------------------------- page layouts
// Each returns [[viewName, element], …] from the sections DebugSystem built.

function sectionViews(staging, spec) {
  const sections = [...staging.querySelectorAll(':scope > details.debug-section')];
  return spec
    .map(([name, titles]) => {
      const view = node('div');
      for (const title of titles) {
        const section = sections.find((s) => titleOf(s) === title);
        if (section) view.appendChild(block(section));
      }
      return [name, view];
    })
    .filter(([, view]) => view.children.length);
}

// Clickable figure that picks which bone sliders are shown. Seen from the front,
// so the avatar's left side is on the right of the screen.
const FIGURE = {
  Head: '<circle cx="60" cy="22" r="15"/>',
  'Upper Body': '<rect x="42" y="42" width="36" height="42" rx="9"/>',
  Arm: '<path d="M38 46L20 96l9 4 14-38zM82 46l18 50-9 4-14-38z"/>',
  Hand: '<circle cx="22" cy="109" r="8"/><circle cx="98" cy="109" r="8"/>',
  Finger:
    '<rect x="14" y="120" width="16" height="10" rx="5"/><rect x="90" y="120" width="16" height="10" rx="5"/>',
  'Lower Body': '<rect x="43" y="87" width="34" height="18" rx="7"/>',
  Leg: '<path d="M44 108h14l-2 66H45zM62 108h14l-1 66H64z"/>',
};

function bodyPicker(groups) {
  const wrap = node('div', 'dbg-picker');
  wrap.innerHTML = `<svg viewBox="0 0 120 178" aria-hidden="true">${Object.entries(FIGURE)
    .map(([part, shape]) => `<g data-part="${part}">${shape}</g>`)
    .join('')}</svg>`;
  const list = node('div', 'dbg-parts');
  const stage = node('div', 'dbg-picked');
  const byName = new Map(groups.map((g) => [titleOf(g), g]));
  const chips = new Map();
  const pick = (name) => {
    for (const [part, group] of byName) {
      group.hidden = part !== name;
      chips.get(part).classList.toggle('active', part === name);
      chips.get(part).setAttribute('aria-pressed', String(part === name));
    }
    for (const g of wrap.querySelectorAll('g')) g.classList.toggle('active', g.dataset.part === name);
  };
  for (const [name, group] of byName) {
    group.open = true;
    chips.set(
      name,
      button('dbg-part', name, () => pick(name)),
    );
    list.appendChild(chips.get(name));
    stage.appendChild(group);
  }
  for (const g of wrap.querySelectorAll('g')) {
    if (byName.has(g.dataset.part)) g.addEventListener('click', () => pick(g.dataset.part));
    else g.remove();
  }
  wrap.appendChild(list);
  if (groups.length) pick(titleOf(groups[0]));
  return [wrap, stage];
}

/** Master-detail: pose library on the left, body editor on the right. */
function poseViews(staging) {
  const section = staging.querySelector('details.debug-section');
  if (!section) return [];
  block(section);
  const children = [...section.children].slice(1); // without <summary>
  const actions = children.findIndex((c) => c.querySelector('.dbg-btn.primary'));
  const library = node('div', 'dbg-col');
  const editor = node('div', 'dbg-col');
  library.append(...children.slice(0, actions + 1));
  const rest = children.slice(actions + 1);
  const groups = rest.filter((c) => c.classList.contains('dbg-group'));
  editor.append(...rest.filter((c) => !groups.includes(c)), ...bodyPicker(groups));
  const columns = node('div', 'dbg-columns');
  columns.append(library, editor);
  section.appendChild(columns);
  const view = node('div');
  view.appendChild(section);
  return [['Editor', view]];
}

/** Timeline as a wide dock: files | tracks | keyframe and events. */
function timelineViews(staging) {
  const sections = [...staging.querySelectorAll(':scope > details.debug-section')];
  const editorSection = sections.find((s) => titleOf(s) === 'Custom animations');
  const files = sections.find((s) => s !== editorSection);
  const views = [];
  if (editorSection) {
    const groups = new Map(
      [...editorSection.querySelectorAll('details.dbg-subsection')].map((g) => [titleOf(g), g]),
    );
    const dock = node('div', 'dbg-dock');
    const columns = [
      ['Animation & files', 'Clip settings', 'Import / export'],
      ['Timeline & tracks'],
      ['Motion blocks', 'VFX events', 'Sequences'],
    ].map((titles) => {
      const column = node('div', 'dbg-col');
      column.append(...titles.map((t) => groups.get(t)).filter(Boolean));
      dock.appendChild(column);
      return column;
    });
    const keyframe = dock.querySelector('.dbg-keyframe');
    if (keyframe) columns[2].prepend(keyframe);
    views.push(['Editor', dock]);
  }
  if (files) {
    const view = node('div');
    view.appendChild(block(files));
    views.push(['Files', view]);
  }
  return views;
}

const LAYOUTS = {
  debug: (s) =>
    sectionViews(s, [
      ['Face', ['Expressions']],
      ['Bond', ['Relationship']],
      ['Motion', ['Motion Blocks']],
      ['Idle', ['Idle Animation']],
      ['Tests', ['Audio Test', 'Subtitle Test', 'WebSocket']],
    ]),
  poses: poseViews,
  animations: timelineViews,
  vfx: (s) =>
    sectionViews(s, [
      ['Scene', ['Scene FX']],
      ['Particles', ['Particle FX']],
      ['Avatar', ['Avatar FX']],
    ]),
  shader: (s) => {
    const titles = [...s.querySelectorAll(':scope > details.debug-section')].map(titleOf);
    return sectionViews(s, [
      ['Look', titles.slice(1)],
      ['Preset', titles.slice(0, 1)],
    ]);
  },
};

// ---------------------------------------------------------------- shell

export class DebugShell {
  /** @param {{onClose:Function, actions:Array<[string, Function]>}} options */
  constructor({ onClose, actions }) {
    this.root = node('div');
    this.root.id = 'debug-panel';
    this.pages = new Map();
    this.page = null;

    const rail = node('nav', 'dbg-rail');
    rail.setAttribute('role', 'tablist');
    rail.setAttribute('aria-orientation', 'vertical');
    for (const [key, label] of PAGES) {
      const tab = button('debug-tab', '', () => this.select(key));
      tab.setAttribute('role', 'tab');
      tab.innerHTML = `${icon(key)}<span>${label}</span>`;
      rail.appendChild(tab);
      this.pages.set(key, { label, tab, staging: node('div'), views: [], view: null });
    }
    const search = button('dbg-search', '', () => this.openPalette());
    search.innerHTML = `${icon('search')}<span>Search</span>`;
    search.title = 'Search and run (Ctrl+K)';
    rail.appendChild(search);

    const header = node('div', 'dbg-header');
    this.title = node('span', 'dbg-title');
    this.switcher = node('div', 'dbg-views');
    const close = button('dbg-close', '×', onClose);
    close.setAttribute('aria-label', 'Close debug panel');
    header.append(this.title, this.switcher, close);

    this.body = node('div', 'dbg-body');

    const bar = node('div', 'dbg-statusbar');
    this.stats = node('span', 'dbg-stats');
    this.stats.id = 'debug-stats';
    bar.appendChild(this.stats);
    for (const [text, run] of actions) bar.appendChild(button('dbg-btn quiet small', text, run));

    const main = node('div', 'dbg-main');
    main.append(header, this.body, bar);
    this.root.append(rail, main);
    this._buildPalette();

    this._onKey = (e) => {
      if (
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === 'k' &&
        !this.root.hidden &&
        this.root.style.display !== 'none'
      ) {
        e.preventDefault();
        this.openPalette();
      }
    };
    document.addEventListener('keydown', this._onKey);
  }

  /** Container that DebugSystem fills with the sections of one page. */
  staging(key) {
    return this.pages.get(key).staging;
  }

  /** Distributes the built sections into views and shows the last used page. */
  arrange() {
    for (const [key, page] of this.pages) {
      page.views = LAYOUTS[key](page.staging);
      if (!page.views.length) {
        const empty = node('div', 'dbg-block');
        empty.appendChild(node('div', 'dbg-empty', 'Nothing available here.'));
        page.views = [['—', empty]];
      }
      for (const [, view] of page.views) {
        view.classList.add('dbg-view');
        view.setAttribute('role', 'tabpanel');
        view.hidden = true;
        this.body.appendChild(view);
      }
      page.view = page.views[0][0];
      const saved = read(VIEW_KEY + key);
      if (page.views.some(([name]) => name === saved)) page.view = saved;
    }
    const saved = read(PAGE_KEY);
    this.select(this.pages.has(saved) ? saved : 'debug');
  }

  select(key, viewName) {
    const current = this.pages.get(key);
    this.page = key;
    if (viewName) current.view = viewName;
    for (const [pageKey, page] of this.pages) {
      page.tab.classList.toggle('active', pageKey === key);
      page.tab.setAttribute('aria-selected', String(pageKey === key));
      for (const [name, view] of page.views) view.hidden = !(pageKey === key && name === page.view);
    }
    this.title.textContent = current.label;
    this.switcher.replaceChildren();
    if (current.views.length > 1) {
      for (const [name] of current.views) {
        const item = button('dbg-viewtab', name, () => this.select(key, name));
        item.classList.toggle('active', name === current.view);
        item.setAttribute('aria-pressed', String(name === current.view));
        this.switcher.appendChild(item);
      }
    }
    this.root.dataset.page = key;
    this.root.dataset.view = current.view;
    this.body.scrollTop = 0;
    write(PAGE_KEY, key);
    write(VIEW_KEY + key, current.view);
  }

  // -------------------------------------------------------------- command search

  _buildPalette() {
    this.palette = node('div', 'dbg-palette');
    this.palette.hidden = true;
    const box = node('div', 'dbg-palette-box');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'Search and run');
    this.query = node('input');
    this.query.type = 'text';
    this.query.placeholder = 'Run a pose, animation, motion block or effect …';
    this.query.setAttribute('aria-label', 'Search commands');
    this.results = node('div', 'dbg-results');
    box.append(this.query, this.results);
    this.palette.appendChild(box);
    this.root.appendChild(this.palette);

    this.palette.addEventListener('pointerdown', (e) => {
      if (e.target === this.palette) this.closePalette();
    });
    this.query.addEventListener('input', () => this._renderResults());
    this.query.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        this.closePalette();
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        this._highlight(this.cursor + (e.key === 'ArrowDown' ? 1 : -1));
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        this.results.children[this.cursor]?.click();
      }
    });
  }

  openPalette() {
    // Lists render only what matches their filter, so clear filters first.
    for (const filter of this.root.querySelectorAll('input[type="search"]')) {
      if (!filter.value) continue;
      filter.value = '';
      filter.dispatchEvent(new Event('input'));
    }
    this.palette.hidden = false;
    this.query.value = '';
    this._renderResults();
    this.query.focus();
  }

  closePalette() {
    this.palette.hidden = true;
  }

  _renderResults() {
    const needle = this.query.value.trim().toLowerCase();
    const commands = [...this.body.querySelectorAll('[data-cmd]')]
      .filter((c) => `${c.dataset.cmdGroup} ${c.dataset.cmd}`.toLowerCase().includes(needle))
      .slice(0, 50);
    this.results.replaceChildren(
      ...commands.map((target) => {
        const item = button('dbg-result', '', () => {
          target.click();
          this.closePalette();
        });
        item.append(node('span', '', target.dataset.cmd), node('small', '', target.dataset.cmdGroup));
        return item;
      }),
    );
    if (!commands.length) this.results.appendChild(node('div', 'dbg-empty', 'No match.'));
    this._highlight(0);
  }

  _highlight(index) {
    const items = this.results.querySelectorAll('.dbg-result');
    if (!items.length) {
      this.cursor = 0;
      return;
    }
    this.cursor = (index + items.length) % items.length;
    items.forEach((item, i) => item.classList.toggle('active', i === this.cursor));
    items[this.cursor].scrollIntoView({ block: 'nearest' });
  }

  dispose() {
    document.removeEventListener('keydown', this._onKey);
    this.root.remove();
  }
}

function read(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage unavailable */
  }
}
