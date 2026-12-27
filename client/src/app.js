// src/app.js

import { CONFIG } from '../config/default.config.js';
import { SceneManager } from './core/SceneManager.js';
import { VRMController } from './core/VRMController.js';
import { IdleLife } from './core/IdleLife.js';
import { MovementController } from './core/MovementController.js';
import { ShaderSettings } from './core/ToonSettings.js';
import { ToonShaderController } from './core/ToonShader.js';
import { SpringBonePhysics } from './core/SpringBonePhysics.js';
import { WindManager } from './core/WindManager.js';
import { TouchInteractionManager } from './interaction/TouchInteractionManager.js';
import { AudioManager } from './managers/AudioManager.js';
import { ExpressionManager } from './managers/ExpressionManager.js';
import { LipSyncManager } from './managers/LipSyncManager.js';
import { IdleAnimationManager } from './managers/IdleAnimationManager.js';
import { WebSocketManager } from './managers/WebSocketManager.js';
import { SubtitleManager } from './managers/SubtitleManager.js';
import { ChatClient } from './managers/ChatClient.js';
import { MemoryClient } from './managers/MemoryClient.js';
import { DebugSystem } from './systems/DebugSystem.js';
import { UIManager } from './ui/UIManager.js';
import { UserSettings } from './utils/settings.js';
import { resolveQuality, effectivePixelRatio } from './utils/quality.js';
import { SceneVFXController } from './vfx/scene/SceneVFXController.js';
import { ParticleVFXController } from './vfx/particle/ParticleVFXController.js';
import { loadParticleVFVCatalog } from './vfx/particle/catalog.js';
import { AvatarVFXRuntime } from './vfx/avatar/AvatarVFXRuntime.js';
import { createLogger } from './utils/helpers.js';
import { stripTags } from './utils/textTags.js';

const logger = createLogger('App', CONFIG.debug.logLevel);

class VRMApplication {
  constructor() {
    this.sceneManager = null;
    this.vrmController = null;
    this.animationMixer = null;
    this.audioManager = null;
    this.expressionManager = null;
    this.lipSyncManager = null;
    this.mtoonTuner = null;
    this.springBonePhysics = null;
    this.windManager = null;
    this.idleAnimationManager = null;
    this.idleLife = null;
    this.touchInteractionManager = null;
    this.webSocketManager = null;
    this.subtitleManager = null;
    this.debugSystem = null;
    this.uiManager = null;
    this.userSettings = null;
    this._settingsDisposer = null;
    this._wsStatusDisposer = null;
    this.sceneVFXController = null;
    this.particleVFXController = null;
    this.avatarVFXRuntime = null;

    this.isInitialized = false;
    this.isShuttingDown = false;

    // Random idle animations (plan item 5): the catalog is loaded once
    // at startup, after that selection runs fully offline/locally.
    this._idleAnimationCatalog = [];
    this._idleClipElapsed = 0;
    this._idleClipThreshold = 0;
    this._activeIdleClip = null;
    this._lastCameraPosition = null;

    // Timer handles of the currently running script timeline (EXPRESSION/
    // ANIMATION events from the new tag format, see _handleStartAnimation) -
    // must be cancelled explicitly on a new/interrupted response,
    // otherwise old timers still fire in the middle of the new response.
    this._speechGeneration = 0;
    this._scriptTimers = [];

    // [MOTION:...] toggles switched on by the current response (switched off again when
    // the audio ends or a new response starts).
    this._activeMotions = new Set();
  }

