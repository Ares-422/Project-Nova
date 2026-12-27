// src/ui/MemoryPanel.js
//
// Memory inspector: shows what Nova knows about the user and allows corrections.
//   Notes    long-term notes (search, add, edit, delete)
//   Session  notepad of this session, what was retrieved for the last reply, core card
//   Past     summaries of past sessions
//
// All text is set via textContent. DOM-free logic lives in memoryView.js.

import { el, icon } from '../utils/dom.js';
import { MemoryError } from '../managers/MemoryClient.js';
import {
  NOTE_KINDS,
  episodeTitle,
  filterNotes,
  formatDue,
  kindLabel,
  relativeTime,
  sortNotes,
  sourceLabel,
  summarizeStats,
} from './memoryView.js';

const TABS = [
  ['notes', 'Notes'],
  ['session', 'Session'],
  ['past', 'Past'],
];
const POLL_MS = 5000;

export class MemoryPanel {
  /**
   * @param {Object} deps
   * @param {import('../managers/MemoryClient.js').MemoryClient} deps.client
   * @param {(msg: string, kind?: string) => void} [deps.onToast]
   */
  constructor({ client, onToast = () => {} }) {
    this.client = client;
    this.onToast = onToast;
    this.data = null;
    this.tab = 'notes';
    this.query = '';
    this.editingId = null;
    this.armedDelete = null; // "Sure?" state: a deletion requires two clicks
    this.root = null;
    this._timer = null;
    this._loading = false;
    this._lastJson = '';
  }

  // ------------------------------------------------------------------ #
  //  Structure
  // ------------------------------------------------------------------ #

  mount(parent) {
    this.title = el('h2', { id: 'mem-title', text: 'Memory' });
    this.summary = el('p', { class: 'mem-summary', text: 'Loading…' });
    this.refreshBtn = el(
      'button',
      { class: 'mem-icon', type: 'button', 'aria-label': 'Refresh', title: 'Refresh' },
      [icon('refresh', 15)],
    );
    this.closeBtn = el(
      'button',
      { class: 'mem-icon', type: 'button', 'aria-label': 'Close memory panel', title: 'Close' },
      [icon('close', 15)],
    );
    this.tabButtons = TABS.map(([id, label]) =>
      el('button', {
        class: 'mem-tab',
        type: 'button',
        role: 'tab',
        id: `mem-tab-${id}`,
        'data-tab': id,
        'aria-controls': 'mem-body',
        text: label,
      }),
    );
    this.tabBar = el(
      'div',
      { class: 'mem-tabs', role: 'tablist', 'aria-label': 'Memory sections' },
      this.tabButtons,
    );
    this.banner = el('div', { class: 'mem-banner', role: 'alert', hidden: true });
    this.body = el('div', { class: 'mem-body', id: 'mem-body', role: 'tabpanel' });

    this.root = el(
      'section',
      { class: 'mem-panel', role: 'dialog', 'aria-labelledby': 'mem-title', hidden: true },
      [
        el('header', { class: 'mem-head' }, [
          el('div', {}, [this.title, this.summary]),
          el('div', { class: 'mem-head-actions' }, [this.refreshBtn, this.closeBtn]),
        ]),
        this.tabBar,
        this.banner,
        this.body,
      ],
    );
    parent.append(this.root);

    this.refreshBtn.addEventListener('click', () => this.refresh());
    this.closeBtn.addEventListener('click', () => this.toggle(false));
    this.tabBar.addEventListener('click', (e) => {
      const btn = e.target.closest('.mem-tab');
      if (btn) this.setTab(btn.dataset.tab);
    });
    this.tabBar.addEventListener('keydown', (e) => this._onTabKey(e));
    this._renderTabs();
  }

  get isOpen() {
    return !!this.root && !this.root.hidden;
  }

  contains(node) {
    return !!this.root && this.root.contains(node);
  }

  toggle(force = null) {
    const open = force === null ? !this.isOpen : force;
    this.root.hidden = !open;
    clearInterval(this._timer);
    if (open) {
      this.refresh();
      this._timer = setInterval(() => {
        if (!document.hidden && !this.editingId && !this._formHasFocus()) this.refresh({ quiet: true });
      }, POLL_MS);
      this.closeBtn.focus();
    }
    return open;
  }

