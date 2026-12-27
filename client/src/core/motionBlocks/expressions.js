// src/core/motionBlocks/expressions.js
// Expression blocks.

import * as THREE from 'three';
import { EXPRESSION_ALIASES } from './constants.js';

/** Methods of MotionBlockController; `this` is the MotionBlockController instance. */
export const expressionsMethods = {
  _hasExpression(name) {
    const available = this.expressions?.getAvailableExpressions?.();
    if (available) return available.includes(name);
    return this.expressions?.hasExpression?.(name) ?? false;
  },

  // ============================================================
  // EXPRESSIONS
  // ============================================================

  _applyExpressionBlocks(deltaTime) {
    const values = new Map();
    const customValues = new Map();

    const setExpression = (name, value) => {
      const expression = this._findExpression([name]);

      if (!expression) {
        return;
      }

      values.set(expression, Math.max(values.get(expression) || 0, value));
    };

    const setCustom = (name, value) => {
      if (!this.vrm.hasCustomMorph?.(name)) {
        return;
      }

      customValues.set(name, Math.max(customValues.get(name) || 0, value));
    };

    // ------------------------------------------------------------
    // OPEN
    // ------------------------------------------------------------

    const openBlend = this._blend('eyes.open', deltaTime);

    if (openBlend > 0) {
      // Open acts as a gentle return of the blink value.
      setExpression('blink', 0);
    }

    // ------------------------------------------------------------
    // CLOSE / LONG BLINK
    // ------------------------------------------------------------

    const closeBlend = Math.max(
      this._blend('eyes.close', deltaTime),

      this._blend('eyes.blink.long', deltaTime),
    );

    if (closeBlend > 0) {
      setExpression('blink', closeBlend);
    }

    // ------------------------------------------------------------
    // BLINK
    // ------------------------------------------------------------

    const blinkBlend = Math.max(
      this._blend('eyes.blink', deltaTime),

      this._blend('eyes.blink.double', deltaTime),
    );

    if (blinkBlend > 0) {
      const doubleBlend = this.blends.get('eyes.blink.double') ?? 0;

      const pulse = Math.max(0, Math.sin(this.time * (doubleBlend > 0 ? 7 : 3.5)));

      if (pulse > 0.72) {
        setExpression('blink', blinkBlend);
      }
    }

    // ------------------------------------------------------------
    // SQUINT / WIDEN
    // ------------------------------------------------------------

    for (const [block, aliases] of Object.entries(EXPRESSION_ALIASES)) {
      const blockBlend = this._blend(block, deltaTime);

      if (blockBlend <= 0) {
        continue;
      }

      for (const alias of aliases) {
        const expression = this._findExpression([alias]);

        if (expression) {
          values.set(expression, Math.max(values.get(expression) || 0, 0.7 * blockBlend));
        }

        setCustom(alias, 0.7 * blockBlend);
      }
    }

    // ------------------------------------------------------------
    // APPLY EXPRESSIONS
    // ------------------------------------------------------------

    for (const [name, value] of values) {
      this.expressions.setExpressionValue(name, value);
    }

    for (const [name, value] of customValues) {
      this.vrm.setCustomMorphValue(name, value);
    }

    this._fadeInactiveExpressions(deltaTime);
  },

  _fadeInactiveExpressions(deltaTime) {
    const blink = this._findExpression(['blink']);

    if (blink) {
      const blinkDriven =
        (this.blends.get('eyes.open') ?? 0) > 0 ||
        (this.blends.get('eyes.close') ?? 0) > 0 ||
        (this.blends.get('eyes.blink.long') ?? 0) > 0 ||
        (this.blends.get('eyes.blink') ?? 0) > 0 ||
        (this.blends.get('eyes.blink.double') ?? 0) > 0;

      if (!blinkDriven) {
        const current = this._readExpressionValue(blink);

        this.expressions.setExpressionValue(
          blink,
          THREE.MathUtils.damp(current, 0, this._blendSpeed, deltaTime),
        );
      }
    }

    // Fade out custom morphs smoothly as well.
    for (const aliases of Object.values(EXPRESSION_ALIASES)) {
      for (const alias of aliases) {
        if (!this.vrm.hasCustomMorph?.(alias)) {
          continue;
        }

        const current = this.vrm.getCustomMorphValue?.(alias) || 0;

        const blendActive = Object.entries(EXPRESSION_ALIASES).some(
          ([block, blockAliases]) => blockAliases.includes(alias) && (this.blends.get(block) ?? 0) > 0,
        );

        if (!blendActive) {
          this.vrm.setCustomMorphValue(alias, THREE.MathUtils.damp(current, 0, this._blendSpeed, deltaTime));
        }
      }
    }
  },

  _readExpressionValue(name) {
    if (this.expressions?.getExpressionValue) {
      return this.expressions.getExpressionValue(name) || 0;
    }

    return 0;
  },

  _findExpression(names) {
    const available = this.expressions.getAvailableExpressions();

    const match = available.find((candidate) =>
      names.some((name) => candidate.toLowerCase() === name.toLowerCase()),
    );

    if (match) {
      return match;
    }

    const manager = this.vrm.vrm?.expressionManager;

    for (const name of names) {
      if (manager?.getExpression(name)) {
        return name;
      }
    }

    return null;
  },
};
