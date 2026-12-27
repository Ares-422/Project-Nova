// src/ui/UIManager.js
//
// Dashboard/user interface of the web UI (not in the Electron overlay):
//  - Connection status + state display (Ready / Listening / Thinking / Speaking)
//  - Text input (POST /message to the main chat server)
//  - Settings: volume/mute, subtitles, quality, debug panel
//  - Memory inspector (MemoryPanel): view/correct what Nova knows about the user
//  - "Enable audio" hint when the browser blocks autoplay
//  - Error/info hints (toasts)
//
// All text is set via textContent (no innerHTML with dynamic data).

import { ChatError } from '../managers/ChatClient.js';
import { QUALITY_CHOICES } from '../utils/quality.js';
import { el, icon } from '../utils/dom.js';
import { MemoryPanel } from './MemoryPanel.js';

const STATE_LABELS = {
  idle: 'Ready',
  listening: 'Listening',
  thinking: 'Thinking…',
  talking: 'Speaking',
};

const QUALITY_LABELS = { auto: 'Automatic', low: 'Low (faster)', high: 'High' };

const SUBTITLE_SIZES = [
  ['0.8', 'Small'],
  ['1', 'Normal'],
  ['1.3', 'Large'],
  ['1.6', 'Very large'],
];

export class UIManager {
  /**
   * @param {Object} deps
   * @param {import('../utils/settings.js').UserSettings} deps.settings
   * @param {import('../managers/ChatClient.js').ChatClient} deps.chatClient
   * @param {import('../managers/MemoryClient.js').MemoryClient} [deps.memoryClient]
   * @param {() => void} [deps.onToggleDebug]
   * @param {() => boolean} [deps.isDebugVisible]
   */
  constructor({
    settings,
    chatClient,
    memoryClient = null,
    onToggleDebug = null,
    isDebugVisible = () => false,
  }) {
    this.settings = settings;
    this.chat = chatClient;
    this.memoryClient = memoryClient;
    this.memoryPanel = null;
    this.onToggleDebug = onToggleDebug;
    this.isDebugVisible = isDebugVisible;

    this.root = null;
    this._state = null;
    this._sending = false;
    this._retryTimer = null;
    this._disposers = [];
  }

  init() {
    this.root = el('div', { id: 'hud' });

    // --- Top bar: connection, state, settings -----------------------------
    this.connDot = el('span', { class: 'dot' });
    this.connText = el('span', { class: 'txt', text: 'Connecting…' });
    this.connPill = el(
      'div',
      { class: 'pill', 'data-status': 'connecting', role: 'status', 'aria-label': 'Connection status' },
      [this.connDot, this.connText],
    );

    this.stateText = el('span', { class: 'txt txt-state', text: STATE_LABELS.idle });
    this.statePill = el('div', { class: 'pill', 'data-state': 'idle', 'aria-label': 'Avatar state' }, [
      this.stateText,
    ]);

    this.settingsBtn = el(
      'button',
      {
        class: 'icon-btn',
        type: 'button',
        'aria-label': 'Settings',
        'aria-haspopup': 'dialog',
        'aria-expanded': 'false',
        title: 'Settings',
      },
      [icon('settings')],
    );
    this.memoryBtn = this.memoryClient
      ? el(
          'button',
          {
            class: 'icon-btn',
            type: 'button',
            'aria-label': 'What Nova remembers',
            'aria-haspopup': 'dialog',
            'aria-expanded': 'false',
            title: 'Memory',
          },
          [icon('memory')],
        )
      : null;
    this.root.append(
      el(
        'div',
        { class: 'hud-top' },
        [this.connPill, this.statePill, this.memoryBtn, this.settingsBtn].filter(Boolean),
      ),
    );

    this._buildSettingsPanel();
    if (this.memoryClient) {
      this.memoryPanel = new MemoryPanel({
        client: this.memoryClient,
        onToast: (msg, kind, ms) => this.toast(msg, kind, ms),
      });
      this.memoryPanel.mount(this.root);
    }

    // --- Unlock audio ------------------------------------------------------
    this.unlockBtn = el('button', { class: 'audio-unlock', type: 'button', hidden: true }, [
      icon('volume'),
      el('span', { text: 'Enable audio' }),
    ]);
    this.root.append(this.unlockBtn);

    // --- Hints -------------------------------------------------------------
    this.toasts = el('div', { class: 'toasts', 'aria-live': 'assertive', role: 'alert' });
    this.root.append(this.toasts);

    // --- Chat input --------------------------------------------------------
    this.input = el('input', {
      type: 'text',
      name: 'message',
      maxlength: 2000,
      autocomplete: 'off',
      enterkeyhint: 'send',
      placeholder: 'Type a message…',
      'aria-label': 'Message the avatar',
    });
    this.sendBtn = el('button', { type: 'submit', 'aria-label': 'Send message' }, [
      el('span', { text: 'Send' }),
      icon('send', 16),
    ]);
    this.sendLabel = this.sendBtn.firstChild;
    this.form = el('form', { class: 'chat-bar' }, [this.input, this.sendBtn]);
    this.root.append(this.form);

    document.body.append(this.root);
    this._bindEvents();
    this._syncSettingsToControls();
  }

