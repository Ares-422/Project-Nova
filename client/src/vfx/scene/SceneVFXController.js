// src/vfx/scene/SceneVFXController.js
//
// Rendert die Scene-VFX (Content aus client/vfx/scene) als DOM/SVG-Layer -
// exakt wie animama (ui/main/scene-vfx), aber in Vanilla JS und ohne React.
// Zwei Render-Baender: `underlay` (hinter dem 3D-Canvas) und `overlay` (davor).
// Pro Effekt-Kind (background_layers / focus_lines) ist - wie in animama -
// immer nur ein Effekt gleichzeitig aktiv.
//
// Layer-Reihenfolge (hinten -> vorn), identisch zu SceneVFXBackgroundLayersEffect:
//   solid -> gradient -> pattern -> tile -> screen -> marquee -> scatters -> flash

import * as THREE from 'three';
import { loadSceneVFVCatalog } from './catalog.js';
import { buildSceneVFXRuntimeEntry, getSceneVFXRenderBand } from './runtime-state.js';
import {
  gradientCss,
  directionVector,
  raysPath,
  linesGeometry,
  sceneScatterPlacements,
} from './_layerGeometry.js';
import {
  getSceneBackgroundPatternDataUrl,
  getSceneBackgroundPatternTileSize,
} from './_patterns.js';
import { buildMarqueeElement } from './marquee.js';
import { buildFocusLinePolygons, areResolvedTargetsSimilar } from './_focus-lines.js';
import { SCENE_EFFECT_LIMITS } from './limits.js';

const FOCUS_LINES_TARGET_SAMPLE_INTERVAL_MS = 1000 / 2;
// Ungefaehre Kopf-Box in Weltmetern, wenn kein Gesichtslandmark-Service
// vorhanden ist (der Client hat keinen - siehe _resolveAvatarFaceTarget).
const AVATAR_FACE_HALF_WIDTH_M = 0.09;
const AVATAR_FACE_HALF_HEIGHT_M = 0.12;

let runtimeCounter = 0;

export class SceneVFXController {
  constructor(sceneManager, vrmController) {
    this.sceneManager = sceneManager;
    this.vrmController = vrmController;

    this.catalog = [];
    this.active = new Map();
    this.underlay = null;
    this.overlay = null;

    this.isInitialized = false;
    this._focusLinesTimer = null;
    this._onResize = () => this._handleResize();
    this._backgroundOriginal = undefined;
    this._backgroundCleared = false;
  }

  async init() {
    this._createContainers();
    window.addEventListener('resize', this._onResize);

    try {
      this.catalog = await loadSceneVFVCatalog();
    } catch (error) {
      console.warn('[SceneVFX] Katalog konnte nicht geladen werden', error);
      this.catalog = [];
    }

    this._focusLinesTimer = window.setInterval(
      () => this._refreshFocusLineTargets(),
      FOCUS_LINES_TARGET_SAMPLE_INTERVAL_MS,
    );

    this.isInitialized = true;
    return this;
  }

  // ---------------------------------------------------------------- Oeffentlich

  getCatalog() {
    return this.catalog;
  }

  getActive() {
    return [...this.active.values()].map((record) => ({
      runtimeId: record.runtimeId,
      sourceId: record.sourceId,
      label: record.label,
      kind: record.kind,
      band: record.band,
      expiresAtMs: record.expiresAtMs,
    }));
  }

  isPlaying(id) {
    return [...this.active.values()].some((record) => record.sourceId === id);
  }

  /** Aktiviert einen Katalog-Effekt. Ersetzt den aktiven Effekt desselben Kinds. */
  play(id) {
    const item = this.catalog.find((entry) => entry.id === id);
    if (!item) {
      console.warn(`[SceneVFX] Unbekannter Effekt: ${id}`);
      return false;
    }

    for (const [runtimeId, record] of [...this.active]) {
      if (record.kind === item.kind) this._removeRecord(runtimeId);
    }

    const runtimeId = `${id}#${++runtimeCounter}`;
    const runtimeEntry = buildSceneVFXRuntimeEntry(item.entry, Date.now(), runtimeId);
    const record = {
      ...runtimeEntry,
      sourceId: id,
      label: item.label,
      band: getSceneVFXRenderBand(runtimeEntry.entry),
      element: null,
      focus: null,
    };
    this.active.set(runtimeId, record);
    this._renderRecord(record);
    this._syncBackground();
    return true;
  }

