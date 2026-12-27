// src/managers/idleAnimation/shared.js
// Logger and state names.

import { CONFIG } from '../../../config/default.config.js';
import { createLogger } from '../../utils/helpers.js';

export const logger = createLogger('IdleAnimationManager', CONFIG.debug.logLevel);

export const VALID_STATES = ['idle', 'listening', 'thinking', 'talking'];
