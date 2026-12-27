// Portiert 1:1 aus animama (lib/scene-vfx/layerGeometry.ts), ohne TypeScript-Typen.

import { createMulberry32 } from "./_focus-lines.js";
import { SCENE_EFFECT_LIMITS } from "./limits.js";

/**
 * Geometry of the optional Scene background layers (C1–C6), kept apart from
 * the render layers so it is deterministic and testable.
 */

const clamp = (value, minimum, maximum) =>
  Math.min(maximum, Math.max(minimum, value));
const lerp = (from, to, t) => from + (to - from) * t;

/** The CSS background of a gradient layer. */
export function gradientCss(layer) {
  const stops = layer.stops
    .map(({ color, position }) => `${color} ${clamp(position, 0, 1) * 100}%`)
    .join(", ");
  return layer.type === "radial"
    ? `radial-gradient(circle farthest-corner at ${layer.centerX * 100}% ${layer.centerY * 100}%, ${stops})`
    : `linear-gradient(${layer.angleDeg}deg, ${stops})`;
}

/** Unit vector of a marquee direction in screen space (y grows down). */
export function directionVector(direction) {
  const diagonal = Math.SQRT1_2;
  switch (direction) {
    case "left":
      return { x: -1, y: 0 };
    case "right":
      return { x: 1, y: 0 };
    case "up":
      return { x: 0, y: -1 };
    case "down":
      return { x: 0, y: 1 };
    case "diagonal-up-left":
      return { x: -diagonal, y: -diagonal };
    case "diagonal-up-right":
      return { x: diagonal, y: -diagonal };
    case "diagonal-down-left":
      return { x: -diagonal, y: diagonal };
    case "diagonal-down-right":
      return { x: diagonal, y: diagonal };
    default:
      return { x: 0, y: 0 };
  }
}

/**
 * The rays as an SVG path in a −1…1 square around their centre: separate
 * wedges, or one spiky starburst whose spike lengths vary with the seed.
 */
export function raysPath(layer) {
  const count = Math.round(
    clamp(layer.count, ...SCENE_EFFECT_LIMITS.rays.count),
  );
  const point = (angle, radius) =>
    `${(Math.cos(angle) * radius).toFixed(4)} ${(Math.sin(angle) * radius).toFixed(4)}`;
  if (layer.spiky) {
    const random = createMulberry32(layer.seed);
    const points = Array.from({ length: count * 2 }, (_, index) => {
      const angle = (index / (count * 2)) * Math.PI * 2;
      const radius = index % 2 ? 0.12 + random() * 0.06 : 0.7 + random() * 0.3;
      return point(angle, radius);
    });
    return `M${points.join("L")}Z`;
  }
  return Array.from({ length: count }, (_, index) => {
    const start = (index / count) * Math.PI * 2;
    const end = start + (Math.PI / count) * 0.9;
    return `M0 0L${point(start, 1)}L${point(end, 1)}Z`;
  }).join("");
}

/** Lines hanging from the top edge of a `width` × `height` view. */
export function linesGeometry(layer, width, height) {
  const count = Math.round(
    clamp(layer.count, ...SCENE_EFFECT_LIMITS.lines.count),
  );
  const random = createMulberry32(layer.seed);
  return Array.from({ length: count }, (_, index) => ({
    x: (index + random() * 0.8) * (width / count),
    length: lerp(layer.minLength, layer.maxLength, random()) * height,
    width: lerp(layer.minWidthPx, layer.maxWidthPx, random()),
  }));
}

const PULSE_PERIOD_SEC = { twinkle: 1.8, pop: 0.9, flicker: 0.7 };
/** The column kept clear behind the head, as fractions of the view. */
const FACE_COLUMN = { left: 0.35, right: 0.65, bottom: 0.6 };
/** Golden-ratio conjugate: staggers neighbouring lanes' phases. */
const GOLDEN = (Math.sqrt(5) - 1) / 2;
/** Best-candidate draws per still item, and the cap when all of them overlap. */
const STILL_CANDIDATES = 96;
const STILL_CANDIDATES_CROWDED = 256;
const LANE_JITTER = 0.3;
const PHASE_JITTER = 0.2;