  /** Stoppt den aktiven Effekt mit dieser Katalog-Id (falls vorhanden). */
  stop(id) {
    for (const [runtimeId, record] of [...this.active]) {
      if (record.sourceId === id) this._removeRecord(runtimeId);
    }
  }

  stopAll() {
    for (const runtimeId of [...this.active.keys()]) this._removeRecord(runtimeId);
  }

  update() {
    if (!this.isInitialized || this.active.size === 0) return;
    const now = Date.now();
    for (const [runtimeId, record] of [...this.active]) {
      if (record.expiresAtMs !== null && now >= record.expiresAtMs) {
        this._removeRecord(runtimeId);
      }
    }
  }

  dispose() {
    window.removeEventListener('resize', this._onResize);
    if (this._focusLinesTimer !== null) {
      window.clearInterval(this._focusLinesTimer);
      this._focusLinesTimer = null;
    }
    this.stopAll();
    this._restoreBackground();
    this.underlay?.remove();
    this.overlay?.remove();
    this.underlay = null;
    this.overlay = null;
    this.isInitialized = false;
  }

  // ------------------------------------------------------------------ Intern

  _viewport() {
    const canvas = this.sceneManager?.renderer?.domElement;
    const width = canvas?.clientWidth || window.innerWidth;
    const height = canvas?.clientHeight || window.innerHeight;
    return { width, height, hasSize: width > 0 && height > 0 };
  }

  _createContainers() {
    const make = (id, zIndex) => {
      const element = document.createElement('div');
      element.id = id;
      element.setAttribute('aria-hidden', 'true');
      Object.assign(element.style, {
        position: 'fixed',
        inset: '0px',
        overflow: 'hidden',
        pointerEvents: 'none',
        zIndex: String(zIndex),
      });
      document.body.appendChild(element);
      return element;
    };

    this.underlay = make('scene-vfx-underlay', 1);
    this.overlay = make('scene-vfx-overlay', 3);

    // Der 3D-Canvas liegt zwischen den beiden Baendern.
    const canvas = this.sceneManager?.renderer?.domElement;
    if (canvas) {
      canvas.style.position = 'fixed';
      canvas.style.top = '0';
      canvas.style.left = '0';
      canvas.style.zIndex = '2';
    }
  }

  _renderRecord(record) {
    const viewport = this._viewport();
    if (!viewport.hasSize) return;
    const element =
      record.kind === 'focus_lines'
        ? this._buildFocusLinesElement(record, viewport)
        : this._buildBackgroundLayersElement(record);
    if (!element) return;

    const parent = record.band === 'overlay' ? this.overlay : this.underlay;
    parent.appendChild(element);
    record.element = element;
  }

  _removeRecord(runtimeId) {
    const record = this.active.get(runtimeId);
    if (!record) return;
    record.element?.remove();
    record.focus = null;
    this.active.delete(runtimeId);
    this._syncBackground();
  }

  _handleResize() {
    for (const record of this.active.values()) {
      const element =
        record.kind === 'focus_lines'
          ? this._buildFocusLinesElement(record, this._viewport())
          : this._buildBackgroundLayersElement(record);
      if (!element) continue;
      const parent = record.band === 'overlay' ? this.overlay : this.underlay;
      if (record.element) record.element.replaceWith(element);
      else parent.appendChild(element);
      record.element = element;
    }
  }

  _syncBackground() {
    const scene = this.sceneManager?.scene;
    if (!scene) return;
    const hasUnderlay = [...this.active.values()].some(
      (record) => record.band === 'underlay',
    );
    if (hasUnderlay && !this._backgroundCleared) {
      this._backgroundOriginal = scene.background;
      scene.background = null;
      this._backgroundCleared = true;
    } else if (!hasUnderlay && this._backgroundCleared) {
      this._restoreBackground();
    }
  }

