export const SWIPE_ZONE_WIDTH = 34;
export const SWIPE_MIN_DISTANCE = 64;
export const SWIPE_HORIZONTAL_RATIO = 1.5;
export const SWIPE_INTENT_DISTANCE = 12;
export const SWIPE_VERTICAL_SLOP = 12;
export const SWIPE_MAX_SHIFT = 96;
export const SWIPE_CLOSE_DURATION_MS = 200;
export const SWIPE_CLOSE_TIMEOUT_MS = 360;
export const SWIPE_CLOSE_MARGIN = 24;
export const SWIPE_DEFAULT_PANEL_WIDTH = 320;

export function normalizeSide(side) {
  return side === 'left' ? 'left' : 'right';
}

export function getSwipeZoneSide(side) {
  return normalizeSide(side) === 'left' ? 'right' : 'left';
}

export function getCollapseSwipeDirection(side) {
  return normalizeSide(side) === 'left' ? -1 : 1;
}

export function isInSwipeZone(side, localX, panelWidth, zoneWidth = SWIPE_ZONE_WIDTH) {
  if (!Number.isFinite(localX) || !Number.isFinite(panelWidth) || !(panelWidth > 0)) return false;
  const width = Number.isFinite(zoneWidth) && zoneWidth > 0 ? zoneWidth : SWIPE_ZONE_WIDTH;
  const zone = Math.min(width, panelWidth);
  if (normalizeSide(side) === 'left') return localX >= panelWidth - zone && localX <= panelWidth;
  return localX >= 0 && localX <= zone;
}

export function isCollapseSwipe(side, dx, dy, options = {}) {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return false;
  const minDistance = Number.isFinite(options.minDistance) ? options.minDistance : SWIPE_MIN_DISTANCE;
  const ratio = Number.isFinite(options.ratio) ? options.ratio : SWIPE_HORIZONTAL_RATIO;
  const outward = dx * getCollapseSwipeDirection(side);
  if (outward < minDistance) return false;
  if (Math.abs(dy) * ratio > outward) return false;
  return true;
}

export function isVerticalIntent(dx, dy) {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return false;
  return Math.abs(dy) > SWIPE_VERTICAL_SLOP && Math.abs(dy) * SWIPE_HORIZONTAL_RATIO > Math.abs(dx);
}

export function hasOutwardIntent(side, dx, dy) {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return false;
  const outward = dx * getCollapseSwipeDirection(side);
  return outward >= SWIPE_INTENT_DISTANCE && outward >= Math.abs(dy) * SWIPE_HORIZONTAL_RATIO;
}

export function clampSwipeShift(side, dx) {
  const outward = Number.isFinite(dx) ? dx * getCollapseSwipeDirection(side) : 0;
  const shift = Math.max(0, Math.min(outward, SWIPE_MAX_SHIFT));
  return shift > 0 ? shift * getCollapseSwipeDirection(side) : 0;
}

export function computeCollapseShift(side, panelWidth, margin = SWIPE_CLOSE_MARGIN) {
  const direction = getCollapseSwipeDirection(side);
  const width = Number.isFinite(panelWidth) && panelWidth > 0 ? panelWidth : SWIPE_DEFAULT_PANEL_WIDTH;
  const extra = Number.isFinite(margin) && margin >= 0 ? margin : SWIPE_CLOSE_MARGIN;
  return (width + extra) * direction;
}

export function buildCollapseKeyframes(fromShift, toShift) {
  const from = Number.isFinite(fromShift) ? fromShift : 0;
  const to = Number.isFinite(toShift) ? toShift : 0;
  return [
    { transform: `translateX(${from}px)` },
    { transform: `translateX(${to}px)` },
  ];
}