  setTab(tab) {
    if (!TABS.some(([id]) => id === tab)) return;
    this.tab = tab;
    this.editingId = null;
    this.armedDelete = null;
    this._renderTabs();
    this._renderBody();
  }

  _onTabKey(e) {
    const ids = TABS.map(([id]) => id);
    const i = ids.indexOf(this.tab);
    const next =
      e.key === 'ArrowRight'
        ? ids[(i + 1) % ids.length]
        : e.key === 'ArrowLeft'
          ? ids[(i - 1 + ids.length) % ids.length]
          : null;
    if (!next) return;
    e.preventDefault();
    this.setTab(next);
    this.tabButtons.find((b) => b.dataset.tab === next)?.focus();
  }

  _renderTabs() {
    for (const btn of this.tabButtons) {
      const active = btn.dataset.tab === this.tab;
      btn.setAttribute('aria-selected', String(active));
      btn.tabIndex = active ? 0 : -1;
    }
    this.body?.setAttribute('aria-labelledby', `mem-tab-${this.tab}`);
  }

  _formHasFocus() {
    const active = document.activeElement;
    return !!active && this.body.contains(active) && /^(INPUT|SELECT|TEXTAREA)$/.test(active.tagName);
  }

  // ------------------------------------------------------------------ #
  //  Data
  // ------------------------------------------------------------------ #

  async refresh({ quiet = false } = {}) {
    if (this._loading) return;
    this._loading = true;
    try {
      const data = await this.client.load();
      this._showError('');
      const json = JSON.stringify(data);
      if (json !== this._lastJson) {
        // only re-render if something changed
        this._lastJson = json;
        this.data = data;
        this._renderAll();
      }
    } catch (err) {
      if (!quiet || !this.data) this._showError(this._messageOf(err));
    } finally {
      this._loading = false;
    }
  }

  /** Runs a write action, shows errors on the panel and reloads afterwards. */
  async _run(action, { success = '' } = {}) {
    try {
      await action();
      this._showError('');
      if (success) this.onToast(success, 'info', 2500);
      this._lastJson = '';
      await this.refresh();
      return true;
    } catch (err) {
      this._showError(this._messageOf(err));
      return false;
    }
  }

  _messageOf(err) {
    return err instanceof MemoryError ? err.message : 'Something went wrong. Please try again.';
  }

  _showError(message) {
    this.banner.hidden = !message;
    this.banner.textContent = message;
  }

  // ------------------------------------------------------------------ #
  //  Rendering
  // ------------------------------------------------------------------ #

  _renderAll() {
    this.summary.textContent = summarizeStats(this.data?.stats);
    this._renderBody();
  }

  _renderBody() {
    const keepScroll = this.body.scrollTop;
    this.body.replaceChildren();
    if (!this.data) {
      this.body.append(el('p', { class: 'mem-empty', text: 'Loading…' }));
      return;
    }
    const render = {
      notes: () => this._notesTab(),
      session: () => this._sessionTab(),
      past: () => this._pastTab(),
    }[this.tab];
    this.body.append(...render());
    this.body.scrollTop = keepScroll;
  }

  // -- Notes --------------------------------------------------------- //

  _notesTab() {
    const notes = filterNotes(sortNotes(this.data.notes ?? []), this.query);
    const search = el('input', {
      class: 'mem-input',
      type: 'search',
      placeholder: 'Search notes…',
      'aria-label': 'Search notes',
      value: this.query,
    });
    search.addEventListener('input', () => {
      this.query = search.value;
      this._renderBody();
      this.body.querySelector('input[type="search"]')?.focus();
    });

    const items = notes.length
      ? el(
          'ul',
          { class: 'mem-list' },
          notes.map((n) => this._noteItem(n)),
        )
      : el('p', {
          class: 'mem-empty',
          text: this.query
            ? 'No notes match.'
            : 'Nothing remembered yet. Tell Nova something about you, or add a note below.',
        });

    return [search, items, this._addForm()];
  }