  async init() {
    try {
      logger.info('='.repeat(50));
      logger.info('VRM Application v2.0.0 starting...');
      logger.info('='.repeat(50));

      // Scene Manager
      this.sceneManager = new SceneManager(document.body);
      this.sceneManager.init();

      // VRM Controller
      this.vrmController = new VRMController(this.sceneManager);
      await this.vrmController.load(CONFIG.paths.vrm);

      // Endfield-style cel shader (core/ToonShader.js) + settings (core/ToonSettings.js).
      // Values come from localStorage, are editable in the "Shader" debug tab and
      // can be exported/imported as JSON. Replaces the former MToonTuner tuning.
      this.shaderSettings = new ShaderSettings();
      this.shaderSettings.loadLocal();
      this.toonShader = new ToonShaderController(this.vrmController.vrm, {
        sceneManager: this.sceneManager,
        logger,
      });
      this.toonShader.apply(this.shaderSettings.get());
      this._unsubShader = this.shaderSettings.subscribe((values) => {
        this.toonShader?.apply(values);
        this.idleLife?.configureBreathing(values.breathing);
      });

      // SpringBone physics tuning, step 1/3 (see core/SpringBonePhysics.js):
      // add missing body colliders (among others, both bust chains had none in
      // the model export) + movement strength per category from the config.
      this.springBonePhysics = new SpringBonePhysics(this.vrmController.vrm);
      this.springBonePhysics.apply(CONFIG.springBonePhysics);

      // Wind, step 2/3 (see core/WindManager.js): gentle base motion
      // for hair/tail/ears; chest feathers react to camera drag. Must run AFTER
      // SpringBonePhysics.apply(), so that any gravityDir values changed there
      // (the collider fix does not change them, but the original
      // model value is certainly final at this point) are taken over as
      // the base direction for the wind.
      this.windManager = new WindManager(this.vrmController.vrm);
      this.windManager.init(CONFIG.wind);

      // Movement Controller (single-mixer architecture: base idle layer +
      // additive gesture layer + external one-off animations, ported from
      // the 2nd client - see planning notes)
      this.animationMixer = new MovementController(this.vrmController, this.sceneManager);
      this.animationMixer.init();
      this.animationMixer.onFinished(() => {
        logger.debug('External animation finished');
      });

      // Load the permanent base idle animation (default: idle_generic).
      // If that fails, the avatar stays in the VRM rest pose - fail-soft,
      // not a showstopper for the rest of the app.
      await this.animationMixer.loadBaseIdleAnimation(CONFIG.animationServer.baseIdleClipPath);

      // Audio Manager
      this.audioManager = new AudioManager();
      await this.audioManager.init();

      // Expression Manager
      this.expressionManager = new ExpressionManager(this.vrmController);
      this.expressionManager.init();
      this.expressionManager.reset();

      // LipSync Manager
      this.lipSyncManager = new LipSyncManager(this.expressionManager, this.audioManager);
      // Reset viseme cache to ensure it uses the new VRM's expressions
      this.lipSyncManager.resetVisemeCache();

      // Idle Animation Manager (movementController as 4th parameter for
      // gating the arms-down pose/body sway during external animations)
      this.idleAnimationManager = new IdleAnimationManager(
        this.vrmController,
        this.sceneManager,
        this.audioManager,
        this.animationMixer,
      );
      await this.idleAnimationManager.loadPlugin();
      // Enables audio-reactive upper-body/shoulder movement during the
      // 'talking' state (see _updateTalkingState) - the voice volume
      // now drives visible body movement, not just the mouth.
      this.idleAnimationManager.lipSyncManager = this.lipSyncManager;

      // Liveliness layer (brows, gaze jumps, weight shifting, ears,
      // tail, fatigue ...). Only runs during calm idle, see core/IdleLife.js.
      this.idleLife = new IdleLife({
        vrm: this.vrmController,
        idle: this.idleAnimationManager,
        wind: this.windManager,
        audio: this.audioManager,
        config: CONFIG.idle.life,
        logger,
      });
      this.idleLife.configureBreathing(this.shaderSettings.get().breathing);

      // Load state-specific poses as additive layers (they sit on top of the
      // base idle pose). Naming 'pose_<state>' follows CONFIG.idle.
      // statePoses.clips - IdleAnimationManager.setState() drives the
      // weights on top of them. Individual clips may fail (fail-soft,
      // as everywhere else in the project) without blocking the rest of startup.
      if (CONFIG.idle.statePoses?.enabled) {
        for (const [state, path] of Object.entries(CONFIG.idle.statePoses.clips)) {
          await this.animationMixer.loadAdditiveAnimation(path, `pose_${state}`);
        }
      }

      // Touch interaction (ported from Riko, see interaction/
      // TouchInteractionManager.js): Nova previously had no click/
      // touch detection on the character at all, even though the matching reaction
      // gestures (gesture_headpat.vrma, gesture_touch_ears.vrma, ...) were already
      // in the project.
      this.touchInteractionManager = new TouchInteractionManager(
        this.sceneManager,
        this.vrmController,
        this.animationMixer,
        this.idleAnimationManager,
        this.expressionManager,
      );
      this.touchInteractionManager.init();

      // WebSocket Manager
      this.webSocketManager = new WebSocketManager();
      this._setupWebSockets();

      // Load the random idle catalog (manifests) once - after that
      // selection runs offline, no further network call needed.
      await this._loadIdleAnimationCatalog();

      // Subtitle Manager
      this.subtitleManager = new SubtitleManager();
      this.subtitleManager.init();

      // Scene VFX (DOM/SVG layer, see vfx/scene): content from
      // client/vfx/scene, controlled via the debug menu. Must run AFTER the
      // VRM load, since focus-lines effects project the head bone.
      this.sceneVFXController = new SceneVFXController(this.sceneManager, this.vrmController);
      await this.sceneVFXController.init();

      // Particle VFX (three.quarks, see vfx/particle): catalog from
      // client/vfx/particle, controlled via the debug menu. Needs the
      // loaded VRM, since effects are placed on avatar bones.
      const particleCatalog = await loadParticleVFVCatalog().catch((error) => {
        logger.warn('Particle VFX catalog could not be loaded', error);
        return [];
      });
      this.particleVFXController = new ParticleVFXController(this.vrmController, particleCatalog);

      // Avatar VFX (canvas 2D compositing + face anchors, see vfx/avatar):
      // content from client/vfx/avatar, controlled via the debug menu. Builds
      // an avatar target from the loaded VRMController and instantiates
      // animama's AvatarVFXController 1:1.
      this.avatarVFXRuntime = new AvatarVFXRuntime(this.vrmController);
      await this.avatarVFXRuntime.init();

      // Debug System
      this.debugSystem = new DebugSystem(
        this.vrmController,
        this.expressionManager,
        this.idleAnimationManager,
        this.audioManager,
        this.webSocketManager,
        this.subtitleManager,
        this.animationMixer,
        this.sceneVFXController,
        this.particleVFXController,
        this.avatarVFXRuntime,
      );
      this.debugSystem.shaderSettings = this.shaderSettings;
      this.debugSystem.init();
      // Timeline channels hair.* steer the hair through the WindManager.
      this.debugSystem.timeline.setWind(this.windManager);
      // Chat-triggered custom animations ([CUSTOM:...]): load clips/sequences in the background.
      this.debugSystem.customAnimations.prefetch();

      // Web UI: settings, connection, chat input and debug access.
      this.userSettings = new UserSettings();
      this.uiManager = new UIManager({
        settings: this.userSettings,
        chatClient: new ChatClient(),
        memoryClient: new MemoryClient(),
        onToggleDebug: (visible) => this.debugSystem?.setVisible(visible),
        isDebugVisible: () => !!this.debugSystem?.isVisible,
      });
      this.uiManager.init();
      this._wsStatusDisposer = this.webSocketManager.onStatusChange((status) =>
        this.uiManager?.setConnection(status),
      );
      this._settingsDisposer = this.userSettings.onChange((key, value) => {
        if (key === 'volume') this.audioManager.setVolume(value);
        else if (key === 'muted') this.audioManager.setMuted(value);
        else if (key === 'subtitles') this.subtitleManager.setEnabled(value);
        else if (key === 'subtitleScale') {
          this.subtitleManager.container.style.fontSize = `${Number.parseFloat(CONFIG.subtitle.fontSize) * value}px`;
        } else if (key === 'quality') {
          const quality = resolveQuality(value);
          this.sceneManager.renderer.setPixelRatio(effectivePixelRatio(window.devicePixelRatio, quality));
        }
      });
      this.audioManager.setVolume(this.userSettings.get('volume'));
      this.audioManager.setMuted(this.userSettings.get('muted'));
      this.subtitleManager.setEnabled(this.userSettings.get('subtitles'));
      this.subtitleManager.container.style.fontSize = `${Number.parseFloat(CONFIG.subtitle.fontSize) * this.userSettings.get('subtitleScale')}px`;
      this.sceneManager.renderer.setPixelRatio(
        effectivePixelRatio(window.devicePixelRatio, resolveQuality(this.userSettings.get('quality'))),
      );
      const wsStatus = this.webSocketManager.getConnectionState('main');
      this.uiManager.setConnection({
        status: wsStatus === 'open' ? 'open' : wsStatus === 'closed' ? 'reconnecting' : 'connecting',
      });

      // Set initial idle state
      this.idleAnimationManager.setState('idle');

      this.isInitialized = true;

      // Start animation loop
      this.sceneManager.startAnimationLoop((deltaTime) => this._update(deltaTime));

      logger.info('VRM Application ready');

      // Show ready indicator
      this._showReadyIndicator();
    } catch (err) {
      logger.error('Fatal initialization error', err);
      this._showErrorOverlay(err);
      throw err;
    }
  }