  _buildSettingsPanel() {
    this.volume = el('input', {
      id: 'set-volume',
      type: 'range',
      min: 0,
      max: 100,
      step: 1,
      'aria-label': 'Volume',
    });
    this.mute = el('input', { id: 'set-mute', type: 'checkbox' });
    this.subtitles = el('input', { id: 'set-subtitles', type: 'checkbox' });
    this.subtitleSize = el(
      'select',
      { id: 'set-subsize' },
      SUBTITLE_SIZES.map(([value, label]) => el('option', { value, text: label })),
    );
    this.quality = el(
      'select',
      { id: 'set-quality' },
      QUALITY_CHOICES.map((value) => el('option', { value, text: QUALITY_LABELS[value] })),
    );
    this.debug = el('input', { id: 'set-debug', type: 'checkbox' });

    this.panel = el(
      'div',
      { class: 'settings-panel', role: 'dialog', 'aria-label': 'Settings', hidden: true },
      [
        el('h2', { text: 'Settings' }),
        el('div', { class: 'field' }, [el('label', { for: 'set-volume', text: 'Volume' }), this.volume]),
        el('div', { class: 'field-row' }, [el('label', { for: 'set-mute', text: 'Mute' }), this.mute]),
        el('div', { class: 'field-row' }, [
          el('label', { for: 'set-subtitles', text: 'Show subtitles' }),
          this.subtitles,
        ]),
        el('div', { class: 'field' }, [
          el('label', { for: 'set-subsize', text: 'Subtitle size' }),
          this.subtitleSize,
        ]),
        el('div', { class: 'field' }, [
          el('label', { for: 'set-quality', text: 'Graphics quality' }),
          this.quality,
        ]),
        el('div', { class: 'field-row' }, [
          el('label', { for: 'set-debug', text: 'Debug panel (F2)' }),
          this.debug,
        ]),
      ],
    );
    this.root.append(this.panel);
  }

  _listen(target, type, handler, options) {
    target.addEventListener(type, handler, options);
    this._disposers.push(() => target.removeEventListener(type, handler, options));
  }

  _bindEvents() {
    // Open/close settings
    this._listen(this.settingsBtn, 'click', () => this._togglePanel());
    if (this.memoryBtn) this._listen(this.memoryBtn, 'click', () => this._toggleMemory());
    this._listen(document, 'keydown', (e) => {
      if (e.key === 'F2') {
        e.preventDefault();
        this.onToggleDebug?.(!this.isDebugVisible());
      }
      if (e.key === 'Escape' && !this.panel.hidden) {
        this._togglePanel(false);
        this.settingsBtn.focus();
      } else if (e.key === 'Escape' && this.memoryPanel?.isOpen) {
        this._toggleMemory(false);
        this.memoryBtn?.focus();
      }
    });
    this._listen(document, 'pointerdown', (e) => {
      if (this.panel.hidden) return;
      if (!this.panel.contains(e.target) && !this.settingsBtn.contains(e.target)) this._togglePanel(false);
    });

    // Change settings
    this._listen(this.volume, 'input', () => this.settings.set('volume', Number(this.volume.value) / 100));
    this._listen(this.mute, 'change', () => this.settings.set('muted', this.mute.checked));
    this._listen(this.subtitles, 'change', () => this.settings.set('subtitles', this.subtitles.checked));
    this._listen(this.subtitleSize, 'change', () =>
      this.settings.set('subtitleScale', Number(this.subtitleSize.value)),
    );
    this._listen(this.quality, 'change', () => this.settings.set('quality', this.quality.value));
    this._listen(this.debug, 'change', () => this.onToggleDebug?.(this.debug.checked));

    // Send
    this._listen(this.form, 'submit', (e) => {
      e.preventDefault();
      this._submit();
    });
  }

