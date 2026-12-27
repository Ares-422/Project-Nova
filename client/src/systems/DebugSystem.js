// src/systems/DebugSystem.js

import { CONFIG } from '../../config/default.config.js';
import { CustomAnimationRunner } from '../core/CustomAnimationRunner.js';
import { MotionBlockController } from '../core/MotionBlockController.js';
import { PoseClient } from '../managers/PoseClient.js';
import { PoseRunner } from '../core/PoseRunner.js';
import { AnimationLibrary } from '../managers/AnimationLibrary.js';
import { TimelinePlayer } from '../core/TimelinePlayer.js';
import { TimelineStore } from '../managers/TimelineStore.js';
import { TimelineClient } from '../managers/TimelineClient.js';
import { buildShaderTab } from '../ui/ShaderTab.js';
import { DebugShell } from '../ui/debug/DebugShell.js';
import { logger } from './debug/shared.js';
import { addMethods } from '../utils/mixin.js';
import { poseTabMethods } from './debug/poseTab.js';
import { characterSectionsMethods } from './debug/characterSections.js';
import { boneAndEyeSectionsMethods } from './debug/boneAndEyeSections.js';
import { vfxSectionsMethods } from './debug/vfxSections.js';
import { systemSectionsMethods } from './debug/systemSections.js';
import { animationTabsMethods } from './debug/animationTabs.js';

export class DebugSystem {
  constructor(
    vrmController,
    expressionManager,
    idleAnimationManager,
    audioManager,
    webSocketManager,
    subtitleManager,
    animationMixer = null,
    sceneVFXController = null,
    particleVFXController = null,
    avatarVFXRuntime = null,
  ) {
    this.vrm = vrmController;
    this.expressionManager = expressionManager;
    this.idle = idleAnimationManager;
    this.audio = audioManager;
    this.ws = webSocketManager;
    this.subtitles = subtitleManager;
    this.animMixer = animationMixer;
    this.sceneVFX = sceneVFXController;
    this.particleVFX = particleVFXController;
    this.avatarVFX = avatarVFXRuntime;
    this.motionBlocks = new MotionBlockController(vrmController, expressionManager, idleAnimationManager);
    this.expressionControls = new Map();

    // Custom timeline animations (Animations tab). update() runs BEFORE motionBlocks.update().
    this.timeline = new TimelinePlayer({
      motionBlocks: this.motionBlocks,
      expressions: expressionManager,
      vrm: vrmController,
      sceneVFX: sceneVFXController,
      particleVFX: particleVFXController,
      avatarVFX: avatarVFXRuntime,
    });
    this.motionBlocks.irisJelly.configure(CONFIG.irisJelly);
    this.timelineStore = new TimelineStore({ client: new TimelineClient() });
    // [CUSTOM:...] chat tags start clips / sequences from this store (see app.js).
    this.customAnimations = new CustomAnimationRunner({ timeline: this.timeline, store: this.timelineStore });
    this._timelineEditor = null;

    this.panel = null;
    this._poseUI = null;
    this.poseClient = new PoseClient();
    // {type:'pose'} chat events (BEAT mode): holds a pose until the next one.
    this.poseRunner = new PoseRunner({ client: this.poseClient, motionBlocks: this.motionBlocks });
    this.animationLibrary = new AnimationLibrary();
    this.isVisible = false;
    this._sceneVFXSignature = null;
    this._particleVFXSignature = null;
    this._avatarVFXSignature = null;
    this.stats = {
      fps: 0,
      frameTime: 0,
      lastStatsTime: performance.now(),
      frames: 0,
    };
  }

  init() {
    if (!CONFIG.debug.enabled) return;

    console.log(
      '%c NOVA DEBUG SYSTEM v2.1.0 STARTING ',
      'background: #16181b; color: #e5e7eb; font-weight: bold;',
    );

    this.createPanel();
    this.isVisible = CONFIG.debug.showPanel;
    this.setVisible(this.isVisible);

    this.startStatsMonitoring();
    logger.info('DebugSystem initialized');
  }

  update() {
    if (!CONFIG.debug.enabled) return;
    this.stats.frames++;
    if (this._animationPauseButton) {
      this._animationPauseButton.disabled = !this.animMixer?.isPlayingExternal;
      this._animationPauseButton.textContent = this.animMixer?.isPaused ? 'Resume' : 'Pause';
    }

    for (const [expr, controls] of this.expressionControls) {
      if (document.activeElement === controls.slider) continue;
      const value = this.expressionManager.getExpressionValue(expr);
      controls.slider.value = String(value);
      controls.value.textContent = value.toFixed(2);
    }
  }

  startStatsMonitoring() {
    setInterval(() => {
      const now = performance.now();
      const delta = (now - this.stats.lastStatsTime) / 1000;

      if (delta > 0) {
        this.stats.fps = Math.round(this.stats.frames / delta);
        this.stats.frameTime = this.stats.frames ? (delta / this.stats.frames) * 1000 : 0;
      }

      this.stats.frames = 0;
      this.stats.lastStatsTime = now;

      this.updateStatsDisplay();
    }, 1000);
  }