const sum = (values) =>
  values.reduce((total, value) => total + value, 0);

/** `spans` minus the open interval from `cutStart` to `cutEnd`. */
function cutSpans(spans, cutStart, cutEnd) {
  return spans.flatMap(({ start, length }) => {
    const end = start + length;
    if (cutEnd <= start || cutStart >= end) return [{ start, length }];
    return [
      { start, length: cutStart - start },
      { start: cutEnd, length: end - cutEnd },
    ].filter((span) => span.length > 0);
  });
}

/** The point `t` (0–1) of the way through `spans` laid end to end. */
function pointInSpans(spans, t) {
  let remaining = t * sum(spans.map((span) => span.length));
  for (const span of spans) {
    if (remaining <= span.length) return span.start + remaining;
    remaining -= span.length;
  }
  const last = spans[spans.length - 1];
  return last.start + last.length;
}

function sharedLaneCells(spans, layers) {
  const totalWeight = sum(layers.map((layer) => layer.count * layer.laneSize));
  const shares = layers.map(({ count, laneSize }) => {
    const fits = spans.map((span) =>
      Math.floor(
        (span.length * count * laneSize) /
          Math.max(totalWeight, 1e-9) /
          Math.max(laneSize, 1e-3),
      ),
    );
    if (sum(fits) === 0) {
      const longest = spans.reduce(
        (best, span, index) =>
          span.length > spans[best].length ? index : best,
        0,
      );
      fits[longest] = 1;
    }
    const capacity = sum(fits);
    const lanes = Math.ceil(count / Math.ceil(count / capacity));
    const exact = fits.map((fit) => (lanes * fit) / capacity);
    const counts = exact.map(Math.floor);
    exact
      .map((value, index) => ({ index, rest: value - counts[index] }))
      .sort((a, b) => b.rest - a.rest || a.index - b.index)
      .slice(0, lanes - sum(counts))
      .forEach(({ index }) => (counts[index] += 1));
    return counts;
  });
  const cells = layers.map(() => []);
  spans.forEach((span, spanIndex) => {
    const lanes = layers
      .flatMap(({ laneSize }, layer) => {
        const count = shares[layer][spanIndex];
        return Array.from({ length: count }, (_, lane) => ({
          layer,
          laneSize,
          ideal: (lane + 0.5) / count,
        }));
      })
      .sort((a, b) => a.ideal - b.ideal || a.layer - b.layer);
    const widen =
      span.length / Math.max(sum(lanes.map((lane) => lane.laneSize)), 1e-9);
    let start = span.start;
    for (const { layer, laneSize } of lanes) {
      cells[layer].push({ start, length: laneSize * widen });
      start += laneSize * widen;
    }
  });
  return cells;
}

/** `spans` merged where they overlap or touch, in order. */
function mergeSpans(spans) {
  const merged = [];
  for (const span of [...spans].sort((a, b) => a.start - b.start)) {
    const last = merged[merged.length - 1];
    if (last && span.start <= last.start + last.length)
      last.length = Math.max(
        last.length,
        span.start + span.length - last.start,
      );
    else merged.push({ ...span });
  }
  return merged;
}

