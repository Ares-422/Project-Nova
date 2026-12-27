// src/core/SceneManager.js

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CONFIG } from '../../config/default.config.js';
import { createLogger, throttle } from '../utils/helpers.js';
import { Bokeh } from './Bokeh.js';

const logger = createLogger('SceneManager', CONFIG.debug.logLevel);

export class SceneManager {
  constructor(containerElement) {
    this.container = containerElement;
    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this.controls = null;
    this.bokeh = null;
    this.lights = { key: null, fill: null, ambient: null };
    this.clock = new THREE.Clock();
    this.animationId = null;
    this.isRunning = false;
    this.resizeHandler = throttle(() => this._onResize(), 100);
  }

  init() {
    logger.info('Initializing SceneManager');

    // Renderer
    this.renderer = new THREE.WebGLRenderer({
      alpha: CONFIG.renderer.alpha,
      antialias: true,
    });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setPixelRatio(CONFIG.renderer.pixelRatio);

    // Fix: VRM/VRoid textures are sRGB-encoded. Without outputColorSpace
    // Three.js renders them as linear -> the result looks pale/desaturated,
    // regardless of how detailed the model itself is.
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    const toneMapping = CONFIG.renderer.toneMapping || 'NoToneMapping';
    this.renderer.toneMapping = THREE[toneMapping] ?? THREE.NoToneMapping;
    this.renderer.toneMappingExposure = CONFIG.renderer.toneMappingExposure;

    if (CONFIG.renderer.shadowMapEnabled) {
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE[CONFIG.renderer.shadowMapType];
    }

    this.container.appendChild(this.renderer.domElement);
    logger.debug(
      `Renderer created: ${window.innerWidth}x${window.innerHeight}, alpha=${CONFIG.renderer.alpha}, pixelRatio=${CONFIG.renderer.pixelRatio}, toneMapping=ACESFilmic@${CONFIG.renderer.toneMappingExposure}, outputColorSpace=${this.renderer.outputColorSpace}, shadowMap=${CONFIG.renderer.shadowMapEnabled ? CONFIG.renderer.shadowMapType : 'off'}`,
    );

    // Scene
    this.scene = new THREE.Scene();
    // Fix: null + alpha:true made the scene ALWAYS render completely
    // transparent. In the Electron overlay (transparent:true window for OBS)
    // that is correctly intended. In the normal browser preview (index.html,
    // no Electron window) <body> has no background color, though ->
    // browser white shows through, which makes every alpha-blended
    // VRM material (wings, dress hem, veil etc.) look almost invisible/pale.
    // Therefore: set a fixed scene color only outside the overlay, so
    // transparent materials regain contrast.
    this._isOverlay =
      window.location.pathname.includes('/overlay/') || window.location.pathname.includes('\\overlay\\');
    if (this._isOverlay) {
      this.scene.background = null;
      logger.info('Overlay context detected -> scene background stays transparent (for OBS/Electron).');
    } else {
      this.scene.background = new THREE.Color(CONFIG.renderer.backgroundColor);
      logger.info(
        `Browser preview detected -> scene background set to #${CONFIG.renderer.backgroundColor.toString(16)} (prevents white bleed with transparent materials).`,
      );
    }

    // Camera
    const { fov, near, far, position, target } = CONFIG.camera;
    this.camera = new THREE.PerspectiveCamera(fov, window.innerWidth / window.innerHeight, near, far);
    this.camera.position.set(position.x, position.y, position.z);

    // Controls
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(target.x, target.y, target.z);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.05;
    this.controls.zoomSpeed = 1.0;
    this.controls.rotateSpeed = 1.0;
    this.controls.update();

    // Lights
    this._setupLights();

    // Bokeh (depth of field, ported from Riko - see core/Bokeh.js). In the
    // overlay context (transparent Electron window for OBS streaming) DoF is
    // forced off hard, because the bokeh shader makes the canvas opaque and
    // would thus destroy the transparency - regardless of what
    // CONFIG.rendering.bokeh.enabled says.
    this.bokeh = new Bokeh({
      renderer: this.renderer,
      scene: this.scene,
      camera: this.camera,
      controls: this.controls,
    });
    const bokehSettings = { ...CONFIG.rendering.bokeh };
    if (this._isOverlay && bokehSettings.enabled) {
      logger.warn(
        'Bokeh/DoF enabled in CONFIG, but overlay context detected - force-disabled (transparency takes priority).',
      );
      bokehSettings.enabled = false;
    }
    this.bokeh.apply(bokehSettings);

    // Event listeners
    window.addEventListener('resize', this.resizeHandler);

    logger.info('SceneManager initialized');
    return this;
  }