  updateStatsDisplay() {
    const statsElem = document.getElementById('debug-stats');

    if (statsElem) {
      statsElem.textContent = `${this.stats.fps} fps · ${this.stats.frameTime.toFixed(1)} ms · ${this.idle.activeState}`;
    }
  }

  createPanel() {
    this.shell = new DebugShell({
      onClose: () => this.setVisible(false),
      actions: [
        [
          'Stop effects',
          () => {
            this.sceneVFX?.stopAll();
            this.particleVFX?.stopAll();
            this.avatarVFX?.stopAll();
          },
        ],
        ['Reset pose', () => this.motionBlocks.resetPose()],
      ],
    });
    document.body.appendChild(this.shell.root);

    // The _add…Section methods append to this.panel: point it at one page at a time.
    const fill = (key, build) => {
      this.panel = this.shell.staging(key);
      build();
    };

    fill('debug', () => {
      this._addBondSection();
      this._addExpressionSection();
      this._addMotionBlocksSection();
      this._addIdleSection();
      this._addAudioSection();
      this._addSubtitleSection();
      this._addWebSocketSection();
    });
    fill('poses', () => this._addPoseTab());
    fill('animations', () => this._addAnimationsTab());
    fill('shader', () => {
      this._shaderTabCleanup = buildShaderTab(this.panel, this.shaderSettings, {
        createSection: (t) => this._createSection(t),
        createButton: (t, fn, variant) => this._createButton(t, fn, variant),
      });
    });
    fill('vfx', () => {
      this._addSceneVFXSection();
      this._addParticleVFXSection();
      this._addAvatarVFXSection();
    });
    this.panel = this.shell.root;
    this.shell.arrange();

    this._createReopenButton();
  }

  _createSection(title) {
    const section = document.createElement('details');

    section.className = 'debug-section';

    const titleElem = document.createElement('summary');

    titleElem.textContent = title;

    section.appendChild(titleElem);
    section.open = title === 'Avatar FX';

    return section;
  }

  setVisible(visible) {
    if (!this.panel) return;
    this.isVisible = Boolean(visible);
    this.panel.style.display = this.isVisible ? 'flex' : 'none';
    if (this._reopenButton) this._reopenButton.hidden = this.isVisible;
    if (this.isVisible) this._refreshBond?.();
  }

  _createButton(text, onClick, variant = '') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = variant ? `dbg-btn ${variant}` : 'dbg-btn';
    btn.textContent = text;
    btn.onclick = onClick;
    return btn;
  }

  /** Filterable tiles: one click plays the effect. */
  _effectBoard(group, catalog, describe, play) {
    const board = document.createElement('div');
    const filter = document.createElement('input');
    filter.type = 'search';
    filter.placeholder = 'Filter effects …';
    filter.setAttribute('aria-label', `Filter: ${group}`);
    const tiles = document.createElement('div');
    tiles.className = 'dbg-tiles';
    const render = () => {
      const needle = filter.value.trim().toLowerCase();
      tiles.replaceChildren(
        ...catalog
          .filter((item) => `${item.label} ${describe(item)}`.toLowerCase().includes(needle))
          .map((item) => {
            const tile = document.createElement('button');
            tile.type = 'button';
            tile.className = 'dbg-tile';
            tile.dataset.cmd = item.label;
            tile.dataset.cmdGroup = group;
            const name = document.createElement('span');
            name.textContent = item.label;
            const detail = document.createElement('small');
            detail.textContent = describe(item);
            tile.append(name, detail);
            tile.addEventListener('click', () => play(item.id));
            return tile;
          }),
      );
      if (!tiles.children.length) {
        const empty = document.createElement('div');
        empty.className = 'dbg-empty';
        empty.textContent = catalog.length ? 'No effect matches the filter.' : 'No catalog loaded.';
        tiles.appendChild(empty);
      }
    };
    filter.addEventListener('input', render);
    render();
    board.append(filter, tiles);
    return board;
  }

  /** Puts controls side by side. */
  _row(...children) {
    const row = document.createElement('div');
    row.className = 'dbg-row';
    row.append(...children);
    return row;
  }

  _createReopenButton() {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'dbg-reopen';
    button.textContent = 'Debug';
    button.onclick = () => this.setVisible(true);
    document.body.appendChild(button);
    this._reopenButton = button;
  }

  dispose() {
    this._shaderTabCleanup?.();
    this._timelineEditor?.dispose();
    this.timeline?.dispose();
    this.shell?.dispose();
    this._reopenButton?.remove();

    logger.info('DebugSystem disposed');
  }
}

addMethods(
  DebugSystem,
  poseTabMethods,
  characterSectionsMethods,
  boneAndEyeSectionsMethods,
  vfxSectionsMethods,
  systemSectionsMethods,
  animationTabsMethods,
);