function driftSlots(cells, sizes, maxSize, travel, random) {
  const count = sizes.length;
  const perLane = Math.ceil(count / cells.length);
  const extra = count - (perLane - 1) * cells.length;
  const slots = cells.flatMap((cell, lane) => {
    const items =
      perLane -
      1 +
      (Math.floor(((lane + 1) * extra) / cells.length) >
      Math.floor((lane * extra) / cells.length)
        ? 1
        : 0);
    const stagger = (lane * GOLDEN) % 1;
    const alongSlack = Math.max(0, travel / items - maxSize) / travel;
    return Array.from({ length: items }, (_, slot) => ({
      cell,
      phase:
        ((((slot + stagger) / items +
          (random() * 2 - 1) * PHASE_JITTER * alongSlack) %
          1) +
          1) %
        1,
    }));
  });
  slots.sort((a, b) => a.phase - b.phase);
  return slots.map(({ cell, phase }, index) => {
    const slack = Math.max(0, cell.length - sizes[index]);
    return {
      across:
        cell.start + cell.length / 2 + (random() * 2 - 1) * LANE_JITTER * slack,
      phase,
    };
  });
}

function stillCentres(
  sizes,
  area,
  faceColumn,
  obstacles,
  random,
  stopOnOverlap,
) {
  const placed = [...obstacles];
  const centres = [];
  const order = sizes
    .map((size, index) => ({ size, index }))
    .sort((a, b) => b.size - a.size || a.index - b.index);
  for (const { size, index } of order) {
    const range = (start, end) =>
      end - start >= size
        ? { start: start + size / 2, length: end - start - size }
        : { start: (start + end) / 2, length: 0 };
    const xRange = range(0, area.width);
    const yRange = range(area.top, area.bottom);
    const edgeGap = (value, { start, length }) =>
      length > 0 ? Math.min(value - start, start + length - value) : Infinity;
    const candidate = () => {
      const y = yRange.start + random() * yRange.length;
      const xSpans =
        faceColumn && y < faceColumn.bottom
          ? cutSpans([xRange], faceColumn.left, faceColumn.right)
          : [xRange];
      const u = random();
      const x =
        xSpans.length > 0
          ? pointInSpans(xSpans, u)
          : u < 0.5
            ? faceColumn.left
            : faceColumn.right;
      return { x, y };
    };
    const columnGap = (x, y) =>
      faceColumn
        ? Math.hypot(
            Math.max(faceColumn.left - x, 0, x - faceColumn.right),
            Math.max(y - faceColumn.bottom, 0),
          )
        : Infinity;
    const score = ({ x, y }) =>
      placed.reduce(
        (nearest, other) =>
          Math.min(
            nearest,
            Math.hypot(x - other.x, y - other.y) - (size + other.size) / 2,
          ),
        2 * Math.min(edgeGap(x, xRange), edgeGap(y, yRange), columnGap(x, y)),
      );
    let best = { x: 0, y: 0 };
    let bestScore = -Infinity;
    for (let draw = 0; draw < STILL_CANDIDATES_CROWDED; draw += 1) {
      if (draw >= STILL_CANDIDATES && bestScore >= 0) break;
      const next = candidate();
      const nextScore = score(next);
      if (nextScore > bestScore) {
        best = next;
        bestScore = nextScore;
      }
    }
    if (bestScore < 0 && stopOnOverlap) return null;
    centres[index] = best;
    placed.push({ ...best, size });
  }
  return centres;
}

/** How many items a scatter layer draws (none without items). */
const itemCount = (layer) =>
  layer.items.length === 0
    ? 0
    : Math.round(clamp(layer.count, 0, SCENE_EFFECT_LIMITS.scatter.count[1]));

/** Whether a scatter layer's items drift. */
function drifts(layer) {
  const v = directionVector(layer.direction);
  return layer.speedPxPerSec > 0 && (v.x !== 0 || v.y !== 0);
}

function driftSpans(layer, width, height) {
  const v = directionVector(layer.direction);
  if (v.y === 0) {
    const top = Math.min(layer.regionTop, layer.regionBottom) * height;
    const bottom = Math.max(layer.regionTop, layer.regionBottom) * height;
    return [{ start: top, length: bottom - top }];
  }
  if (v.x === 0)
    return layer.keepFaceClear
      ? cutSpans(
          [{ start: 0, length: width }],
          FACE_COLUMN.left * width,
          FACE_COLUMN.right * width,
        )
      : [{ start: 0, length: width }];
  const halfSpan =
    (Math.abs(v.y) * width + Math.abs(v.x) * height) / 2 + layer.maxSize;
  return [{ start: -halfSpan, length: 2 * halfSpan }];
}