  _noteItem(note) {
    const editing = this.editingId === note.id;
    const li = el('li', { class: 'mem-item', 'data-id': note.id });

    if (editing) {
      const input = el('input', {
        class: 'mem-input',
        type: 'text',
        value: note.text,
        maxlength: 300,
        'aria-label': 'Edit note',
      });
      const save = el('button', { class: 'mem-btn primary', type: 'button', text: 'Save' });
      const cancel = el('button', { class: 'mem-btn', type: 'button', text: 'Cancel' });
      const submit = () =>
        this._run(() => this.client.editNote(note.id, input.value), { success: 'Note updated.' }).then(
          (ok) => {
            if (ok) this.editingId = null;
            this._renderBody();
          },
        );
      save.addEventListener('click', submit);
      cancel.addEventListener('click', () => {
        this.editingId = null;
        this._renderBody();
      });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') submit();
        if (e.key === 'Escape') {
          e.stopPropagation();
          this.editingId = null;
          this._renderBody();
        }
      });
      li.append(input, el('div', { class: 'mem-actions' }, [save, cancel]));
      queueMicrotask(() => {
        input.focus();
        input.select();
      });
      return li;
    }

    li.append(el('p', { class: 'mem-text', text: note.text }), this._chips(note), this._noteActions(note));
    return li;
  }

  _chips(note) {
    const chips = [el('span', { class: 'chip', text: kindLabel(note.kind) })];
    if (note.due_at) {
      const due = formatDue(note.due_at);
      chips.push(el('span', { class: `chip due${due === 'overdue' ? ' late' : ''}`, text: due }));
    }
    if ((note.importance ?? 1) >= 3) chips.push(el('span', { class: 'chip pin', text: 'Important' }));
    chips.push(el('span', { class: 'chip quiet', text: sourceLabel(note.source) }));
    return el('div', { class: 'mem-chips' }, chips);
  }

  _noteActions(note) {
    const armed = this.armedDelete === `note:${note.id}`;
    const edit = el('button', {
      class: 'mem-btn',
      type: 'button',
      'aria-label': `Edit: ${note.text}`,
      text: 'Edit',
    });
    const del = el('button', {
      class: `mem-btn${armed ? ' danger' : ''}`,
      type: 'button',
      'aria-label': `${armed ? 'Confirm delete' : 'Delete'}: ${note.text}`,
      text: armed ? 'Sure?' : 'Delete',
    });
    edit.addEventListener('click', () => {
      this.editingId = note.id;
      this.armedDelete = null;
      this._renderBody();
    });
    del.addEventListener('click', () =>
      this._confirmDelete(`note:${note.id}`, () => this.client.deleteNote(note.id), 'Note deleted.'),
    );
    return el('div', { class: 'mem-actions' }, [edit, del]);
  }

  _confirmDelete(key, action, success) {
    if (this.armedDelete !== key) {
      this.armedDelete = key;
      this._renderBody();
      clearTimeout(this._disarm);
      this._disarm = setTimeout(() => {
        this.armedDelete = null;
        this._renderBody();
      }, 3500);
      return Promise.resolve(false);
    }
    this.armedDelete = null;
    return this._run(action, { success });
  }

  _addForm() {
    const kind = el(
      'select',
      { class: 'mem-input', 'aria-label': 'Kind' },
      NOTE_KINDS.map((k) => el('option', { value: k, text: kindLabel(k) })),
    );
    const text = el('input', {
      class: 'mem-input grow',
      type: 'text',
      maxlength: 300,
      placeholder: 'e.g. User plays guitar in a band',
      'aria-label': 'New note',
    });
    const when = el('input', {
      class: 'mem-input when',
      type: 'text',
      maxlength: 40,
      placeholder: 'when (optional)',
      'aria-label': 'Date (optional)',
    });
    const add = el('button', { class: 'mem-btn primary', type: 'submit', text: 'Add' });
    const form = el('form', { class: 'mem-add' }, [
      el('h3', { text: 'Add a note' }),
      el('div', { class: 'mem-add-row' }, [kind, text]),
      el('div', { class: 'mem-add-row' }, [when, add]),
      el('p', {
        class: 'mem-hint',
        text: 'Write it about the user, in third person (“User …”). “when” can be “friday” or “2026-12-01”.',
      }),
    ]);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!text.value.trim()) return;
      const ok = await this._run(
        () => this.client.addNote({ kind: kind.value, text: text.value, when: when.value }),
        { success: 'Note added.' },
      );
      if (ok) {
        text.value = '';
        when.value = '';
      }
    });
    return form;
  }

  // -- Session ------------------------------------------------------- //

  _sessionTab() {
    const nodes = [];
    const pad = this.data.notepad ?? [];
    nodes.push(el('h3', { text: 'Notepad — this conversation' }));
    nodes.push(
      pad.length
        ? el(
            'ul',
            { class: 'mem-list' },
            pad.map((entry, i) => this._padItem(entry, i)),
          )
        : el('p', {
            class: 'mem-empty',
            text: 'Empty. Notes appear here while you talk and are saved permanently when the session ends.',
          }),
    );

    const last = this.data.last_retrieval ?? {};
    nodes.push(el('h3', { text: 'Used for the last reply' }));
    const used = [
      ...(last.open_loops ?? []).map((t) => `Upcoming: ${t}`),
      ...(last.notes ?? []),
      ...(last.lore ?? []).map((t) => `Lore: ${t}`),
    ];
    if (last.at) {
      nodes.push(
        el('p', {
          class: 'mem-hint',
          text: `${relativeTime(last.at)} · searched for “${last.query ?? ''}” · ${last.context_chars ?? 0} characters in the prompt`,
        }),
      );
      nodes.push(
        used.length
          ? el(
              'ul',
              { class: 'mem-list compact' },
              used.map((t) => el('li', { class: 'mem-item', text: t })),
            )
          : el('p', { class: 'mem-empty', text: 'Nothing was recalled for that message.' }),
      );
    } else {
      nodes.push(el('p', { class: 'mem-empty', text: 'No reply yet in this session.' }));
    }

    nodes.push(el('h3', { text: 'Core card' }));
    nodes.push(
      this.data.core_card
        ? el('pre', { class: 'mem-pre', text: this.data.core_card })
        : el('p', { class: 'mem-empty', text: 'Empty.' }),
    );
    return nodes;
  }

  _padItem(entry, index) {
    const armed = this.armedDelete === `pad:${index}`;
    const del = el('button', {
      class: `mem-btn${armed ? ' danger' : ''}`,
      type: 'button',
      text: armed ? 'Sure?' : 'Delete',
      'aria-label': `${armed ? 'Confirm delete' : 'Delete'}: ${entry.text}`,
    });
    del.addEventListener('click', () =>
      this._confirmDelete(
        `pad:${index}`,
        () => this.client.deleteNotepadEntry(index),
        'Removed from notepad.',
      ),
    );
    const chips = [el('span', { class: 'chip', text: kindLabel(entry.kind) })];
    if (entry.due) chips.push(el('span', { class: 'chip due', text: formatDue(entry.due) }));
    return el('li', { class: 'mem-item' }, [
      el('p', { class: 'mem-text', text: entry.text }),
      el('div', { class: 'mem-chips' }, chips),
      el('div', { class: 'mem-actions' }, [del]),
    ]);
  }

  // -- Past ---------------------------------------------------------- //

  _pastTab() {
    const episodes = this.data.episodes ?? [];
    if (!episodes.length) {
      return [
        el('p', {
          class: 'mem-empty',
          text: 'No past sessions yet. A short summary is saved each time a session ends.',
        }),
      ];
    }
    return [
      el(
        'ul',
        { class: 'mem-list' },
        episodes.map((ep) => {
          const armed = this.armedDelete === `ep:${ep.id}`;
          const del = el('button', {
            class: `mem-btn${armed ? ' danger' : ''}`,
            type: 'button',
            text: armed ? 'Sure?' : 'Delete',
            'aria-label': `${armed ? 'Confirm delete' : 'Delete'} session ${episodeTitle(ep)}`,
          });
          del.addEventListener('click', () =>
            this._confirmDelete(`ep:${ep.id}`, () => this.client.deleteEpisode(ep.id), 'Session deleted.'),
          );
          return el('li', { class: 'mem-item' }, [
            el('p', { class: 'mem-when', text: episodeTitle(ep) }),
            el('p', { class: 'mem-text', text: ep.summary }),
            el('div', { class: 'mem-actions' }, [del]),
          ]);
        }),
      ),
    ];
  }

  // ------------------------------------------------------------------ #

  dispose() {
    clearInterval(this._timer);
    clearTimeout(this._disarm);
    this.root?.remove();
    this.root = null;
  }
}