  _toggleMemory(force = null) {
    if (!this.memoryPanel) return;
    const open = this.memoryPanel.toggle(force);
    this.memoryBtn.setAttribute('aria-expanded', String(open));
    if (open) this._togglePanel(false); // never both panels at the same time
  }

  _togglePanel(force = null) {
    const open = force === null ? this.panel.hidden : force;
    if (open) this._toggleMemory(false);
    this.panel.hidden = !open;
    this.settingsBtn.setAttribute('aria-expanded', String(open));
    if (open) {
      this.debug.checked = !!this.isDebugVisible();
      this.volume.focus();
    }
  }

  _syncSettingsToControls() {
    this.volume.value = String(Math.round(this.settings.get('volume') * 100));
    this.mute.checked = this.settings.get('muted');
    this.subtitles.checked = this.settings.get('subtitles');
    this.subtitleSize.value = String(this.settings.get('subtitleScale'));
    if (![...this.subtitleSize.options].some((o) => o.value === this.subtitleSize.value)) {
      this.subtitleSize.value = '1';
    }
    this.quality.value = this.settings.get('quality');
  }

  // ------------------------------------------------------------------ #
  //  Send
  // ------------------------------------------------------------------ #

  async _submit() {
    if (this._sending) return;
    const text = this.input.value.trim();
    if (!text) return;

    this._setSending(true);
    try {
      await this.chat.send(text);
      this.input.value = '';
    } catch (err) {
      // Input is preserved so nothing is lost.
      const message = err instanceof ChatError ? err.message : 'Failed to send message.';
      this.toast(message, 'error');
    } finally {
      this._setSending(false);
      this.input.focus();
    }
  }

  _setSending(sending) {
    this._sending = sending;
    this.sendBtn.disabled = sending;
    this.sendLabel.textContent = sending ? 'Sending…' : 'Send';
    this.input.setAttribute('aria-busy', String(sending));
  }

  // ------------------------------------------------------------------ #
  //  Display
  // ------------------------------------------------------------------ #

  /** Connection status from WebSocketManager.onStatusChange(). */
  setConnection({ status, attempt = 0, retryInMs = 0 }) {
    clearInterval(this._retryTimer);
    this.connPill.dataset.status = status;

    const text = {
      connecting: () => 'Connecting…',
      open: () => 'Connected',
      reconnecting: () => `Reconnecting (attempt ${attempt})…`,
    }[status];

    if (text) {
      this.connText.textContent = text();
      return;
    }

    // closed: countdown to the next attempt
    if (retryInMs > 0) {
      const until = performance.now() + retryInMs;
      const tick = () => {
        const s = Math.max(0, Math.ceil((until - performance.now()) / 1000));
        this.connText.textContent = `Disconnected — retrying in ${s}s`;
      };
      tick();
      this._retryTimer = setInterval(tick, 500);
    } else {
      this.connText.textContent = 'Disconnected';
    }
  }

  /** Avatar state; cheap enough to be called every frame. */
  setState(state) {
    if (state === this._state) return;
    this._state = state;
    this.statePill.dataset.state = state;
    this.stateText.textContent = STATE_LABELS[state] ?? state;
  }

  /** Shows/hides the "Enable audio" hint. onClick receives the click. */
  setAudioLocked(locked, onClick = null) {
    this.unlockBtn.hidden = !locked;
    if (locked && onClick) {
      this.unlockBtn.onclick = () => {
        onClick();
        this.unlockBtn.hidden = true;
      };
    }
  }

  toast(message, kind = 'info', ms = 5000) {
    const node = el('div', { class: 'toast', 'data-kind': kind, text: message });
    this.toasts.append(node);
    while (this.toasts.children.length > 3) this.toasts.firstChild.remove();
    setTimeout(() => node.remove(), ms);
  }

  dispose() {
    clearInterval(this._retryTimer);
    for (const off of this._disposers) off();
    this._disposers = [];
    this.memoryPanel?.dispose();
    this.root?.remove();
    this.root = null;
  }
}