  _setupWebSockets() {
    // Main WebSocket for audio, expressions and (new) animation manifests.
    // The former second connection to the animation server (port 8002) was
    // removed - animations now arrive as part of the unified
    // start_animation call over this single connection (see plan item 3).
    this.webSocketManager.connect('main', CONFIG.ws.main, (event) => {
      try {
        const msg = JSON.parse(event.data);
        this._handleMainMessage(msg);
      } catch (err) {
        logger.error('Failed to parse main WS message', err);
      }
    });

    // Register message type handlers (only for types not already handled in per-connection callbacks)
    this.webSocketManager.onMessageType('set_expression', (msg) => this._handleSetExpression(msg));
    this.webSocketManager.onMessageType('set_state', (msg) => this._handleSetState(msg));
  }

  _handleMainMessage(msg) {
    if (msg.type === 'start_animation') {
      this._handleStartAnimation(msg);
    } else if (msg.type === 'stop') {
      this._handleStop();
    } else if (msg.type === 'bond_up') {
      this._handleBondUp(msg);
    }
  }

  /** Interrupt: the user wrote while the avatar was still speaking. */
  _handleStop() {
    this._speechGeneration += 1; // a reply that is still loading must not start anymore
    this.audioManager.stop();
    this.lipSyncManager?.setCueTimeline([]);
    this.subtitleManager.hide();
    this._clearScriptTimers();
    this._resetResponseMotions();
    this._stopResponseVfx();
    this.expressionManager.setExclusiveExpression('neutral');
    // 'thinking' is left alone: the server has already set it for the next reply.
    if (this.idleAnimationManager.activeState === 'talking') this.idleAnimationManager.setState('idle');
  }

