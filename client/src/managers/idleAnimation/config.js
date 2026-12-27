// src/managers/idleAnimation/config.js
// Applies idle plugin settings.

/** Methods of IdleAnimationManager; `this` is the IdleAnimationManager instance. */
export const configMethods = {
  _applyPluginConfig() {
    if (this.plugin.global) {
      Object.assign(this.config, this.plugin.global);
    }
    if (this.plugin.states) {
      this.stateConfig = {
        idle: { ...this.stateConfig.idle, ...(this.plugin.states.idle || {}) },
        listening: { ...this.stateConfig.listening, ...(this.plugin.states.listening || {}) },
        thinking: { ...this.stateConfig.thinking, ...(this.plugin.states.thinking || {}) },
        talking: { ...this.stateConfig.talking, ...(this.plugin.states.talking || {}) },
      };
    }
  },

  _initDefaultConfig() {
    this.stateConfig = {
      idle: {
        lookDuration: 3.0,
        lookChangeChance: 0.3,
        headRangeX: 0.25,
        headRangeY: 0.75,
        headRangeZ: 0.18,
        eyeRange: 7.0,
        // Look-at-user: after glancing to the side, occasionally look back at
        // the user instead of looking away forever.
        lookAtUserChance: 0.35,
        lookAtUserDurationMin: 1.5,
        lookAtUserDurationMax: 3.5,
        lookAtUserEyeReset: true,
      },
      listening: {
        nodIntensity: 0.15,
        nodCount: 2,
        nodCycleDuration: 2.5,
        nodActivePortion: 0.4,
        // Side glances: brief distraction, then back to focusing on the user.
        sideLookChance: 0.15,
        sideLookDurationMin: 1.0,
        sideLookDurationMax: 3.0,
        sideLookHeadTurn: 0.15,
        sideLookEyeRange: 4.0,
        focusOnUser: true,
      },
      thinking: {
        lookDuration: 1.5,
        lookChangeChance: 0.35,
        headRangeX: 0.12,
        headRangeY: 0.25,
        headRangeZ: 0.12,
        eyeRange: 6.0,
        lookUpBias: 0.6,
        // Eyes-lead-head: the eyes move BEFORE the head (more natural than
        // synchronous movement).
        eyeLeadTime: 0.1,
        eyeLeadAmount: 1.1,
        eyeHeadSync: 0.8,
        lookAtUserChance: 0.3,
        lookAtUserDurationMin: 1.0,
        lookAtUserDurationMax: 2.0,
      },
      talking: {
        nodIntensity: 0.4,
        nodFrequency: 1.4,
        nodVariation: 0.6,
        occasionalTurn: 0.2,
        eyeRange: 6.0,
        nodIntensityVariation: 0.1,
        nodFrequencyVariation: 0.1,
        nodChangeInterval: 1.5,
        // Head tilts for emphasis while speaking.
        tiltChance: 0.25,
        tiltIntensity: 0.08,
        tiltDuration: 1.2,
      },
    };
  },
};