  _restoreBackground() {
    const scene = this.sceneManager?.scene;
    if (scene && this._backgroundCleared) {
      scene.background = this._backgroundOriginal ?? null;
      this._backgroundCleared = false;
    }
  }

  // ---------------------------------------------------- Background-Layer (C1-C6)

  _buildBackgroundLayersElement(record) {
    const viewport = this._viewport();
    const { entry } = record;
    const root = makeDiv({
      position: 'absolute',
      inset: '0px',
      overflow: 'hidden',
      pointerEvents: 'none',
    });
    root.dataset.sceneVfxId = record.runtimeId;
    root.dataset.sceneVfxKind = entry.kind;

    const layers = [
      this._buildSolidLayer(entry.solid),
      this._buildGradientLayer(entry.gradient),
      this._buildPatternLayer(entry.pattern),
      this._buildTileLayer(entry.tile),
      this._buildScreenLayer(entry.screen, viewport),
      buildMarqueeElement(entry.marquee, viewport.width, viewport.height),
      ...this._buildScatterLayers(entry.scatters, viewport),
      this._buildFlashLayer(entry.flash),
    ];
    for (const layer of layers) if (layer) root.appendChild(layer);
    return root;
  }

  _buildSolidLayer(layer) {
    if (!layer?.enabled || typeof layer.color !== 'string' || layer.color.trim() === '') {
      return null;
    }
    return makeDiv({
      position: 'absolute',
      inset: '0px',
      backgroundColor: layer.color,
    });
  }

  _buildGradientLayer(layer) {
    if (!layer?.enabled || !Array.isArray(layer.stops) || layer.stops.length < 2) {
      return null;
    }
    const element = makeDiv({ position: 'absolute', inset: '0px' });
    element.style.background = gradientCss(layer);
    element.dataset.sceneVfxLayer = 'gradient';
    return element;
  }

  _buildPatternLayer(layer) {
    if (!layer?.enabled || layer.pattern === 'none' || layer.opacity <= 0) return null;
    const patternUrl = getSceneBackgroundPatternDataUrl({
      pattern: layer.pattern,
      color: layer.color,
      size: layer.size,
      spacing: layer.spacing,
    });
    if (!patternUrl) return null;
    const tileSize = getSceneBackgroundPatternTileSize({
      size: layer.size,
      spacing: layer.spacing,
    });
    const element = makeDiv({
      position: 'absolute',
      inset: '0px',
      backgroundImage: `url("${patternUrl}")`,
      backgroundRepeat: 'repeat',
      backgroundSize: `${tileSize}px ${tileSize}px`,
      opacity: layer.opacity,
    });
    element.dataset.sceneVfxLayer = 'pattern';
    return element;
  }

  _buildTileLayer(layer) {
    if (!layer?.enabled || layer.opacity <= 0 || layer.size <= 0) return null;
    const vector = directionVector(layer.direction);
    const moving = layer.speedPxPerSec > 0 && (vector.x !== 0 || vector.y !== 0);
    const element = makeDiv({
      position: 'absolute',
      inset: '0px',
      backgroundImage: `url("${layer.src}")`,
      backgroundRepeat: 'repeat',
      backgroundSize: `${layer.size}px ${layer.size}px`,
      opacity: layer.opacity,
    });
    element.dataset.sceneVfxLayer = 'tile';
    if (moving) {
      const shiftX = Math.sign(vector.x) * layer.size;
      const shiftY = Math.sign(vector.y) * layer.size;
      const cycleSec = Math.hypot(shiftX, shiftY) / layer.speedPxPerSec;
      element.style.setProperty('--scene-vfx-tile-x', `${shiftX}px`);
      element.style.setProperty('--scene-vfx-tile-y', `${shiftY}px`);
      element.style.animation = `scene-vfx-tile-drift ${cycleSec}s linear infinite`;
    }
    return element;
  }

  _buildScreenLayer(layer, viewport) {
    if (!layer?.enabled || layer.opacity <= 0 || !viewport.hasSize) return null;
    return layer.kind === 'rays'
      ? this._buildRaysScreen(layer, viewport)
      : this._buildLinesScreen(layer, viewport);
  }

