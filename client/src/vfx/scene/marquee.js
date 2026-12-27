// Portiert aus animama (ui/main/scene-vfx/SceneVFXMarqueeLayer.tsx) nach
// Vanilla-JS-DOM. Erzeugt das Marquee-Layer-Element (C-Layer) inkl. Band-Layout,
// Rotation und Endlos-Scroll-Animation.

export function buildMarqueeElement(layer, width, height) {
  const items = layer.items.slice(0, 2);
  const itemSize = Math.max(12, clampPositive(layer.itemSize, 72));
  const gap = clampPositive(layer.gap, 24);
  const itemRotationDegrees = resolveItemRotationDegrees({
    direction: layer.direction,
    itemRotationMode: layer.itemRotationMode,
    itemRotationOffsetDeg: layer.itemRotationOffsetDeg,
  });

  const layout = resolveMarqueeLayout({
    direction: layer.direction,
    frameWidth: width,
    frameHeight: height,
    gap,
    itemSize,
    rowGap: layer.rowGap,
    speedPxPerSec: layer.speedPxPerSec,
  });

  const even = buildMarqueeSequence({
    items,
    startIndex: 0,
    sequenceLength: layout.sequenceLength,
  });
  const odd =
    items.length <= 1
      ? even
      : buildMarqueeSequence({
          items,
          startIndex: 1,
          sequenceLength: layout.sequenceLength,
        });

  if (!layer.enabled || items.length === 0 || layer.opacity <= 0) {
    return null;
  }

  const root = document.createElement("div");
  root.setAttribute("aria-hidden", "true");
  applyStyle(root, {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    overflow: "hidden",
    pointerEvents: "none",
    opacity: layer.opacity,
  });
  root.dataset.sceneVfxLayer = "marquee";

  const animatedTrackStyle = buildAnimatedTrackStyle({
    animationDurationSec: layout.animationDurationSec,
    orientation: layout.orientation,
    reverseAnimation: layout.reverseAnimation,
    trackTravelPx: layout.trackTravelPx,
  });

  const bandStaticStyle =
    layout.orientation === "horizontal"
      ? { width: `${layout.bandMainSize}px`, height: `${itemSize}px` }
      : { width: `${itemSize}px`, height: `${layout.bandMainSize}px` };

  const buildTrack = (rowIndex, sequence) => {
    const track = document.createElement("div");
    applyStyle(track, { flexShrink: 0 });
    applyStyle(track, {
      display: "flex",
      flexDirection: layout.orientation === "horizontal" ? "row" : "column",
    });
    track.style.gap = `${gap}px`;
    for (let index = 0; index < sequence.length; index += 1) {
      const item = sequence[index];
      const cellWrap = document.createElement("div");
      applyStyle(cellWrap, {
        flexShrink: 0,
        userSelect: "none",
        width: `${itemSize}px`,
        height: `${itemSize}px`,
      });
      const cell = document.createElement("div");
      applyStyle(cell, { width: "100%", height: "100%" });
      cell.dataset.sceneVfxItemId = item.id;
      applyStyle(cell, buildCellStyle(item, itemRotationDegrees));
      cellWrap.appendChild(cell);
      track.appendChild(cellWrap);
    }
    return track;
  };

  const bands = layout.bandPositions.map((position, rowIndex) => {
    const sequence = rowIndex % 2 === 0 ? even : odd;
    const band = document.createElement("div");
    applyStyle(band, { position: "absolute", overflow: "hidden" });
    applyStyle(band, bandStaticStyle);
    if (layout.orientation === "horizontal") {
      band.style.left = "0px";
      band.style.top = `${position}px`;
    } else {
      band.style.top = "0px";
      band.style.left = `${position}px`;
    }

    const trackWrapper = document.createElement("div");
    applyStyle(trackWrapper, {
      display: "flex",
      flexDirection: layout.orientation === "horizontal" ? "row" : "column",
    });
    if (layout.animateTracks) {
      applyStyle(trackWrapper, animatedTrackStyle);
      trackWrapper.dataset.sceneVfxMarqueeTrack = String(rowIndex);
    }
    trackWrapper.style.gap = `${gap}px`;
    trackWrapper.appendChild(buildTrack(rowIndex, sequence));
    if (layout.animateTracks) {
      trackWrapper.appendChild(buildTrack(rowIndex, sequence));
    }
    band.appendChild(trackWrapper);
    return band;
  });

  if (layout.rotatedSize && layout.rotationDegrees !== null) {
    const rotated = document.createElement("div");
    applyStyle(rotated, {
      position: "absolute",
      top: "50%",
      left: "50%",
      overflow: "hidden",
      width: `${layout.rotatedSize}px`,
      height: `${layout.rotatedSize}px`,
      transform: `translate3d(-50%, -50%, 0) rotate(${layout.rotationDegrees}deg)`,
      transformOrigin: "center center",
    });
    bands.forEach((band) => rotated.appendChild(band));
    root.appendChild(rotated);
  } else {
    bands.forEach((band) => root.appendChild(band));
  }

  return root;
}

