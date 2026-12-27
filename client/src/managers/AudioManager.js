// src/managers/AudioManager.js

import { CONFIG } from '../../config/default.config.js';
import { createLogger } from '../utils/helpers.js';

const logger = createLogger('AudioManager', CONFIG.debug.logLevel);

export class AudioManager {
  constructor() {
    this.audioElement = null;
    this.audioContext = null;
    this.source = null;
    this.analyser = null;
    this.isPlaying = false;
    this.currentUrl = null;
    this.volume = 1;
    this.muted = false;
    this._resumeOnUserGesture = this._resumeOnUserGesture.bind(this);
  }

  async init() {
    try {
      this.audioContext = new (window.AudioContext || window.webkitAudioContext)();

      // Auto-resume on user interaction
      window.addEventListener('click', this._resumeOnUserGesture);
      window.addEventListener('keydown', this._resumeOnUserGesture);
      window.addEventListener('touchstart', this._resumeOnUserGesture);

      logger.info('AudioManager initialized');
    } catch (err) {
      logger.error('Failed to initialize AudioContext', err);
      throw err;
    }
  }

  async _resumeOnUserGesture() {
    if (this.audioContext && this.audioContext.state === 'suspended') {
      await this.audioContext.resume();
      logger.info('AudioContext resumed by user gesture');
    }
  }

  async setupAudio(url) {
    if (this.audioElement) {
      this.audioElement.pause();
      this.audioElement.src = '';
    }

    this.audioElement = new Audio();
    this.audioElement.crossOrigin = 'anonymous';
    this.audioElement.volume = this.volume;
    this.audioElement.muted = this.muted;
    // Internal end tracking: isPlaying must also be reset on a natural
    // playback end, not only on an explicit stop()/pause(). Otherwise
    // LipSyncManager and IdleAnimationManager._updateScheduledCues() keep
    // assuming speech is still ongoing.
    this.audioElement.addEventListener('ended', () => {
      this.isPlaying = false;
    });

    await new Promise((resolve, reject) => {
      this.audioElement.oncanplaythrough = () => resolve();
      this.audioElement.onerror = (e) => reject(new Error(`Audio load error: ${e.message}`));
      this.audioElement.src = url;
      this.audioElement.load();
    });

    if (this.audioContext.state === 'suspended') {
      await this.audioContext.resume();
    }

    if (this.source) {
      this.source.disconnect();
    }

    this.source = this.audioContext.createMediaElementSource(this.audioElement);

    if (!this.analyser) {
      this.analyser = this.audioContext.createAnalyser();
      this.analyser.fftSize = 2048;
      this.analyser.smoothingTimeConstant = 0.5;
    }

    this.source.connect(this.analyser);
    this.analyser.connect(this.audioContext.destination);

    this.currentUrl = url;
    logger.info(`Audio ready: ${url.split('/').pop()}`);
  }

  async play() {
    if (!this.audioElement) {
      throw new Error('No audio loaded. Call setupAudio() first.');
    }

    if (this.audioContext.state === 'suspended') {
      await this.audioContext.resume();
    }

    this.audioElement.currentTime = 0;
    await this.audioElement.play();
    this.isPlaying = true;
    logger.info('Audio playing');
  }

  stop() {
    if (this.audioElement) {
      this.audioElement.pause();
      this.isPlaying = false;
      logger.debug('Audio stopped');
    }
  }

  pause() {
    if (this.audioElement && this.isPlaying) {
      this.audioElement.pause();
      this.isPlaying = false;
      logger.debug('Audio paused');
    }
  }

  resume() {
    if (this.audioElement && !this.isPlaying && this.audioElement.paused) {
      this.audioElement.play();
      this.isPlaying = true;
      logger.debug('Audio resumed');
    }
  }

  getCurrentTime() {
    return this.audioElement?.currentTime || 0;
  }

  setVolume(volume) {
    this.volume = Math.max(0, Math.min(1, Number(volume)));
    if (this.audioElement) this.audioElement.volume = this.volume;
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    if (this.audioElement) this.audioElement.muted = this.muted;
  }

  getDuration() {
    return this.audioElement?.duration || 0;
  }

  isEnded() {
    return this.audioElement?.ended || false;
  }

  getAnalyserData() {
    if (!this.analyser || !this.isPlaying) return null;

    const timeData = new Uint8Array(this.analyser.fftSize);
    const freqData = new Uint8Array(this.analyser.frequencyBinCount);

    this.analyser.getByteTimeDomainData(timeData);
    this.analyser.getByteFrequencyData(freqData);

    return { timeData, freqData };
  }

  getRMS() {
    const data = this.getAnalyserData();
    if (!data) return 0;

    let sumSq = 0;
    for (let i = 0; i < data.timeData.length; i++) {
      const v = (data.timeData[i] - 128) / 128;
      sumSq += v * v;
    }
    return Math.sqrt(sumSq / data.timeData.length);
  }

  onEnded(callback) {
    if (this.audioElement) {
      this.audioElement.addEventListener('ended', callback);
    }
  }

  removeOnEnded(callback) {
    if (this.audioElement) {
      this.audioElement.removeEventListener('ended', callback);
    }
  }

  dispose() {
    this.stop();

    if (this.source) {
      this.source.disconnect();
      this.source = null;
    }

    if (this.analyser) {
      this.analyser.disconnect();
      this.analyser = null;
    }

    if (this.audioContext) {
      this.audioContext.close();
      this.audioContext = null;
    }

    window.removeEventListener('click', this._resumeOnUserGesture);
    window.removeEventListener('keydown', this._resumeOnUserGesture);
    window.removeEventListener('touchstart', this._resumeOnUserGesture);

    logger.info('AudioManager disposed');
  }
}