function driftLanes(layers, width, height) {
  let groups = [];
  layers.forEach((layer, index) => {
    if (!layer.enabled || !drifts(layer) || itemCount(layer) === 0) return;
    const spans = driftSpans(layer, width, height);
    const meets = (group) =>
      group.direction === layer.direction &&
      group.spans.some((a) =>
        spans.some(
          (b) => a.start < b.start + b.length && b.start < a.start + a.length,
        ),
      );
    const joined = groups.filter(meets);
    groups = groups.filter((group) => !meets(group));
    groups.push({
      direction: layer.direction,
      spans: mergeSpans([...spans, ...joined.flatMap((group) => group.spans)]),
      members: [...joined.flatMap((group) => group.members), index].sort(
        (a, b) => a - b,
      ),
    });
  });
  const lanes = layers.map(() => null);
  for (const { spans, members } of groups) {
    const vertical = directionVector(layers[members[0]].direction).x === 0;
    const shared =
      vertical && members.some((index) => layers[index].keepFaceClear)
        ? cutSpans(spans, FACE_COLUMN.left * width, FACE_COLUMN.right * width)
        : spans;
    sharedLaneCells(
      shared,
      members.map((index) => ({
        count: itemCount(layers[index]),
        laneSize: layers[index].maxSize,
      })),
    ).forEach((cells, member) => (lanes[members[member]] = cells));
  }
  return lanes;
}

function placeLayer(
  layer,
  width,
  height,
  { lanes = null, obstacles = [], stillScale = 1, stopOnOverlap = false } = {},
) {
  const count = itemCount(layer);
  if (count === 0) return [];
  const random = createMulberry32(layer.seed);
  const v = directionVector(layer.direction);
  const moving = drifts(layer);
  const margin = layer.maxSize;
  const top = Math.min(layer.regionTop, layer.regionBottom) * height;
  const bottom = Math.max(layer.regionTop, layer.regionBottom) * height;
  const across = { x: -v.y, y: v.x };
  const halfTrack =
    (Math.abs(v.x) * width + Math.abs(v.y) * height) / 2 + margin;
  const travel =
    v.y === 0
      ? width + 2 * margin
      : v.x === 0
        ? height + 2 * margin
        : 2 * halfTrack;
  const durationSec = travel / Math.max(layer.speedPxPerSec, 1e-3);

  const looks = Array.from({ length: count }, (_, index) => {
    const size =
      lerp(layer.minSize, layer.maxSize, random()) * (moving ? 1 : stillScale);
    const rotationDeg = lerp(
      layer.minRotationDeg,
      layer.maxRotationDeg,
      random(),
    );
    const opacity = clamp(
      lerp(layer.minOpacity, layer.maxOpacity, random()),
      0,
      1,
    );
    const spinRate = lerp(
      layer.minSpinDegPerSec,
      layer.maxSpinDegPerSec,
      random(),
    );
    const spin =
      spinRate > 0
        ? {
            durationSec: 360 / spinRate,
            reverse: layer.alternateSpin && index % 2 === 1,
            delaySec: -random() * (360 / spinRate),
          }
        : null;
    let pulse = null;
    if (layer.pulse !== "none") {
      const period = PULSE_PERIOD_SEC[layer.pulse] * lerp(0.85, 1.25, random());
      pulse = {
        name: layer.pulse,
        durationSec: period,
        delaySec: -random() * period,
      };
    }
    return { size, rotationDeg, opacity, spin, pulse };
  });
  const sizes = looks.map((look) => look.size);

  let centres;
  let phases = [];
  if (!moving) {
    const resting = stillCentres(
      sizes,
      { width, top, bottom },
      layer.keepFaceClear
        ? {
            left: FACE_COLUMN.left * width,
            right: FACE_COLUMN.right * width,
            bottom: FACE_COLUMN.bottom * height,
          }
        : null,
      obstacles,
      random,
      stopOnOverlap,
    );
    if (!resting) return null;
    centres = resting;
  } else {
    const slots = driftSlots(
      lanes ??
        sharedLaneCells(driftSpans(layer, width, height), [
          { count, laneSize: layer.maxSize },
        ])[0],
      sizes,
      layer.maxSize,
      travel,
      random,
    );
    phases = slots.map((slot) => slot.phase);
    centres = slots.map(({ across: offset }) =>
      v.y === 0
        ? { x: v.x > 0 ? -margin : width + margin, y: offset }
        : v.x === 0
          ? { x: offset, y: v.y > 0 ? -margin : height + margin }
          : {
              x: width / 2 + across.x * offset - v.x * halfTrack,
              y: height / 2 + across.y * offset - v.y * halfTrack,
            },
    );
  }

  return looks.map((look, index) => ({
    key: `${index}`,
    item: layer.items[index % layer.items.length],
    x: centres[index].x - look.size / 2,
    y: centres[index].y - look.size / 2,
    size: look.size,
    rotationDeg: look.rotationDeg,
    opacity: look.opacity,
    drift: moving
      ? {
          x: v.x * travel,
          y: v.y * travel,
          durationSec,
          delaySec: -phases[index] * durationSec,
        }
      : null,
    spin: look.spin,
    pulse: look.pulse,
  }));
}

