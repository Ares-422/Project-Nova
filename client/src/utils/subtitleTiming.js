// src/utils/subtitleTiming.js
//
// Pure functions for subtitle timing (no DOM, hence testable).
//
// Instead of spreading each word evenly over 70% of the duration, the
// reveal times are weighted by word length and punctuation creates a small
// speaking pause. This follows the real speaking pace much better.

const PAUSE_WEIGHT = { '.': 4, '!': 4, '?': 4, '…': 4, ',': 2, ';': 2, ':': 2, '–': 2, '-': 0 };

/** Splits text into segments (words or individual characters). */
export function splitSegments(text, mode = 'word') {
  if (!text) return [];
  return mode === 'letter' ? [...text] : text.split(/\s+/).filter(Boolean);
}

/** Weight of a segment: character count + pause bonus for punctuation. */
export function segmentWeight(segment) {
  const last = segment.slice(-1);
  return Math.max(1, [...segment].length) + (PAUSE_WEIGHT[last] ?? 0);
}

/**
 * Returns, for each segment, the time (seconds since audio start) at which
 * it should become visible. The last segment appears at the latest at
 * `coverage * duration`, so the text is fully shown before the audio ends.
 *
 * @param {string[]} segments
 * @param {number} durationSeconds
 * @param {number} [coverage=0.85]
 * @returns {number[]}
 */
export function computeRevealTimes(segments, durationSeconds, coverage = 0.85) {
  const n = segments.length;
  if (n === 0) return [];
  const duration = Number.isFinite(durationSeconds) && durationSeconds > 0 ? durationSeconds : 4;
  const weights = segments.map(segmentWeight);
  const total = weights.reduce((a, b) => a + b, 0);
  const span = duration * coverage;
  const times = [];
  let acc = 0;
  for (let i = 0; i < n; i++) {
    times.push((acc / total) * span);
    acc += weights[i];
  }
  return times;
}

/** Index of the last segment that should be visible at time `t` (-1 = none). */
export function visibleCount(times, t) {
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    // binary search: first index with times[i] > t
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