  /** New relationship level: a short effect and a line on screen, once the reply is over. */
  _handleBondUp({ level, name }) {
    const celebrate = () => {
      this.particleVFXController?.play('heart-burst');
      this.subtitleManager.showSubtitle(`Level ${level} · ${name}`, 4, 'word');
    };
    if (this.audioManager.isPlaying)
      this.audioManager.audioElement.addEventListener('ended', () => setTimeout(celebrate, 100), {
        once: true,
      });
    else celebrate();
  }

  async _handleStartAnimation(msg) {
    const {
      audio_path,
      audio_text,
      audio_duration,
      expression,
      emotion,
      emotion_intensity,
      script = [],
      lip_sync_cues = [],
      idle_expression,
    } = msg;
    const generation = ++this._speechGeneration;

    logger.info(`Starting animation: ${audio_path || 'no audio'} (${script.length} script event(s))`);

    // Every new activity takes precedence over a currently running
    // random idle clip AND over the timer timeline of a still-running,
    // but interrupted previous response.
    this._stopIdleClip();
    this._clearScriptTimers();
    this._resetResponseMotions();
    this._stopResponseVfx();

    // Since the new tag format, emotion/emotion_intensity are PURELY
    // TTS-side (the [EMOTION:...] tag has a different vocabulary than the
    // visual expressions - e.g. "afraid"/"disgusted"/"melancholic"/
    // "calm" are valid TTS emotions, but not VRM facial expressions). The
    // client no longer applies this visually (that was the old
    // setEmotion() logic) - otherwise it would again work against the
    // EXPRESSION timeline below, like the neutral-force bug from
    // earlier. Only logged for information.
    if (emotion) {
      logger.debug(`TTS emotion (audio only, no visual effect): ${emotion} @ ${emotion_intensity ?? 1.0}`);
    }

    // Set the start expression immediately (first [EXPRESSION:...] tag of the
    // LLM response, = "expression" here) - before audio is loaded,
    // so the face does not stay empty/neutral while loading.
    // After that the script timeline below takes over (it may set the same value
    // again, which is harmless).
    let activeExpression = expression || 'neutral';
    let activeIntensity = 1.0;
    if (activeExpression !== 'neutral') {
      this.expressionManager.setExpression(activeExpression, activeIntensity);
    }

    // audio_text arrives from the server already tag-free (parsed.speak_text, see
    // chat_server/utils.py::parse_llm_output - that is also exactly the text
    // that went to the TTS). stripTags() here is only an additional
    // safety net for the subtitle display, see utils/textTags.js.
    const cleanText = stripTags(audio_text || '');

    const runExpressionEvent = (entry) => {
      activeExpression = entry.name;
      activeIntensity = entry.intensity ?? 1.0;
      // Smooth transition instead of a hard cut - feels more natural for a change
      // in the middle of a sentence than an immediate jump.
      // autoReset=false: the expression holds until the NEXT tag (or until
      // audio ends), no automatic jump back after 1.2s (that is
      // only meant for one-off short reactions like touch interactions).
      this.expressionManager.blendToExpression(
        entry.name,
        CONFIG.expressions.transitionSeconds,
        activeIntensity,
        false,
      );
    };

    const runAnimationEvent = async (entry) => {
      if (!entry.manifest) {
        logger.warn(`Animation '${entry.name}' received no manifest from the server - skipped.`);
        return;
      }
      // Manifest blending with the CURRENTLY active expression (may have changed
      // in the meantime due to an earlier EXPRESSION event, see
      // runExpressionEvent above) - same logic as the old single
      // animation path, only now per event instead of once per response.
      this.expressionManager.applyManifestBlend(
        entry.manifest.FacialExpressions,
        activeExpression,
        activeIntensity,
      );
      if (!audio_path) {
        // No audio -> static mouth-shape baseline from the manifest (as
        // before). With audio, the audio-based LipSync takes over instead.
        this.expressionManager.applyVokalBaseline(entry.manifest.VokalExpressions);
      }
      await this._playAnimationFromManifest(entry.manifest);
    };

    // [VFX:<system>:<id>] event: the system determines the responsible
    // controller (scene/particle/avatar, see app init above). The id is
    // already validated against the catalog server-side, so here it is only
    // passed on to the matching controller.
    const runVfxEvent = async (entry) => {
      const system = entry.system;
      const id = entry.name;
      if (system === 'scene') this.sceneVFXController?.play(id);
      else if (system === 'particle') this.particleVFXController?.play(id);
      else if (system === 'avatar') await this.avatarVFXRuntime?.play(id);
      else logger.warn(`VFX event with unknown system '${system}' - skipped.`);
    };

    // [MOTION:<name>] event (toggle, enabled=true switches the block on, false off). Runs on the
    // timer like the other events; the blocks are switched off again when the audio ends.
    const runMotionEvent = (entry) => {
      const blocks = this.debugSystem?.motionBlocks;
      if (!blocks) return;
      const on = entry.enabled !== false;
      blocks.setActive(entry.name, on);
      if (on) this._activeMotions.add(entry.name);
      else this._activeMotions.delete(entry.name);
    };

    // [CUSTOM:...] event: a custom clip or sequence from the Animations tab. The name was
    // matched against the same files by the server (chat_server/custom_anim_match.py).
    const runCustomEvent = async (entry) => {
      const started = await this.debugSystem?.customAnimations?.play(entry.kind, entry.name);
      if (!started)
        logger.warn(`Custom animation '${entry.name}' (${entry.kind || '?'}) not found - skipped.`);
    };

    // {type:'pose'} event (BEAT mode): hold a body pose until the next pose event / 'neutral'.
    const runPoseEvent = async (entry) => {
      const ok = await this.debugSystem?.poseRunner?.play(entry.name);
      if (!ok) logger.warn(`Pose '${entry.name}' not found - skipped.`);
    };

    if (audio_path) {
      const audioUrl = `${CONFIG.audio.baseUrl}/${audio_path.replace(/\\/g, '/')}`;
      await this.audioManager.setupAudio(audioUrl);
      if (generation !== this._speechGeneration) return; // stopped or replaced while loading
      this.lipSyncManager.setCueTimeline(lip_sync_cues);

      const subtitleDuration = this.audioManager.getDuration() || audio_duration;
      if (cleanText && subtitleDuration) {
        this.subtitleManager.showSubtitle(cleanText, subtitleDuration, 'word');
      }

      await this.audioManager.play();
      this.idleAnimationManager.setState('talking');

      // Time the script timeline relative to the ACTUAL audio start -
      // at_seconds arrives from the server already converted from the percent
      // position in the text (see chat_server/core.py#generate_and_play,
      // "script" approach from the agreement: text is X characters long, tag
      // at Y%, with Z seconds of audio length gives Y%*Z as the time).
      for (const entry of script) {
        const delayMs = Math.max(0, (entry.at_seconds || 0) * 1000);
        const timer = setTimeout(() => {
          if (entry.type === 'expression') runExpressionEvent(entry);
          else if (entry.type === 'animation') runAnimationEvent(entry);
          else if (entry.type === 'vfx') runVfxEvent(entry);
          else if (entry.type === 'motion') runMotionEvent(entry);
          else if (entry.type === 'custom') runCustomEvent(entry);
          else if (entry.type === 'pose') runPoseEvent(entry);
        }, delayMs);
        this._scriptTimers.push(timer);
      }

      this.audioManager.onEnded(() => {
        this.idleAnimationManager.setState('idle');
        // The face afterwards shows Nova's mood (mildly), if the server sent one.
        this.expressionManager.setExclusiveExpression(
          idle_expression || 'neutral',
          idle_expression ? 0.35 : 1.0,
        );
        this.subtitleManager.hide();
        this._clearScriptTimers();
        this._resetResponseMotions();
        this._stopResponseVfx();
        logger.debug('Audio ended, returning to idle');
      });
    } else {
      // No audio (special case, e.g. text-only response without TTS) - the script
      // has no meaningful time base (at_seconds builds on audio length),
      // so process it sequentially and immediately instead of time-controlled.
      for (const entry of script) {
        if (entry.type === 'expression') runExpressionEvent(entry);
        else if (entry.type === 'animation') await runAnimationEvent(entry);
        else if (entry.type === 'vfx') await runVfxEvent(entry);
        else if (entry.type === 'custom') await runCustomEvent(entry);
        else if (entry.type === 'pose') await runPoseEvent(entry);
        // 'motion' toggles need the audio time base (nothing would switch them off again): skipped.
      }
      this._stopResponseVfx();
    }
  }

