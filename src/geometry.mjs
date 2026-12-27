export const ORB_SIZE = 48;
export const ORB_MARGIN = 8;
export const DRAG_THRESHOLD = 6;

export const PANEL_EDGE_MARGIN = 8;
export const PANEL_GAP = 8;
export const PANEL_MIN_WIDTH = 280;
export const PANEL_MAX_WIDTH = 480;
export const PANEL_FALLBACK_WIDTH = 360;

export const MIN_SELECTION_SIZE = 24;
export const SELECTION_HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

export const CAPTURE_LIMITS = { maxSide: 2560, maxPixels: 4500000 };
export const CAPTURE_QUALITIES = Object.freeze(['fast', 'original']);
export const DEFAULT_CAPTURE_QUALITY = 'fast';

function isNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function round(v, digits = 2) {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

function clamp(v, lo, hi) {
  if (hi < lo) return lo;
  return Math.min(hi, Math.max(lo, v));
}

function normView(view) {
  const v = view || {};
  return {
    left: isNum(v.left) ? v.left : 0,
    top: isNum(v.top) ? v.top : 0,
    width: isNum(v.width) && v.width > 0 ? v.width : 0,
    height: isNum(v.height) && v.height > 0 ? v.height : 0,
  };
}

export function computeSafeArea(view, occluders, options = {}) {
  const v = normView(view);
  const minWidth = Math.max(0, Math.min(isNum(options.minWidth) ? options.minWidth : 0, v.width));
  const viewLeft = v.left;
  const viewRight = v.left + v.width;
  let leftInset = 0;
  let rightInset = 0;
  for (const occ of Array.isArray(occluders) ? occluders : []) {
    if (!occ || !isNum(occ.edge)) continue;
    if (occ.side === 'left') {
      leftInset = Math.max(leftInset, occ.edge - viewLeft);
    } else if (occ.side === 'right') {
      rightInset = Math.max(rightInset, viewRight - occ.edge);
    }
  }
  leftInset = clamp(leftInset, 0, v.width);
  rightInset = clamp(rightInset, 0, v.width);
  let deficit = minWidth - (v.width - leftInset - rightInset);
  if (deficit > 0) {
    const cutRight = Math.min(deficit, rightInset);
    rightInset -= cutRight;
    deficit -= cutRight;
    if (deficit > 0) leftInset = Math.max(0, leftInset - deficit);
  }
  const left = viewLeft + leftInset;
  const right = viewRight - rightInset;
  return {
    left,
    top: v.top,
    right,
    bottom: v.top + v.height,
    width: Math.max(0, right - left),
    height: v.height,
  };
}

function normArea(area) {
  const a = area || {};
  const left = isNum(a.left) ? a.left : 0;
  const top = isNum(a.top) ? a.top : 0;
  const right = isNum(a.right) ? a.right : left + (isNum(a.width) ? a.width : 0);
  const bottom = isNum(a.bottom) ? a.bottom : top + (isNum(a.height) ? a.height : 0);
  return { left, top, right, bottom, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

export function computeOrbRect({ side, ratio, safeArea, size = ORB_SIZE, margin = ORB_MARGIN } = {}) {
  const a = normArea(safeArea);
  const usableW = Math.max(0, a.width - 2 * margin - size);
  const desiredLeft = side === 'left' ? a.left + margin : a.left + a.width - margin - size;
  const left = clamp(desiredLeft, a.left, Math.max(a.left, a.right - size));
  const r = isNum(ratio) ? clamp(ratio, 0, 1) : 0.5;
  const usableH = Math.max(0, a.height - 2 * margin - size);
  const top = clamp(a.top + margin + usableH * r, a.top, Math.max(a.top, a.bottom - size));
  return { left: round(left), top: round(top), width: size, height: size, side: side === 'left' ? 'left' : 'right', ratio: r };
}

export function clampOrbTopLeft({ left, top, safeArea, size = ORB_SIZE, margin = ORB_MARGIN } = {}) {
  const a = normArea(safeArea);
  const minX = a.left + margin;
  const minY = a.top + margin;
  const maxX = Math.max(a.left, a.right - margin - size);
  const maxY = Math.max(a.top, a.bottom - margin - size);
  const x = clamp(isNum(left) ? left : minX, Math.min(minX, maxX), Math.max(minX, maxX));
  const y = clamp(isNum(top) ? top : minY, Math.min(minY, maxY), Math.max(minY, maxY));
  return { left: round(x), top: round(y) };
}

export function snapOrbPosition({ left, top, safeArea, size = ORB_SIZE, margin = ORB_MARGIN } = {}) {
  const a = normArea(safeArea);
  const l = isNum(left) ? left : a.left;
  const t = isNum(top) ? top : a.top;
  const centerX = l + size / 2;
  const midX = a.left + a.width / 2;
  const side = centerX < midX ? 'left' : 'right';
  const usableH = Math.max(0, a.height - 2 * margin - size);
  const ratio = usableH > 0 ? clamp((t - margin - a.top) / usableH, 0, 1) : 0.5;
  return { side, ratio: round(ratio, 4) };
}

export function isTap(dx, dy, threshold = DRAG_THRESHOLD) {
  const x = isNum(dx) ? dx : 0;
  const y = isNum(dy) ? dy : 0;
  return Math.hypot(x, y) <= threshold;
}

export function computePanelLayout({ side, safeArea, docRect, options = {} } = {}) {
  const edgeMargin = isNum(options.edgeMargin) ? options.edgeMargin : PANEL_EDGE_MARGIN;
  const gap = isNum(options.gap) ? options.gap : PANEL_GAP;
  const minWidth = isNum(options.minWidth) ? options.minWidth : PANEL_MIN_WIDTH;
  const maxWidth = isNum(options.maxWidth) ? options.maxWidth : PANEL_MAX_WIDTH;
  const fallbackWidth = isNum(options.fallbackWidth) ? options.fallbackWidth : PANEL_FALLBACK_WIDTH;
  const a = normArea(safeArea);
  const s = side === 'left' ? 'left' : 'right';

  const maxAllowed = Math.max(0, Math.min(maxWidth, a.width - edgeMargin * 2));
  let desired = fallbackWidth;
  if (docRect && isNum(docRect.width) && docRect.width > 0 && isNum(docRect.left)) {
    const gutter = s === 'left'
      ? docRect.left - a.left
      : a.right - (docRect.left + docRect.width);
    desired = clamp(gutter - gap, minWidth, maxWidth);
  }
  const width = Math.max(0, Math.min(desired, maxAllowed));
  const height = Math.max(0, a.height - edgeMargin * 2);
  const top = a.top + edgeMargin;
  const left = s === 'left'
    ? a.left + edgeMargin
    : a.right - edgeMargin - width;
  return { side: s, left: round(left), top: round(top), width: round(width), height: round(height) };
}

export function rectFromPoints(a, b) {
  const ax = isNum(a?.x) ? a.x : 0;
  const ay = isNum(a?.y) ? a.y : 0;
  const bx = isNum(b?.x) ? b.x : 0;
  const by = isNum(b?.y) ? b.y : 0;
  return {
    left: round(Math.min(ax, bx)),
    top: round(Math.min(ay, by)),
    width: round(Math.abs(bx - ax)),
    height: round(Math.abs(by - ay)),
  };
}

function normRect(rect) {
  const r = rect || {};
  return {
    left: isNum(r.left) ? r.left : 0,
    top: isNum(r.top) ? r.top : 0,
    width: isNum(r.width) && r.width > 0 ? r.width : 0,
    height: isNum(r.height) && r.height > 0 ? r.height : 0,
  };
}

function normBounds(bounds) {
  return normRect(bounds);
}

export function clampRectToBounds(rect, bounds) {
  const r = normRect(rect);
  const b = normBounds(bounds);
  const width = Math.min(r.width, b.width);
  const height = Math.min(r.height, b.height);
  const left = clamp(r.left, b.left, b.left + b.width - width);
  const top = clamp(r.top, b.top, b.top + b.height - height);
  return { left: round(left), top: round(top), width: round(width), height: round(height) };
}

export function createDefaultSelection(bounds, options = {}) {
  const b = normBounds(bounds);
  const wr = isNum(options.widthRatio) ? clamp(options.widthRatio, 0.05, 1) : 0.7;
  const hr = isNum(options.heightRatio) ? clamp(options.heightRatio, 0.05, 1) : 0.6;
  const width = b.width * wr;
  const height = b.height * hr;
  const left = b.left + (b.width - width) / 2;
  const top = b.top + (b.height - height) / 2;
  return { left: round(left), top: round(top), width: round(width), height: round(height) };
}

export function moveRect(rect, dx, dy, bounds) {
  const r = normRect(rect);
  const b = normBounds(bounds);
  const x = isNum(dx) ? dx : 0;
  const y = isNum(dy) ? dy : 0;
  return clampRectToBounds({ left: r.left + x, top: r.top + y, width: r.width, height: r.height }, b);
}

export function resizeRect(rect, handle, dx, dy, bounds, minSize = MIN_SELECTION_SIZE) {
  const r = normRect(rect);
  const b = normBounds(bounds);
  const x = isNum(dx) ? dx : 0;
  const y = isNum(dy) ? dy : 0;
  const h = typeof handle === 'string' ? handle.toLowerCase() : '';
  if (!SELECTION_HANDLES.includes(h)) {
    return { left: round(r.left), top: round(r.top), width: round(r.width), height: round(r.height) };
  }
  const min = isNum(minSize) && minSize > 0 ? minSize : 0;
  const boundsRight = b.left + b.width;
  const boundsBottom = b.top + b.height;

  let left = r.left;
  let top = r.top;
  let right = r.left + r.width;
  let bottom = r.top + r.height;

  const effMinW = Math.min(min, r.width);
  const effMinH = Math.min(min, r.height);

  if (h.includes('w')) {
    const lo = b.left;
    const hi = Math.max(lo, right - effMinW);
    left = clamp(left + x, lo, hi);
  }
  if (h.includes('e')) {
    const lo = Math.min(boundsRight, left + effMinW);
    const hi = Math.max(lo, boundsRight);
    right = clamp(right + x, lo, hi);
  }
  if (h.includes('n')) {
    const lo = b.top;
    const hi = Math.max(lo, bottom - effMinH);
    top = clamp(top + y, lo, hi);
  }
  if (h.includes('s')) {
    const lo = Math.min(boundsBottom, top + effMinH);
    const hi = Math.max(lo, boundsBottom);
    bottom = clamp(bottom + y, lo, hi);
  }
  return {
    left: round(left),
    top: round(top),
    width: round(Math.max(0, right - left)),
    height: round(Math.max(0, bottom - top)),
  };
}

export function selectionIsValid(rect, minSize = MIN_SELECTION_SIZE) {
  const r = rect || {};
  const min = isNum(minSize) ? minSize : 0;
  if (!isNum(r.left) || !isNum(r.top) || !isNum(r.width) || !isNum(r.height)) return false;
  return r.width >= min && r.height >= min;
}

export function computeCropRect(selection, viewport, pixelSize) {
  const v = normView(viewport);
  const s = normRect(selection);
  const pw = isNum(pixelSize?.width) && pixelSize.width > 0 ? Math.round(pixelSize.width) : 1;
  const ph = isNum(pixelSize?.height) && pixelSize.height > 0 ? Math.round(pixelSize.height) : 1;
  const sx = v.width > 0 ? pw / v.width : 1;
  const sy = v.height > 0 ? ph / v.height : 1;
  const x0 = Math.round((s.left - v.left) * sx);
  const y0 = Math.round((s.top - v.top) * sy);
  const w0 = Math.round(s.width * sx);
  const h0 = Math.round(s.height * sy);
  const x = clamp(x0, 0, pw - 1);
  const y = clamp(y0, 0, ph - 1);
  const width = clamp(w0, 1, pw - x);
  const height = clamp(h0, 1, ph - y);
  return { x, y, width, height };
}

export function computeCaptureScale(cssWidth, cssHeight, dpr, limits = CAPTURE_LIMITS) {
  const w = isNum(cssWidth) && cssWidth > 0 ? cssWidth : 1;
  const h = isNum(cssHeight) && cssHeight > 0 ? cssHeight : 1;
  const d = isNum(dpr) && dpr > 0 ? dpr : 1;
  const maxSide = isNum(limits?.maxSide) && limits.maxSide > 0 ? limits.maxSide : CAPTURE_LIMITS.maxSide;
  const maxPixels = isNum(limits?.maxPixels) && limits.maxPixels > 0 ? limits.maxPixels : CAPTURE_LIMITS.maxPixels;
  let scale = Math.min(d, 4);
  scale = Math.min(scale, maxSide / Math.max(w, h));
  scale = Math.min(scale, Math.sqrt(maxPixels / (w * h)));
  scale = Math.max(0.1, scale);
  return Math.floor(scale * 100) / 100;
}

export function normalizeCaptureQuality(value) {
  return value === 'original' ? 'original' : DEFAULT_CAPTURE_QUALITY;
}

export function computeCaptureQualityScale(cssWidth, cssHeight, dpr, quality = DEFAULT_CAPTURE_QUALITY, limits = CAPTURE_LIMITS) {
  if (normalizeCaptureQuality(quality) === 'original') {
    return isNum(dpr) && dpr > 0 ? dpr : 1;
  }
  return computeCaptureScale(cssWidth, cssHeight, dpr, limits);
}

export function rectsIntersect(a, b) {
  const ra = normRect(a);
  const rb = normRect(b);
  return ra.left < rb.left + rb.width && ra.left + ra.width > rb.left
    && ra.top < rb.top + rb.height && ra.top + ra.height > rb.top;
}

export function intersectRects(a, b) {
  const ra = normRect(a);
  const rb = normRect(b);
  const left = Math.max(ra.left, rb.left);
  const top = Math.max(ra.top, rb.top);
  const right = Math.min(ra.left + ra.width, rb.left + rb.width);
  const bottom = Math.min(ra.top + ra.height, rb.top + rb.height);
  return { left, top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}
