// src/systems/debug/vfxSections.js
// Debug panel: scene, particle and avatar effects.

/** Methods of DebugSystem; `this` is the DebugSystem instance. */
export const vfxSectionsMethods = {
  _addSceneVFXSection() {
    if (!this.sceneVFX) return;

    const section = this._createSection('Scene FX');

    const intro = document.createElement('div');
    intro.textContent =
      'DOM/SVG layer (not Three.js). Only one effect per channel (background_layers / focus_lines) can be active at a time; duration is defined by the content.';
    intro.classList.add('dbg-hint');
    section.appendChild(intro);

    const catalog = this.sceneVFX.getCatalog();

    section.appendChild(
      this._effectBoard(
        'Scene effect',
        catalog,
        (item) => item.kind,
        (id) => this.sceneVFX.play(id),
      ),
    );

    const activeHeading = document.createElement('div');
    activeHeading.textContent = 'Active';
    activeHeading.classList.add('dbg-heading');
    section.appendChild(activeHeading);

    const activeList = document.createElement('div');
    section.appendChild(activeList);

    const smallButton = (text, onClick) => {
      const btn = document.createElement('button');
      btn.textContent = text;
      btn.classList.add('dbg-btn', 'small');
      btn.onclick = onClick;
      return btn;
    };

    const refreshActive = () => {
      const active = this.sceneVFX.getActive();
      const signature = active.map((entry) => `${entry.runtimeId}:${entry.sourceId}`).join('|');
      if (signature === this._sceneVFXSignature) return;
      this._sceneVFXSignature = signature;

      activeList.innerHTML = '';
      if (active.length === 0) {
        const empty = document.createElement('div');
        empty.textContent = 'None active';
        empty.classList.add('dbg-empty');
        activeList.appendChild(empty);
        return;
      }

      for (const entry of active) {
        const row = document.createElement('div');
        row.classList.add('dbg-item');
        const label = document.createElement('span');
        label.textContent = `${entry.label} · ${entry.kind} · ${entry.band}`;
        row.append(
          label,
          smallButton('Stop', () => this.sceneVFX.stop(entry.sourceId)),
        );
        activeList.appendChild(row);
      }
    };

    refreshActive();
    setInterval(refreshActive, 500);

    this.panel.appendChild(section);
  },

  _addParticleVFXSection() {
    if (!this.particleVFX) return;

    const section = this._createSection('Particle FX');

    const intro = document.createElement('div');
    intro.textContent =
      'three.quarks runtime in the avatar frame (not DOM). Effects attach to the bone specified by the content anchor; duration and budgets are defined by the content.';
    intro.classList.add('dbg-hint');
    section.appendChild(intro);

    const catalog = this.particleVFX.getCatalog();

    section.appendChild(
      this._effectBoard(
        'Particle effect',
        catalog,
        (item) => `${item.defaultAnchor} · ${item.defaultDurationSec}s`,
        (id) => this.particleVFX.play(id),
      ),
    );

    const activeHeading = document.createElement('div');
    activeHeading.textContent = 'Active';
    activeHeading.classList.add('dbg-heading');
    section.appendChild(activeHeading);

    const activeList = document.createElement('div');
    section.appendChild(activeList);

    const smallButton = (text, onClick) => {
      const btn = document.createElement('button');
      btn.textContent = text;
      btn.classList.add('dbg-btn', 'small');
      btn.onclick = onClick;
      return btn;
    };

    const refreshActive = () => {
      const snapshot = this.particleVFX.getSnapshot();
      const active = snapshot.activeInstances;
      const signature = `${active
        .map((entry) => `${entry.appliedId}:${entry.anchor}`)
        .join('|')}::${snapshot.finishingCount}`;
      if (signature === this._particleVFXSignature) return;
      this._particleVFXSignature = signature;

      activeList.innerHTML = '';
      if (active.length === 0) {
        const empty = document.createElement('div');
        empty.textContent = 'None active';
        empty.classList.add('dbg-empty');
        activeList.appendChild(empty);
        return;
      }

      for (const entry of active) {
        const row = document.createElement('div');
        row.classList.add('dbg-item');
        const label = document.createElement('span');
        label.textContent = `${entry.effectLabel} · ${entry.resolvedAnchor} · ${entry.elapsedSec.toFixed(1)}/${entry.durationSec.toFixed(1)}s`;
        row.append(
          label,
          smallButton('Stop', () => this.particleVFX.stop(entry.appliedId)),
        );
        activeList.appendChild(row);
      }
    };

    refreshActive();
    setInterval(refreshActive, 500);

    this.panel.appendChild(section);
  },

  _addAvatarVFXSection() {
    if (!this.avatarVFX) return;

    const section = this._createSection('Avatar FX');

    const intro = document.createElement('div');
    intro.textContent =
      'Canvas 2D compositing with face anchors. Texture, hover, and face-anchored effects are rendered on the face; body, sticker, and silhouette effects are rendered as attachments.';
    intro.classList.add('dbg-hint');
    section.appendChild(intro);

    const catalog = this.avatarVFX.getCatalog();

    const status = document.createElement('div');
    status.classList.add('dbg-status');

    section.appendChild(
      this._effectBoard(
        'Avatar effect',
        catalog,
        (item) => item.kind,
        async (id) => {
          status.textContent = '';
          const previousWarnings = new Set(this.avatarVFX.getSnapshot().warnings);
          const ok = await this.avatarVFX.play(id);
          if (!ok) {
            const warnings = this.avatarVFX.getSnapshot().warnings;
            status.textContent =
              warnings.find((warning) => !previousWarnings.has(warning)) ||
              `Could not apply "${id}". Check the effect target and avatar face parts.`;
          }
        },
      ),
    );

    section.appendChild(status);

    const activeHeading = document.createElement('div');
    activeHeading.textContent = 'Active';
    activeHeading.classList.add('dbg-heading');
    section.appendChild(activeHeading);

    const activeList = document.createElement('div');
    section.appendChild(activeList);

    const smallButton = (text, onClick) => {
      const btn = document.createElement('button');
      btn.textContent = text;
      btn.classList.add('dbg-btn', 'small');
      btn.onclick = onClick;
      return btn;
    };

    const refreshActive = () => {
      const snapshot = this.avatarVFX.getSnapshot();
      const entries = [
        ...snapshot.activeEffects.map((entry) => ({
          appliedId: entry.appliedEffectId,
          label: entry.effectLabel,
          kind: entry.renderMode,
        })),
        ...snapshot.attachmentEffects.map((entry) => ({
          appliedId: entry.appliedEffectId,
          label: entry.effectLabel,
          kind: entry.attachmentKind,
        })),
      ];
      const signature = entries.map((entry) => entry.appliedId).join('|');
      if (signature === this._avatarVFXSignature) return;
      this._avatarVFXSignature = signature;

      activeList.innerHTML = '';
      if (entries.length === 0) {
        const empty = document.createElement('div');
        empty.textContent = 'None active';
        empty.classList.add('dbg-empty');
        activeList.appendChild(empty);
        return;
      }

      for (const entry of entries) {
        const row = document.createElement('div');
        row.classList.add('dbg-item');
        const label = document.createElement('span');
        label.textContent = `${entry.label} · ${entry.kind}`;
        row.append(
          label,
          smallButton('Stop', () => this.avatarVFX.stop(entry.appliedId)),
        );
        activeList.appendChild(row);
      }
    };

    refreshActive();
    setInterval(refreshActive, 500);

    this.panel.appendChild(section);
  },
};