  /** Removes VFX from all three systems at response start and after audio playback ends. */
  _stopResponseVfx() {
    this.sceneVFXController?.stopAll();
    this.particleVFXController?.stopAll();
    this.avatarVFXRuntime?.stopAll();
  }

  /** Switches off the motion blocks and stops the custom animations that the current response started. */
  _resetResponseMotions() {
    const blocks = this.debugSystem?.motionBlocks;
    if (blocks) for (const name of this._activeMotions) blocks.setActive(name, false);
    this._activeMotions.clear();
    this.debugSystem?.customAnimations?.stopOwned();
    this.debugSystem?.poseRunner?.reset();
  }

  /** Cancels all still-pending script timers (new/interrupted response, see _handleStartAnimation). */
  _clearScriptTimers() {
    for (const timer of this._scriptTimers) clearTimeout(timer);
    this._scriptTimers = [];
  }

  /**
   * Plays an animation based on its manifest (LLM-chosen
   * gesture_/emotion_ animation OR an autonomously picked idle_ clip).
   * The path is local to the client - no network request during playback.
   */
  async _playAnimationFromManifest(manifest, { isRandomIdle = false } = {}) {
    if (!manifest || !manifest.AnimationPath) {
      logger.warn('Animation manifest received without AnimationPath - skipping.');
      return;
    }

    const loop = isRandomIdle || manifest.name?.startsWith('idle_');
    const localUrl = `./src/${manifest.AnimationPath}`;
    const ext = (manifest.AnimationPath.split('.').pop() || '').toLowerCase();

    if (isRandomIdle) this._activeIdleClip = manifest.name;
    this.idleAnimationManager.movementLocked = true;

    try {
      const duration =
        ext === 'vrma'
          ? await this.animationMixer.playVRMA(localUrl, loop)
          : await this.animationMixer.playMixamo(localUrl, loop);

      if (loop) {
        // Looping clips have no meaningful "duration" - stopping is controlled
        // externally (_stopIdleClip / next activity).
        if (isRandomIdle) {
          setTimeout(() => this._stopIdleClip(), CONFIG.animationServer.idleClipPlaybackSeconds * 1000);
        }
      } else {
        // Time the unlock locally via the real clip length, instead of overwriting the shared
        // onFinished() single slot (it is used in init() for
        // generic debug logging and must not end up here -
        // otherwise a race condition with rapidly successive animations).
        const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 1.0;
        setTimeout(
          () => {
            this.idleAnimationManager.movementLocked = false;
          },
          safeDuration * 1000 + 500,
        );
      }
    } catch (err) {
      logger.error(`Animation '${manifest.name}' could not be played`, err);
      this.idleAnimationManager.movementLocked = false;
      if (isRandomIdle) this._activeIdleClip = null;
    }
  }