const STILL_SCALE_FLOOR = 0.4;
const STILL_FIT_STEPS = 3;

export function sceneScatterPlacements(layers, width, height) {
  if (width <= 0 || height <= 0) return layers.map(() => []);
  const lanes = driftLanes(layers, width, height);
  const isStill = (layer) => layer.enabled && !drifts(layer);

  const placeStill = (stillScale, stopOnOverlap) => {
    const placed = [];
    const byLayer = [];
    for (const layer of layers) {
      const items = isStill(layer)
        ? placeLayer(layer, width, height, {
            obstacles: placed,
            stillScale,
            stopOnOverlap,
          })
        : [];
      if (!items) return null;
      placed.push(
        ...items.map((item) => ({
          x: item.x + item.size / 2,
          y: item.y + item.size / 2,
          size: item.size,
        })),
      );
      byLayer.push(items);
    }
    return byLayer;
  };

  let still = placeStill(1, true);
  if (!still) {
    let low = STILL_SCALE_FLOOR;
    let high = 1;
    for (let step = 0; step < STILL_FIT_STEPS; step += 1) {
      const middle = (low + high) / 2;
      const attempt = placeStill(middle, true);
      if (attempt) {
        still = attempt;
        low = middle;
      } else high = middle;
    }
    still ??= placeStill(STILL_SCALE_FLOOR, false);
  }
  const stillByLayer = still;
  return layers.map((layer, index) =>
    !layer.enabled
      ? []
      : isStill(layer)
        ? stillByLayer[index]
        : placeLayer(layer, width, height, { lanes: lanes[index] }),
  );
}

export function scatterPlacements(layer, width, height) {
  return sceneScatterPlacements([layer], width, height)[0];
}

export function anchoredViewportCover(anchor, viewport) {
  const centerX = anchor.left + anchor.width / 2;
  const centerY = anchor.top + anchor.height / 2;
  const halfWidth = Math.max(centerX, viewport.width - centerX);
  const halfHeight = Math.max(centerY, viewport.height - centerY);
  return {
    left: centerX - halfWidth,
    top: centerY - halfHeight,
    width: halfWidth * 2,
    height: halfHeight * 2,
  };
}
