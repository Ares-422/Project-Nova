// src/core/PoseRunner.js
//
// Holds a body pose on behalf of the chat (BEAT mode, see chat_server/choreographer.py): the
// server sends a script event {type: 'pose', name: 'shy'} and the pose stays until the next pose
// event - it is NOT reset when the audio ends. 'neutral' releases the pose.
//
// Poses come from the same server as the pose editor (PoseClient.list(), loaded once and then
// re-read at most every 30 s when an unknown id shows up).

const RELEASE_IDS = new Set(['neutral', 'none', 'reset']);
const RESYNC_MIN_INTERVAL_MS = 30000;

export class PoseRunner {
  /**
   * @param {object} deps
   * @param {{list: () => Promise<{poses: {id: string, pose: object}[]}>}} deps.client PoseClient
   * @param {{applyPose: (p: object) => void, resetPose: () => void}} deps.motionBlocks
   * @param {() => number} [deps.now] clock in ms (tests)
   */
  constructor({ client, motionBlocks, now = () => Date.now() }) {
    this.client = client;
    this.motionBlocks = motionBlocks;
    this.now = now;
    this._poses = new Map();
    this._lastSync = -Infinity;
    this.current = null;
  }

  async prefetch() {
    await this._sync();
  }

  /** Releases a pose held by the chat immediately. */
  reset() {
    this.motionBlocks.resetPose();
    this.current = null;
  }

  async _sync() {
    this._lastSync = this.now();
    try {
      const { poses } = await this.client.list();
      this._poses = new Map(poses.map((entry) => [entry.id, entry.pose]));
    } catch (_) {
      /* offline: play() retries later */
    }
  }

  /** @returns {Promise<boolean>} true if the pose was applied (or released) */
  async play(id) {
    if (!id) return false;
    if (RELEASE_IDS.has(id)) {
      this.motionBlocks.resetPose();
      this.current = null;
      return true;
    }
    if (!this._poses.has(id) && this.now() - this._lastSync >= RESYNC_MIN_INTERVAL_MS) {
      await this._sync();
    }
    const pose = this._poses.get(id);
    if (!pose) return false;
    this.motionBlocks.resetPose(); // no leftovers of the previous pose
    this.motionBlocks.applyPose(pose);
    this.current = id;
    return true;
  }
}
