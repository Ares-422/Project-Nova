// src/core/Bokeh.js
//
// Ported from Riko (client/core/bokeh.js). Depth of field - the camera blur
// effect that draws the background out of focus and keeps the character sharp.
// This cannot be reproduced with lights: the image must first be rendered and
// then blurred depending on the distance to the camera. That is why the scene
// runs through an EffectComposer instead of directly to the canvas.
//
// IMPORTANT (Nova-specific, see SceneManager._isOverlay):
// The bokeh shader writes Alpha=1.0 to EVERY pixel -> this makes the canvas
// OPAQUE. That is incompatible with the transparent Electron overlay window
// that Nova uses for OBS streaming overlays (transparent background).
// Therefore: disabled by default (CONFIG.rendering.bokeh.enabled = false) AND
// additionally forced off hard as soon as SceneManager detects the overlay
// context - regardless of what is in the config. Only usefully usable in the
// normal browser preview.
//
// When it is off, nothing changes: renderer.render() runs exactly as before,
// no render targets are created. The composer is built only on first enable.

import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { BokehPass } from 'three/addons/postprocessing/BokehPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

// The shader blurs by (focus - distance) * aperture, in meters. At room
// scale, a few meters of blur needs about 1% screen offset, so a control at
// full strength lands at about 0.008.
const APERTURE_AT_FULL_STRENGTH = 0.008;

export class Bokeh {
  constructor({ renderer, scene, camera, controls = null }) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.controls = controls; // for auto-focus, optional
    this.composer = null;
    this.pass = null;
    this.settings = null;
  }

  _build() {
    const { renderer, scene, camera } = this;
    const composer = new EffectComposer(renderer);
    composer.setPixelRatio(renderer.getPixelRatio());
    composer.setSize(window.innerWidth, window.innerHeight);
    composer.addPass(new RenderPass(scene, camera));

    const pass = new BokehPass(scene, camera, { focus: 3, aperture: 0, maxblur: 0.01 });
    composer.addPass(pass);
    // OutputPass is not optional: three.js skips tonemapping when rendering
    // to a buffer instead of to the canvas - without this, the image would
    // suddenly look brighter/flatter when bokeh is enabled.
    composer.addPass(new OutputPass());

    this.composer = composer;
    this.pass = pass;
    console.log('[bokeh] composer built (RenderPass -> BokehPass -> OutputPass)');
  }

  apply(settings) {
    this.settings = settings;
    if (!settings?.enabled) return;
    if (!this.composer) this._build();
    this.pass.uniforms.aperture.value = settings.strength * APERTURE_AT_FULL_STRENGTH;
    this.pass.uniforms.maxblur.value = settings.maxBlur;
    console.log(
      `[bokeh] on - focus ${settings.focus.toFixed(2)}m ` +
        `strength ${settings.strength} maxblur ${settings.maxBlur}` +
        (settings.autoFocus ? ' (auto-focus follows the orbit target)' : ''),
    );
  }

  /** Forces off - e.g. in the Electron overlay, where the canvas must stay transparent. */
  forceDisable(reason = '') {
    if (this.settings) this.settings.enabled = false;
    console.log(`[bokeh] force-disabled${reason ? ` (${reason})` : ''}`);
  }

  /**
   * Draws the image - through the composer when depth of field is on,
   * otherwise directly to the canvas. When "off" this is exactly
   * renderer.render(), so it is safe to call unconditionally from any render loop.
   */
  render() {
    const s = this.settings;
    if (!s?.enabled || !this.composer) {
      this.renderer.render(this.scene, this.camera);
      return;
    }
    // Auto-focus keeps in focus whatever the orbit controls are currently aiming at.
    this.pass.uniforms.focus.value =
      s.autoFocus && this.controls ? this.camera.position.distanceTo(this.controls.target) : s.focus;
    this.composer.render();
  }

  setSize(width, height) {
    this.composer?.setSize(width, height);
  }
}