  _buildRaysScreen(layer, viewport) {
    const size = 2 * Math.hypot(viewport.width, viewport.height);
    const outer = makeDiv({
      position: 'absolute',
      width: `${size}px`,
      height: `${size}px`,
      left: `${layer.centerX * viewport.width - size / 2}px`,
      top: `${layer.centerY * viewport.height - size / 2}px`,
      opacity: layer.opacity,
    });
    outer.dataset.sceneVfxLayer = 'rays';
    if (layer.turnSeconds !== 0) {
      const direction = layer.turnSeconds < 0 ? 'reverse' : 'normal';
      outer.style.animation = `scene-vfx-spin ${Math.abs(layer.turnSeconds)}s linear infinite ${direction}`;
    }

    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '-1 -1 2 2');
    svg.setAttribute('width', '100%');
    svg.setAttribute('height', '100%');
    if (layer.throbPerSec > 0) {
      svg.style.animation = `scene-vfx-throb ${1 / layer.throbPerSec}s ease-in-out infinite`;
    }
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', raysPath(layer));
    path.setAttribute('fill', layer.color);
    svg.appendChild(path);
    outer.appendChild(svg);
    return outer;
  }

  _buildLinesScreen(layer, viewport) {
    const lines = linesGeometry(layer, viewport.width, viewport.height);
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', String(viewport.width));
    svg.setAttribute('height', String(viewport.height));
    svg.dataset.sceneVfxLayer = 'lines';
    Object.assign(svg.style, {
      position: 'absolute',
      inset: '0px',
      opacity: String(layer.opacity),
      transformOrigin: '50% 0',
    });
    if (layer.swaySeconds > 0) {
      svg.style.animation = `scene-vfx-sway ${layer.swaySeconds}s ease-in-out infinite alternate`;
    }
    for (const line of lines) {
      const node = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      node.setAttribute('x1', String(line.x));
      node.setAttribute('y1', '0');
      node.setAttribute('x2', String(line.x));
      node.setAttribute('y2', String(line.length));
      node.setAttribute('stroke', layer.color);
      node.setAttribute('stroke-width', String(line.width));
      node.setAttribute('stroke-linecap', 'round');
      svg.appendChild(node);
    }
    return svg;
  }

  _buildScatterLayers(layers, viewport) {
    if (!Array.isArray(layers) || layers.length === 0 || !viewport.hasSize) return [];
    const placements = sceneScatterPlacements(
      layers.slice(0, SCENE_EFFECT_LIMITS.scatter.layers),
      viewport.width,
      viewport.height,
    );
    const containers = [];
    placements.forEach((layerPlacements) => {
      if (!layerPlacements || layerPlacements.length === 0) return;
      const container = makeDiv({
        position: 'absolute',
        inset: '0px',
        overflow: 'hidden',
        pointerEvents: 'none',
      });
      container.dataset.sceneVfxLayer = 'scatter';
      for (const placement of layerPlacements) {
        container.appendChild(this._buildScatterItem(placement));
      }
      containers.push(container);
    });
    return containers;
  }

  _buildScatterItem(placement) {
    const outer = makeDiv({
      position: 'absolute',
      left: `${placement.x}px`,
      top: `${placement.y}px`,
      width: `${placement.size}px`,
      height: `${placement.size}px`,
    });
    if (placement.drift) {
      outer.style.setProperty('--scene-vfx-drift-x', `${placement.drift.x}px`);
      outer.style.setProperty('--scene-vfx-drift-y', `${placement.drift.y}px`);
      outer.style.animation =
        `scene-vfx-drift ${placement.drift.durationSec}s linear ` +
        `${placement.drift.delaySec}s infinite`;
    }

    const spin = makeDiv({ width: '100%', height: '100%' });
    if (placement.spin) {
      spin.style.animation =
        `scene-vfx-spin ${placement.spin.durationSec}s linear ` +
        `${placement.spin.delaySec}s infinite ` +
        `${placement.spin.reverse ? 'reverse' : 'normal'}`;
    }

    const pulse = makeDiv({ width: '100%', height: '100%' });
    if (placement.pulse) {
      pulse.style.animation =
        `scene-vfx-${placement.pulse.name} ${placement.pulse.durationSec}s ease-in-out ` +
        `${placement.pulse.delaySec}s infinite`;
    }

    const item = makeDiv({
      width: '100%',
      height: '100%',
      backgroundImage: `url("${placement.item.src}")`,
      backgroundPosition: 'center',
      backgroundRepeat: 'no-repeat',
      backgroundSize: 'contain',
      opacity: placement.opacity,
    });
    item.dataset.sceneVfxItemId = placement.item.id;
    if (placement.rotationDeg !== 0) {
      item.style.transform = `rotate(${placement.rotationDeg}deg)`;
    }

    pulse.appendChild(item);
    spin.appendChild(pulse);
    outer.appendChild(spin);
    return outer;
  }

  _buildFlashLayer(layer) {
    if (!layer?.enabled || layer.durationMs <= 0) return null;
    const element = makeDiv({
      position: 'absolute',
      inset: '0px',
      backgroundColor: layer.color,
      opacity: 0,
      animation: `scene-vfx-flash ${layer.durationMs}ms ease-out both`,
    });
    element.dataset.sceneVfxLayer = 'flash';
    return element;
  }

  // ---------------------------------------------------------------- Focus Lines

  _buildFocusLinesElement(record, viewport) {
    if (!viewport.hasSize) return null;
    const { entry } = record;
    const target = this._resolveFocusTarget(entry, viewport);
    if (!target) return null;
    const polygons = buildFocusLinePolygons({
      animation: entry.animation,
      baseThicknessPx: entry.baseThicknessPx,
      lengthVariation: entry.lengthVariation,
      lineCount: entry.lineCount,
      opacity: entry.opacity,
      overscanPx: entry.overscanPx,
      seed: entry.seed,
      target,
      thicknessVariationPx: entry.thicknessVariationPx,
      viewport,
    });
    if (polygons.length === 0) return null;

    const root = makeDiv({
      position: 'absolute',
      inset: '0px',
      overflow: 'hidden',
      pointerEvents: 'none',
    });
    root.dataset.sceneVfxId = record.runtimeId;
    root.dataset.sceneVfxKind = entry.kind;
    root.dataset.sceneVfxRenderPlacement = entry.renderPlacement;

    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('viewBox', `0 0 ${viewport.width} ${viewport.height}`);
    Object.assign(svg.style, {
      position: 'absolute',
      inset: '0px',
      overflow: 'visible',
      pointerEvents: 'none',
    });

    const nodes = polygons.map((polygon) => {
      const node = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
      node.setAttribute('fill', entry.color);
      node.setAttribute('points', polygon.points);
      Object.assign(node.style, {
        opacity: '0',
        animationName: 'scene-vfx-focus-lines-flicker',
        animationDuration: `${polygon.animationDurationMs}ms`,
        animationDelay: `${polygon.animationDelayMs}ms`,
        animationIterationCount: 'infinite',
        animationTimingFunction: 'linear',
      });
      node.style.setProperty('--scene-vfx-focus-line-opacity', polygon.maxOpacity);
      svg.appendChild(node);
      return node;
    });

    root.appendChild(svg);
    record.focus = {
      target,
      polygons,
      nodes,
      viewportWidth: viewport.width,
      viewportHeight: viewport.height,
    };
    return root;
  }

  _resolveFocusTarget(entry, viewport) {
    if (entry.target.kind === 'manual_box') {
      const rect = entry.target.rect;
      const width = Math.max(1, rect.width * viewport.width);
      const height = Math.max(1, rect.height * viewport.height);
      const x = Math.max(0, Math.min(viewport.width - width, rect.x * viewport.width));
      const y = Math.max(0, Math.min(viewport.height - height, rect.y * viewport.height));
      return {
        source: 'manual_box',
        rectPx: { x, y, width, height },
        centerPx: { x: x + width / 2, y: y + height / 2 },
        pointsPx: [{ x: x + width / 2, y: y + height / 2 }],
      };
    }
    return this._resolveAvatarFaceTarget(entry.target.paddingXPx, entry.target.paddingYPx);
  }

  /**
   * Naeherung fuer animamas `Avatar.resolveFocusLinesFaceTarget`: der Client hat
   * keinen Gesichtslandmark-Service, deshalb wird die Kopf-Bone ueber die
   * Kamera in Bildschirm-Koordinaten projiziert und eine Kopf-Box darum gelegt.
   */
  _resolveAvatarFaceTarget(paddingXPx, paddingYPx) {
    const viewport = this._viewport();
    if (!viewport.hasSize) return null;
    const camera = this.sceneManager?.camera;
    const head = this.vrmController?.getBoneNode?.('head');
    if (!camera || !head) return null;

    const center = new THREE.Vector3();
    head.getWorldPosition(center);
    const right = new THREE.Vector3()
      .setFromMatrixColumn(camera.matrixWorld, 0)
      .normalize();
    const up = new THREE.Vector3()
      .setFromMatrixColumn(camera.matrixWorld, 1)
      .normalize();

    const centerPx = projectToScreen(center, camera, viewport);
    const rightPx = projectToScreen(
      center.clone().addScaledVector(right, AVATAR_FACE_HALF_WIDTH_M),
      camera,
      viewport,
    );
    const topPx = projectToScreen(
      center.clone().addScaledVector(up, AVATAR_FACE_HALF_HEIGHT_M),
      camera,
      viewport,
    );

    const halfWidth = Math.abs(rightPx.x - centerPx.x);
    const halfHeight = Math.abs(topPx.y - centerPx.y);
    const width = Math.max(1, halfWidth * 2 + paddingXPx * 2);
    const height = Math.max(1, halfHeight * 2 + paddingYPx * 2);
    const x = Math.max(0, Math.min(viewport.width - width, centerPx.x - width / 2));
    const y = Math.max(0, Math.min(viewport.height - height, centerPx.y - height / 2));

    return {
      source: 'avatar_face',
      rectPx: { x, y, width, height },
      centerPx: { x: x + width / 2, y: y + height / 2 },
      pointsPx: [{ x: centerPx.x, y: centerPx.y }],
    };
  }

  _refreshFocusLineTargets() {
    if (!this.isInitialized) return;
    const viewport = this._viewport();
    if (!viewport.hasSize) return;
    for (const record of this.active.values()) {
      if (record.kind !== 'focus_lines' || !record.focus) continue;
      if (record.entry.target.kind !== 'avatar_face') continue;

      const nextTarget = this._resolveAvatarFaceTarget(
        record.entry.target.paddingXPx,
        record.entry.target.paddingYPx,
      );
      if (areResolvedTargetsSimilar(record.focus.target, nextTarget)) continue;

      const polygons = buildFocusLinePolygons({
        animation: record.entry.animation,
        baseThicknessPx: record.entry.baseThicknessPx,
        lengthVariation: record.entry.lengthVariation,
        lineCount: record.entry.lineCount,
        opacity: record.entry.opacity,
        overscanPx: record.entry.overscanPx,
        seed: record.entry.seed,
        target: nextTarget,
        thicknessVariationPx: record.entry.thicknessVariationPx,
        viewport,
      });

      if (polygons.length !== record.focus.nodes.length) {
        // Andere Polygon-Anzahl -> Element komplett neu aufbauen.
        const element = this._buildFocusLinesElement(record, viewport);
        if (element && record.element) {
          record.element.replaceWith(element);
          record.element = element;
        }
        continue;
      }

      polygons.forEach((polygon, index) => {
        record.focus.nodes[index].setAttribute('points', polygon.points);
        record.focus.nodes[index].style.setProperty(
          '--scene-vfx-focus-line-opacity',
          polygon.maxOpacity,
        );
      });
      record.focus.target = nextTarget;
    }
  }
}

// ------------------------------------------------------------------ Helfer

function makeDiv(styles) {
  const element = document.createElement('div');
  applyStyle(element, styles);
  return element;
}

function applyStyle(node, styles) {
  for (const [key, value] of Object.entries(styles)) {
    if (value === undefined || value === null) continue;
    node.style[key] = String(value);
  }
}

function projectToScreen(worldPoint, camera, viewport) {
  const ndc = worldPoint.clone().project(camera);
  return {
    x: ((ndc.x + 1) / 2) * viewport.width,
    y: ((1 - ndc.y) / 2) * viewport.height,
  };
}