  _setupLights() {
    const { directional, fill, ambient } = CONFIG.lights;

    const dirLight = new THREE.DirectionalLight(directional.color, directional.intensity);
    dirLight.position.set(directional.position.x, directional.position.y, directional.position.z);
    dirLight.castShadow = true;
    dirLight.receiveShadow = false;
    dirLight.shadow.mapSize.width = 1024;
    dirLight.shadow.mapSize.height = 1024;
    this.scene.add(dirLight);
    this.lights.key = dirLight;

    // Fill light: weaker, from the opposite side, casts NO shadow.
    // Ensures the dark MToon shadow side does not go completely black
    // without flattening the shading itself.
    if (fill) {
      const fillLight = new THREE.DirectionalLight(fill.color, fill.intensity);
      fillLight.position.set(fill.position.x, fill.position.y, fill.position.z);
      fillLight.castShadow = false;
      this.scene.add(fillLight);
      this.lights.fill = fillLight;
    }

    const ambientLight = new THREE.AmbientLight(ambient.color, ambient.intensity);
    this.scene.add(ambientLight);
    this.lights.ambient = ambientLight;

    logger.debug(
      `Lights: directional=${directional.intensity} fill=${fill?.intensity ?? 'off'} ambient=${ambient.intensity}`,
    );
  }

  startAnimationLoop(updateCallback) {
    if (this.isRunning) return;
    this.isRunning = true;

    const animate = () => {
      if (!this.isRunning) return;
      this.animationId = requestAnimationFrame(animate);

      const deltaTime = Math.min(this.clock.getDelta(), 0.033); // Cap at 30fps max delta

      if (updateCallback) updateCallback(deltaTime);

      this.controls.update(); // Only needed if damping or autoRotate
      // Runs through Bokeh.render(): renders exactly as before (renderer.render)
      // when DoF is off, otherwise through the EffectComposer.
      this.bokeh.render();
    };

    animate();
    logger.info('Animation loop started');
  }

  stopAnimationLoop() {
    this.isRunning = false;
    if (this.animationId) {
      cancelAnimationFrame(this.animationId);
      this.animationId = null;
    }
    logger.info('Animation loop stopped');
  }

  _onResize() {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.bokeh?.setSize(window.innerWidth, window.innerHeight);
    logger.debug(`Resized to ${window.innerWidth}x${window.innerHeight}`);
  }

  setBackgroundImage(imageUrl) {
    const texture = new THREE.TextureLoader().load(imageUrl);
    this.scene.background = texture;
  }

  setBackgroundColor(color) {
    this.scene.background = new THREE.Color(color);
  }

  addToScene(object) {
    this.scene.add(object);
  }

  removeFromScene(object) {
    this.scene.remove(object);
  }

  dispose() {
    this.stopAnimationLoop();
    window.removeEventListener('resize', this.resizeHandler);

    this.bokeh?.composer?.dispose?.();
    this.bokeh = null;

    if (this.renderer) {
      this.renderer.dispose();
      this.renderer.domElement.remove();
    }

    this.scene = null;
    this.camera = null;
    this.controls = null;

    logger.info('SceneManager disposed');
  }
}
