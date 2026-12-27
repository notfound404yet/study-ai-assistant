export const SWIPE_ZONE_WIDTH = 34;
export const SWIPE_MIN_DISTANCE = 64;
export const SWIPE_HORIZONTAL_RATIO = 1.5;
export const SWIPE_INTENT_DISTANCE = 12;
export const SWIPE_VERTICAL_SLOP = 12;
export const SWIPE_CLOSE_DURATION_MS = 200;
export const SWIPE_CLOSE_TIMEOUT_MS = 360;
export const SWIPE_CLOSE_MARGIN = 24;
export const SWIPE_DEFAULT_PANEL_WIDTH = 320;
export const SWIPE_VELOCITY_WINDOW_MS = 120;
export const SWIPE_FAST_VELOCITY = 0.45;
export const SWIPE_VELOCITY_HORIZONTAL_RATIO = 1.5;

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
  const shift = Math.max(0, outward);
  return shift > 0 ? shift * getCollapseSwipeDirection(side) : 0;
}

function median(values) {
  if (!values.length) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

export function computeSwipeVelocity(samples, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const windowMs = Number.isFinite(opts.windowMs) && opts.windowMs > 0 ? opts.windowMs : SWIPE_VELOCITY_WINDOW_MS;
  const list = (Array.isArray(samples) ? samples : [])
    .filter((s) => s && typeof s === 'object' && Number.isFinite(s.t) && Number.isFinite(s.x) && Number.isFinite(s.y))
    .map((s) => ({ t: s.t, x: s.x, y: s.y }))
    .sort((a, b) => a.t - b.t);
  if (list.length < 2) return { vx: 0, vy: 0, spanMs: 0, sampleCount: list.length };
  const endTime = Number.isFinite(opts.endTime) ? opts.endTime : list[list.length - 1].t;
  const cutoff = endTime - windowMs;
  const recent = list.filter((s) => s.t <= endTime && s.t >= cutoff);
  if (recent.length < 2) return { vx: 0, vy: 0, spanMs: 0, sampleCount: recent.length };
  const vxs = [];
  const vys = [];
  for (let i = 1; i < recent.length; i++) {
    const prev = recent[i - 1];
    const cur = recent[i];
    const dt = cur.t - prev.t;
    if (!(dt > 0)) continue;
    vxs.push((cur.x - prev.x) / dt);
    vys.push((cur.y - prev.y) / dt);
  }
  if (!vxs.length) return { vx: 0, vy: 0, spanMs: 0, sampleCount: recent.length };
  return {
    vx: median(vxs),
    vy: median(vys),
    spanMs: recent[recent.length - 1].t - recent[0].t,
    sampleCount: recent.length,
  };
}

export function isFastCollapseSwipe(side, dx, dy, velocity, options = {}) {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return false;
  if (!velocity || typeof velocity !== 'object') return false;
  if (!Number.isFinite(velocity.vx) || !Number.isFinite(velocity.vy)) return false;
  const opts = options && typeof options === 'object' ? options : {};
  const minVelocity = Number.isFinite(opts.minVelocity) ? opts.minVelocity : SWIPE_FAST_VELOCITY;
  const ratio = Number.isFinite(opts.ratio) ? opts.ratio : SWIPE_VELOCITY_HORIZONTAL_RATIO;
  const direction = getCollapseSwipeDirection(side);
  const outwardDx = dx * direction;
  if (outwardDx < 0) return false;
  const outwardV = velocity.vx * direction;
  if (outwardV < minVelocity) return false;
  if (Math.abs(velocity.vy) * ratio > outwardV) return false;
  return true;
}

export function shouldCollapseSwipe(side, dx, dy, velocity, options = {}) {
  return isCollapseSwipe(side, dx, dy, options) || isFastCollapseSwipe(side, dx, dy, velocity, options);
}

export function isSwipeExitComplete(side, shift, panelWidth, margin = SWIPE_CLOSE_MARGIN) {
  const direction = getCollapseSwipeDirection(side);
  const target = Math.abs(computeCollapseShift(side, panelWidth, margin));
  const outward = Number.isFinite(shift) ? shift * direction : 0;
  return outward >= target;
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