function applyStyle(node, styles) {
  for (const [key, value] of Object.entries(styles)) {
    if (value === undefined || value === null) continue;
    if (key.startsWith("--")) {
      node.style.setProperty(key, String(value));
    } else {
      node.style[key] = String(value);
    }
  }
}

function clampPositive(value, fallback) {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(0, value);
}

function isStaticDirection(direction) {
  return direction === "static";
}

function isDiagonalDirection(direction) {
  return direction.startsWith("diagonal-");
}

function resolveOrientation(direction) {
  return direction === "up" || direction === "down" ? "vertical" : "horizontal";
}

function resolveRotationDegrees(direction) {
  if (direction === "diagonal-down-left" || direction === "diagonal-up-right") {
    return -45;
  }
  if (direction === "diagonal-up-left" || direction === "diagonal-down-right") {
    return 45;
  }
  return null;
}

function resolveReverseAnimation(direction) {
  if (isStaticDirection(direction)) {
    return false;
  }

  return (
    direction === "right" ||
    direction === "down" ||
    direction === "diagonal-up-right" ||
    direction === "diagonal-down-right"
  );
}

function resolveItemRotationDegrees(args) {
  const wrapperRotationDegrees = resolveRotationDegrees(args.direction) ?? 0;
  const baseRotationDegrees =
    args.itemRotationMode === "upright" ? -wrapperRotationDegrees : 0;
  const offsetDegrees =
    typeof args.itemRotationOffsetDeg === "number" &&
    Number.isFinite(args.itemRotationOffsetDeg)
      ? args.itemRotationOffsetDeg
      : 0;
  return baseRotationDegrees + offsetDegrees;
}

function buildMarqueeSequence({ items, startIndex, sequenceLength }) {
  if (items.length === 0 || sequenceLength <= 0) {
    return [];
  }

  if (items.length === 1) {
    return Array.from({ length: sequenceLength }, () => items[0]);
  }

  return Array.from({ length: sequenceLength }, (_, index) => {
    const itemIndex = (startIndex + index) % items.length;
    return items[itemIndex];
  });
}

function buildBandPositions(args) {
  return Array.from(
    { length: args.bandCount },
    (_, index) => index * (args.bandSpan + args.gap),
  );
}

function resolveMarqueeLayout(args) {
  const staticDirection = isStaticDirection(args.direction);
  const orientation = resolveOrientation(args.direction);
  const diagonal = isDiagonalDirection(args.direction);
  const itemSize = Math.max(12, clampPositive(args.itemSize, 72));
  const gap = clampPositive(args.gap, 24);
  const rowGap = clampPositive(args.rowGap, 20);
  const speedPxPerSec = Math.max(20, clampPositive(args.speedPxPerSec, 160));
  const rotatedSize = diagonal
    ? Math.ceil(Math.hypot(args.frameWidth, args.frameHeight)) + itemSize * 4
    : null;
  const bandMainSize = diagonal
    ? rotatedSize
    : orientation === "horizontal"
      ? args.frameWidth
      : args.frameHeight;
  const bandCrossSize = diagonal
    ? rotatedSize
    : orientation === "horizontal"
      ? args.frameHeight
      : args.frameWidth;
  const sequenceLength = Math.max(
    4,
    Math.ceil((bandMainSize + gap) / (itemSize + gap)) + 3,
  );
  const trackLength = sequenceLength * itemSize + (sequenceLength - 1) * gap;
  const trackTravelPx = staticDirection ? 0 : trackLength + gap;
  const bandCount = Math.max(
    1,
    Math.ceil((bandCrossSize + rowGap) / (itemSize + rowGap)) + 1,
  );
  const animationDurationSec = staticDirection
    ? 0
    : trackTravelPx / speedPxPerSec;

  return {
    animateTracks: !staticDirection,
    bandCount,
    bandMainSize,
    bandPositions: buildBandPositions({
      bandCount,
      bandSpan: itemSize,
      gap: rowGap,
    }),
    sequenceLength,
    trackTravelPx,
    animationDurationSec,
    orientation,
    rotatedSize,
    rotationDegrees: resolveRotationDegrees(args.direction),
    reverseAnimation: resolveReverseAnimation(args.direction),
  };
}

function buildAnimatedTrackStyle(args) {
  return {
    animationName: "scene-vfx-marquee-shift",
    animationDuration: `${Math.max(args.animationDurationSec, 0.1)}s`,
    animationIterationCount: "infinite",
    animationTimingFunction: "linear",
    animationDirection: args.reverseAnimation ? "reverse" : "normal",
    willChange: "transform",
    "--scene-vfx-marquee-translate-x":
      args.orientation === "horizontal" ? `${-args.trackTravelPx}px` : "0px",
    "--scene-vfx-marquee-translate-y":
      args.orientation === "vertical" ? `${-args.trackTravelPx}px` : "0px",
  };
}

function buildCellStyle(item, itemRotationDegrees) {
  return {
    backgroundImage: `url("${item.src}")`,
    backgroundPosition: "center",
    backgroundRepeat: "no-repeat",
    backgroundSize: "contain",
    transform:
      itemRotationDegrees !== 0
        ? `rotate(${itemRotationDegrees}deg)`
        : undefined,
    transformOrigin: "center center",
  };
}