  /**
   * Loads the idle_ catalog (manifests) once from the animation server.
   * After that, random selection runs fully offline (plan item 5).
   */
  async _loadIdleAnimationCatalog() {
    try {
      const res = await fetch(`${CONFIG.animationServer.baseUrl}/animations/list`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const items = data.animations || [];
      this._idleAnimationCatalog = items
        .filter((item) => item && item.manifest && String(item.name || '').startsWith('idle_'))
        // idle_generic is the permanent base animation (MovementController.
        // loadBaseIdleAnimation) - not additionally in the random pool, otherwise
        // it would be used twice.
        .filter((item) => item.name !== 'idle_generic')
        .map((item) => item.manifest);
      logger.info(`Idle catalog loaded: ${this._idleAnimationCatalog.length} animation(s).`);
    } catch (err) {
      logger.warn('Idle catalog could not be loaded - random idle animations disabled.', err);
      this._idleAnimationCatalog = [];
    }
    this._resetIdleClipTimer();
  }

  _resetIdleClipTimer() {
    const { idleClipMinDelaySeconds: min, idleClipMaxDelaySeconds: max } = CONFIG.animationServer;
    this._idleClipThreshold = min + Math.random() * Math.max(0, max - min);
    this._idleClipElapsed = 0;
  }

  _updateIdleClipTimer(deltaTime) {
    if (!this._idleAnimationCatalog.length || this._activeIdleClip) return;

    if (this.idleAnimationManager.activeState !== 'idle') {
      this._idleClipElapsed = 0; // timer paused outside 'idle'
      return;
    }

    this._idleClipElapsed += deltaTime;
    if (this._idleClipElapsed >= this._idleClipThreshold) {
      this._idleClipElapsed = 0;
      this._playRandomIdleClip();
    }
  }

  _playRandomIdleClip() {
    if (!this._idleAnimationCatalog.length || this._activeIdleClip) return;
    if (this.idleAnimationManager.activeState !== 'idle') return; // safety check

    const manifest =
      this._idleAnimationCatalog[Math.floor(Math.random() * this._idleAnimationCatalog.length)];
    logger.debug(`Random idle clip chosen: ${manifest.name}`);
    this._playAnimationFromManifest(manifest, { isRandomIdle: true });
  }

  _stopIdleClip() {
    if (!this._activeIdleClip) return;
    this.animationMixer.stop(0.4);
    this._activeIdleClip = null;
    this.idleAnimationManager.movementLocked = false;
    this._resetIdleClipTimer();
  }

  _handleSetExpression(msg) {
    const { name, intensity = 1.0, duration_ms } = msg;

    if (duration_ms) {
      this.expressionManager.createTemporaryExpression(name, intensity, duration_ms);
    } else {
      this.expressionManager.setExpression(name, intensity);
    }
  }

  _handleSetState(msg) {
    const { state } = msg;
    if (['idle', 'listening', 'thinking', 'talking'].includes(state)) {
      this.idleAnimationManager.setState(state);
    } else {
      logger.warn(`Unknown state: ${state}`);
    }
  }

  _update(deltaTime) {
    if (!this.isInitialized || this.isShuttingDown) return;

    const safeDelta = Math.min(deltaTime, 0.033);

    // Order: animation -> wind -> VRM evaluation -> idle/face -> debug.
    // Important: idle must NOT set bones before vrm.update(), because VRM.update()
    // would otherwise overwrite the normalized bones from the animator again.
    this.animationMixer.update(safeDelta);
    this._updateDragJiggle(safeDelta);
    // Wind MUST run before vrmController.update().
    this.windManager.update(safeDelta, CONFIG.wind);
    this.vrmController.update(safeDelta);
    // Idle is deliberately applied AFTER vrm.update(): head movements and look-at
    // are thereby preserved in the current frame.
    this.idleAnimationManager.update(safeDelta);
    // After vrm.update() (additive raw bone offsets) and before LipSync, so that visemes
    // always take precedence over the breath 'aa' during speech.
    this.idleLife?.update(safeDelta);
    this.lipSyncManager.update();
    // Motion blocks are the very last override. This keeps even unregistered
    // custom morphs (e.g. Fcl_BRW_*) visible.
    // Timeline animations only write targets (bones, lids, pupils); hence right before it.
    this.debugSystem.timeline.update(safeDelta);
    this.debugSystem.motionBlocks.update(safeDelta);
    this.debugSystem.update();
    this.avatarVFXRuntime?.update(safeDelta);
    this.uiManager?.setState(this.idleAnimationManager.activeState);
    // Scene VFX (DOM/SVG) run time-based and clean up expired effects.
    this.sceneVFXController?.update();
    // Particle VFX (three.quarks in the avatar frame) run time-based and
    // clean up expired instances.
    this.particleVFXController?.update(safeDelta);
    this._updateIdleClipTimer(safeDelta);
  }

  _updateDragJiggle(deltaTime) {
    // OrbitControls move the camera, not the VRM; feed that movement into the bust springs.
    const position = this.sceneManager?.camera?.position;
    if (!position || !this.windManager) return;

    const previous = this._lastCameraPosition;
    this._lastCameraPosition = { x: position.x, z: position.z };
    if (!previous || deltaTime <= 0) {
      this.windManager.setBustImpulse({});
      return;
    }

    const sensitivity = 0.24;
    this.windManager.setBustImpulse({
      x: -((position.x - previous.x) / deltaTime) * sensitivity,
      z: -((position.z - previous.z) / deltaTime) * sensitivity,
    });
  }

  _showReadyIndicator() {
    const indicator = document.createElement('div');
    indicator.textContent = 'VRM Ready';
    indicator.style.cssText = `
      position: fixed;
      bottom: 10px;
      right: 10px;
      background: #14161a;
      border: 1px solid rgba(255,255,255,0.1);
      color: #9aa0a8;
      padding: 4px 10px;
      border-radius: 6px;
      font-family: 'Segoe UI', system-ui, sans-serif;
      font-size: 11px;
      letter-spacing: 0.02em;
      z-index: 9999;
      pointer-events: none;
    `;
    document.body.appendChild(indicator);

    setTimeout(() => {
      indicator.style.opacity = '0';
      setTimeout(() => indicator.remove(), 1000);
    }, 3000);
  }

  _showErrorOverlay(err) {
    const overlay = document.createElement('div');
    overlay.style.cssText = `
      position: fixed;
      top: 0;
      left: 0;
      width: 100%;
      height: 100%;
      background: rgba(10,11,13,0.96);
      color: #e8eaed;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      z-index: 99999;
      font-family: 'Segoe UI', system-ui, sans-serif;
      padding: 20px;
      box-sizing: border-box;
    `;

    overlay.innerHTML = `
      <h1>VRM Client Error</h1>
      <pre style="background:#14161a; border:1px solid rgba(255,255,255,0.1); padding:16px; border-radius:8px; font-size:12px; max-width:80%; overflow:auto;">${err.message}\n${err.stack || ''}</pre>
      <button onclick="location.reload()" style="margin-top:20px; padding:9px 20px; background:#e8eaed; color:#0b0c0e; border:0; border-radius:8px; font:600 14px inherit; cursor:pointer;">Reload</button>
    `;

    document.body.appendChild(overlay);
  }

  async shutdown() {
    this.isShuttingDown = true;
    logger.info('Shutting down...');

    this.sceneManager?.stopAnimationLoop();
    this._settingsDisposer?.();
    this._wsStatusDisposer?.();
    this.uiManager?.dispose();
    this.webSocketManager?.dispose();
    this.audioManager?.dispose();
    this.animationMixer?.dispose();
    this._unsubShader?.();
    this.shaderSettings?.dispose();
    this.toonShader?.dispose();
    this.idleLife?.dispose();
    this.idleAnimationManager?.dispose();
    this.touchInteractionManager?.dispose();
    this.vrmController?.dispose();
    this.sceneVFXController?.dispose();
    this.particleVFXController?.dispose();
    this.avatarVFXRuntime?.dispose();
    this.sceneManager?.dispose();
    this.debugSystem?.dispose();

    logger.info('Shutdown complete');
  }
}

export { VRMApplication };
