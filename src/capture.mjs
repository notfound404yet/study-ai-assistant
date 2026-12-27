import { snapdom } from '@zumer/snapdom';
import { redactText } from './config.mjs';
import { CAPTURE_LIMITS, computeCaptureQualityScale, normalizeCaptureQuality } from './geometry.mjs';
import { getVisualViewportRect } from './dom.mjs';
import { withTimeout } from './chat.mjs';

const CAPTURE_TIMEOUT_MS = 30000;
const CAPTURE_TIMEOUT_MESSAGE = '截图失败：页面渲染超时（30 秒），请稍后重试';
const ERROR_DETAIL_MAX = 200;
export const CAPTURE_RENDERER = 'snapdom';
export const CAPTURE_IGNORE_SELECTOR = '[data-saia-root]';

const WARNING_DETAILS = {
  'image-fallback': '页面中的部分图片无法直接读取，已用占位图代替',
  'raster-clamp': '页面中的部分位图受尺寸限制，已缩小还原',
  'canvas-clamp': '页面中的部分画布受尺寸限制，已缩小还原',
  'canvas-tainted': '页面中的部分画布受跨域限制，内容未能还原',
  'backdrop-filter-failed': '页面中的部分背景模糊效果未能还原',
  'iframe-failed': '页面中的部分嵌入框架无法读取，已用占位内容代替',
  'iframe-cross-origin': '页面中的部分跨域嵌入框架无法读取，已用占位内容代替',
  'embed-fallback': '页面中的部分嵌入内容未能还原',
  'svg-defs-failed': '页面中的部分 SVG 定义未能还原',
  'pseudo-failed': '页面中的部分伪元素样式未能还原',
  'safari-png-fallback': '当前浏览器导出的图片格式有所不同',
  'shrink-failed': '页面尺寸压缩未能完成',
};
const DEFAULT_WARNING_DETAIL = '部分页面效果未能完全还原';
const WARNING_CODE_RE = /^[A-Za-z0-9_-]{1,40}$/;
const BLANK_CAPTURE_MESSAGE = '截图失败：截图引擎返回空白图像，请重试';
const BLANK_RETRY_LIMITATION = { type: 'raster-blank-retry', detail: '首次栅格化为空，已重试', count: 1 };
const BLANK_RETRY_FRAME_TIMEOUT_MS = 500;
const BLANK_RETRY_DELAY_MS = 32;
const BLANK_SAMPLE_GRID = 24;
const BLANK_CHANNEL_TOLERANCE = 8;
const CONTENT_SCAN_LIMIT = 800;
const CONTENT_SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'META', 'LINK', 'TITLE', 'BASE']);

function finite(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function sanitizeCaptureError(error) {
  let raw = '';
  if (error && typeof error === 'object') {
    raw = typeof error.message === 'string' ? error.message : String(error);
  } else {
    raw = String(error == null ? '' : error);
  }
  let text = raw.replace(/\s+/g, ' ').trim();
  if (!text) return '截图失败：未知错误';
  text = text.replace(/data:[^\s"'<>)]+/gi, '[资源已隐藏]');
  text = text.replace(/\b(?:https?|blob|filesystem|chrome-extension|app|obsidian):\/\/[^\s"'<>)]+/gi, '[链接已隐藏]');
  text = text.replace(/((?:access[_-]?token|refresh[_-]?token|id[_-]?token|token|api[_-]?key|apikey|secret|password|passwd|signature|auth|key)\s*[:=]\s*["']?)[^\s"',;}&)\]}]+/gi, '$1[已隐藏]');
  text = redactText(text);
  text = text.replace(/\s+/g, ' ').trim();
  if (text.length > ERROR_DETAIL_MAX) text = `${text.slice(0, ERROR_DETAIL_MAX)}…`;
  if (!text) return '截图失败：未知错误';
  return text.startsWith('截图失败') ? text : `截图失败：${text}`;
}

export function mapSnapdomWarnings(warnings) {
  const list = Array.isArray(warnings) ? warnings : [];
  const counts = new Map();
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const raw = typeof item.code === 'string' ? item.code : '';
    const safe = WARNING_CODE_RE.test(raw) && redactText(raw) === raw ? raw : '';
    const code = safe || 'render-warning';
    counts.set(code, (counts.get(code) || 0) + 1);
  }
  const out = [];
  for (const [type, count] of counts) {
    let detail = WARNING_DETAILS[type];
    if (!detail) {
      detail = type === 'render-warning' ? DEFAULT_WARNING_DETAIL : `${DEFAULT_WARNING_DETAIL}（${type}）`;
    }
    out.push({ type, detail, count });
  }
  return out;
}

function resolveBackgroundColor(win, doc) {
  const opaque = (value) => {
    if (typeof value !== 'string' || !value || value === 'transparent') return '';
    const m = /rgba?\(([^)]+)\)/.exec(value);
    if (!m) return value;
    const parts = m[1].split(',').map((s) => parseFloat(s));
    if (parts.length >= 4 && !(parts[3] > 0)) return '';
    return value;
  };
  try {
    const body = opaque(win.getComputedStyle(doc.body).backgroundColor);
    if (body) return body;
    const root = opaque(win.getComputedStyle(doc.documentElement).backgroundColor);
    if (root) return root;
  } catch {
    // fall back to white below
  }
  return '#ffffff';
}

function toClipRect(input) {
  const src = input && typeof input === 'object' ? input : {};
  return {
    x: finite(src.x, finite(src.left, 0)),
    y: finite(src.y, finite(src.top, 0)),
    width: Math.max(0, Math.floor(finite(src.width, 0))),
    height: Math.max(0, Math.floor(finite(src.height, 0))),
  };
}

export const CAPTURE_TARGET_SELECTORS = ['.app-container', '.workspace'];

export function selectCaptureTarget(doc) {
  if (!doc) return null;
  const body = doc.body || null;
  if (typeof doc.querySelector !== 'function') return body;
  for (const selector of CAPTURE_TARGET_SELECTORS) {
    try {
      const el = doc.querySelector(selector);
      if (el) return el;
    } catch {
      // try the next selector or fall back to body
    }
  }
  return body;
}

export function computeCaptureClip({ target, viewRect, win } = {}) {
  const viewLeft = finite(viewRect && viewRect.left, 0);
  const viewTop = finite(viewRect && viewRect.top, 0);
  const viewWidth = Math.max(0, finite(viewRect && viewRect.width, 0));
  const viewHeight = Math.max(0, finite(viewRect && viewRect.height, 0));
  const fallback = {
    x: Math.floor(viewLeft),
    y: Math.floor(viewTop),
    width: Math.max(0, Math.floor(viewWidth)),
    height: Math.max(0, Math.floor(viewHeight)),
  };
  if (!target || typeof target.getBoundingClientRect !== 'function') return fallback;
  let targetRect = null;
  try {
    const rect = target.getBoundingClientRect();
    if (rect && typeof rect === 'object') {
      const left = finite(rect.left, NaN);
      const top = finite(rect.top, NaN);
      const right = Number.isFinite(rect.right) ? rect.right : left + finite(rect.width, NaN);
      const bottom = Number.isFinite(rect.bottom) ? rect.bottom : top + finite(rect.height, NaN);
      if (Number.isFinite(left) && Number.isFinite(top) && Number.isFinite(right) && Number.isFinite(bottom)) {
        const width = right - left;
        const height = bottom - top;
        if (width > 0 && height > 0) {
          const scrollX = finite(win && win.scrollX, 0);
          const scrollY = finite(win && win.scrollY, 0);
          targetRect = { left: left + scrollX, top: top + scrollY, width, height };
        }
      }
    }
  } catch {
    targetRect = null;
  }
  if (!targetRect) return fallback;
  const left = Math.max(targetRect.left, viewLeft);
  const top = Math.max(targetRect.top, viewTop);
  const right = Math.min(targetRect.left + targetRect.width, viewLeft + viewWidth);
  const bottom = Math.min(targetRect.top + targetRect.height, viewTop + viewHeight);
  if (!(right > left) || !(bottom > top)) return fallback;
  const x = Math.floor(left);
  const y = Math.floor(top);
  return {
    x,
    y,
    width: Math.max(1, Math.floor(right - x)),
    height: Math.max(1, Math.floor(bottom - y)),
  };
}

export function buildSnapdomOptions(params = {}) {
  const p = params && typeof params === 'object' ? params : {};
  const scale = finite(p.scale, 1);
  const ignoreRoot = p.ignoreRoot;
  const exclude = [CAPTURE_IGNORE_SELECTOR];
  if (ignoreRoot && typeof ignoreRoot === 'object') {
    exclude.push((el) => {
      if (!el) return false;
      if (el === ignoreRoot) return true;
      return typeof ignoreRoot.contains === 'function' ? ignoreRoot.contains(el) : false;
    });
  }
  return {
    engine: 'svg',
    clip: toClipRect(p.clip != null ? p.clip : p.viewRect),
    dpr: scale > 0 ? scale : 1,
    backgroundColor: typeof p.backgroundColor === 'string' && p.backgroundColor ? p.backgroundColor : '#ffffff',
    exclude,
    excludeMode: 'remove',
    fast: true,
    compress: true,
    embedFonts: 'auto',
    cache: 'soft',
  };
}

function hasAttr(node, name) {
  if (!node) return false;
  try {
    if (typeof node.hasAttribute === 'function') return node.hasAttribute(name);
    if (typeof node.getAttribute === 'function') return node.getAttribute(name) != null;
  } catch {
    // ignore
  }
  return false;
}

function isHiddenElementForCapture(el) {
  if (!el) return false;
  if (hasAttr(el, 'hidden') || hasAttr(el, 'data-saia-root')) return true;
  const style = el.style;
  if (style && (style.display === 'none' || style.visibility === 'hidden')) return true;
  const view = el.ownerDocument && el.ownerDocument.defaultView;
  if (typeof el.getClientRects === 'function') {
    try {
      const rects = el.getClientRects();
      if (rects && typeof rects.length === 'number' && rects.length === 0) {
        if (view && typeof view.getComputedStyle === 'function') {
          const cs = view.getComputedStyle(el);
          if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return true;
        }
      }
    } catch {
      // ignore
    }
  } else if (view && typeof view.getComputedStyle === 'function') {
    try {
      const cs = view.getComputedStyle(el);
      if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return true;
    } catch {
      // ignore
    }
  }
  return false;
}

export function hasVisibleCaptureContent(doc) {
  try {
    const body = doc && doc.body;
    if (!body) return false;
    const stack = [body];
    let visited = 0;
    while (stack.length > 0 && visited < CONTENT_SCAN_LIMIT) {
      const node = stack.pop();
      if (!node) continue;
      visited += 1;
      const nodeType = node.nodeType;
      if (nodeType === 3) {
        const text = typeof node.nodeValue === 'string'
          ? node.nodeValue
          : (typeof node.textContent === 'string' ? node.textContent : '');
        if (text.trim()) return true;
        continue;
      }
      if (nodeType != null && nodeType !== 1 && nodeType !== 9 && nodeType !== 11) continue;
      const tag = String(node.tagName || node.nodeName || '').toUpperCase();
      if (CONTENT_SKIP_TAGS.has(tag)) continue;
      if (isHiddenElementForCapture(node)) continue;
      if (tag === 'IMG' || tag === 'VIDEO') {
        const src = node.currentSrc || node.src || '';
        const nw = finite(node.naturalWidth, 0);
        const nh = finite(node.naturalHeight, 0);
        const w = finite(node.width, 0);
        const h = finite(node.height, 0);
        if (src || nw * nh > 0 || w * h > 0) return true;
        continue;
      }
      if (tag === 'CANVAS') {
        const w = finite(node.width, 0);
        const h = finite(node.height, 0);
        if (w * h > 0) return true;
        continue;
      }
      if (tag === 'SVG') return true;
      const kids = node.childNodes;
      if (kids && typeof kids.length === 'number') {
        for (let i = 0; i < kids.length; i += 1) {
          if (kids[i]) stack.push(kids[i]);
        }
      }
    }
  } catch {
    // heuristic only; never fail a capture because of content probing
  }
  return false;
}

export function isLikelyBlankCanvas(canvas) {
  try {
    if (!isValidCaptureCanvas(canvas)) return false;
    if (typeof canvas.getContext !== 'function') return false;
    const ctx = canvas.getContext('2d');
    if (!ctx || typeof ctx.getImageData !== 'function') return false;
    let image;
    try {
      image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    } catch {
      return false;
    }
    const data = image && image.data;
    const width = Math.round(finite(image && image.width, canvas.width));
    const height = Math.round(finite(image && image.height, canvas.height));
    if (!data || typeof data.length !== 'number' || !(width > 0) || !(height > 0)) return false;
    const cols = Math.min(BLANK_SAMPLE_GRID, width);
    const rows = Math.min(BLANK_SAMPLE_GRID, height);
    const sampleAt = (sx, sy, out) => {
      const x = Math.min(width - 1, Math.max(0, Math.floor((sx + 0.5) * width / cols)));
      const y = Math.min(height - 1, Math.max(0, Math.floor((sy + 0.5) * height / rows)));
      const idx = (y * width + x) * 4;
      if (idx + 3 >= data.length) return false;
      out[0] = data[idx];
      out[1] = data[idx + 1];
      out[2] = data[idx + 2];
      out[3] = data[idx + 3];
      return true;
    };
    const base = [0, 0, 0, 0];
    if (!sampleAt(0, 0, base)) return false;
    const px = [0, 0, 0, 0];
    for (let sy = 0; sy < rows; sy += 1) {
      for (let sx = 0; sx < cols; sx += 1) {
        if (!sampleAt(sx, sy, px)) return false;
        for (let c = 0; c < 4; c += 1) {
          if (Math.abs(px[c] - base[c]) > BLANK_CHANNEL_TOLERANCE) return false;
        }
      }
    }
    return true;
  } catch {
    return false;
  }
}

export async function waitForBlankRetryFrames(win) {
  const raf = win && typeof win.requestAnimationFrame === 'function' ? win.requestAnimationFrame.bind(win) : null;
  if (!raf) {
    await delay(BLANK_RETRY_DELAY_MS);
    return;
  }
  await new Promise((resolve) => {
    let frames = 0;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(finish, BLANK_RETRY_FRAME_TIMEOUT_MS);
    const tick = () => {
      frames += 1;
      if (frames >= 2) {
        finish();
        return;
      }
      try {
        raf(tick);
      } catch {
        finish();
      }
    };
    try {
      raf(tick);
    } catch {
      finish();
    }
  });
}

export function isValidCaptureCanvas(canvas) {
  return (
    !!canvas
    && typeof canvas === 'object'
    && typeof canvas.width === 'number'
    && typeof canvas.height === 'number'
    && canvas.width >= 1
    && canvas.height >= 1
  );
}

export function isValidCaptureDataUrl(value) {
  return typeof value === 'string' && value.startsWith('data:image/');
}

export function cropCaptureCanvas(canvas, crop) {
  if (!canvas || typeof canvas.getContext !== 'function') throw new Error('截图数据无效');
  const c = crop || {};
  const width = Math.max(1, Math.round(finite(c.width, canvas.width)));
  const height = Math.max(1, Math.round(finite(c.height, canvas.height)));
  const x = Math.max(0, Math.round(finite(c.x, 0)));
  const y = Math.max(0, Math.round(finite(c.y, 0)));
  const doc = canvas.ownerDocument || document;
  const out = doc.createElement('canvas');
  out.width = Math.min(width, Math.max(1, canvas.width - Math.min(x, canvas.width - 1)));
  out.height = Math.min(height, Math.max(1, canvas.height - Math.min(y, canvas.height - 1)));
  const ctx = out.getContext('2d');
  if (!ctx) throw new Error('无法创建裁剪画布');
  ctx.drawImage(canvas, x, y, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}

export function canvasToPngDataUrl(canvas) {
  if (!canvas || typeof canvas.toDataURL !== 'function') throw new Error('截图数据无效');
  return canvas.toDataURL('image/png');
}

export function describeLimitations(limitations) {
  const list = Array.isArray(limitations) ? limitations.filter((l) => l && typeof l.detail === 'string' && l.detail) : [];
  if (list.length === 0) return '';
  const parts = list.map((l) => {
    const count = Math.round(finite(l.count, 1));
    return count > 1 ? `${l.detail}（${count} 处）` : l.detail;
  });
  return `页面渲染截图与系统截屏可能不同：${parts.join('；')}。`;
}

async function runCaptureStep(fn) {
  let pending;
  try {
    pending = Promise.resolve(fn());
  } catch (err) {
    throw new Error(sanitizeCaptureError(err));
  }
  try {
    return await withTimeout(pending, CAPTURE_TIMEOUT_MS, CAPTURE_TIMEOUT_MESSAGE);
  } catch (err) {
    throw new Error(sanitizeCaptureError(err));
  }
}

export async function captureVisibleRoot({ rootEl, win, doc, quality = 'fast', snapdomImpl = snapdom, limits = CAPTURE_LIMITS } = {}) {
  const w = win || (typeof window !== 'undefined' ? window : null);
  const d = doc || (typeof document !== 'undefined' ? document : null);
  if (!w || !d) throw new Error('截图失败：缺少页面上下文');
  const vv = getVisualViewportRect(w);
  const viewRect = {
    left: finite(w.scrollX, 0) + finite(vv.left, 0),
    top: finite(w.scrollY, 0) + finite(vv.top, 0),
    width: finite(vv.width, 0),
    height: finite(vv.height, 0),
  };
  return captureViewport({
    win: w,
    doc: d,
    viewRect,
    ignoreRoot: rootEl,
    snapdomImpl,
    limits,
    quality: normalizeCaptureQuality(quality),
  });
}

export async function captureViewport({ win, doc, viewRect, ignoreRoot, snapdomImpl = snapdom, limits = CAPTURE_LIMITS, quality = 'fast' } = {}) {
  if (!win || !doc || !doc.body || !doc.documentElement) throw new Error('截图失败：缺少页面上下文');
  const viewLeft = finite(viewRect && viewRect.left, 0);
  const viewTop = finite(viewRect && viewRect.top, 0);
  const viewWidth = Math.floor(finite(viewRect && viewRect.width, 0));
  const viewHeight = Math.floor(finite(viewRect && viewRect.height, 0));
  if (!(viewWidth > 0) || !(viewHeight > 0)) throw new Error('截图失败：当前视口尺寸无效');
  if (typeof snapdomImpl !== 'function') throw new Error('截图失败：截图引擎不可用');
  const effectiveLimits = limits && typeof limits === 'object' ? limits : CAPTURE_LIMITS;
  const effectiveQuality = normalizeCaptureQuality(quality);
  const scale = computeCaptureQualityScale(viewWidth, viewHeight, finite(win.devicePixelRatio, 1), effectiveQuality, effectiveLimits);
  const target = selectCaptureTarget(doc) || doc.body;
  const clip = computeCaptureClip({
    target,
    viewRect: { left: viewLeft, top: viewTop, width: viewWidth, height: viewHeight },
    win,
  });
  const options = buildSnapdomOptions({
    ignoreRoot,
    scale,
    backgroundColor: resolveBackgroundColor(win, doc),
    clip,
  });

  const result = await runCaptureStep(() => snapdomImpl(target, options));
  if (!result || typeof result !== 'object' || typeof result.toCanvas !== 'function') {
    throw new Error('截图失败：未生成有效的图像');
  }
  let canvas = await runCaptureStep(() => result.toCanvas());
  if (!isValidCaptureCanvas(canvas)) throw new Error('截图失败：未生成有效的图像');

  const warnings = mapSnapdomWarnings(result.warnings);
  let limitations = warnings;
  if (hasVisibleCaptureContent(doc) && isLikelyBlankCanvas(canvas)) {
    await waitForBlankRetryFrames(win);
    const retry = await runCaptureStep(() => result.toCanvas());
    if (!isValidCaptureCanvas(retry)) throw new Error('截图失败：未生成有效的图像');
    if (isLikelyBlankCanvas(retry)) throw new Error(BLANK_CAPTURE_MESSAGE);
    canvas = retry;
    limitations = [{ ...BLANK_RETRY_LIMITATION }, ...warnings];
  }

  let dataUrl = '';
  try {
    dataUrl = canvasToPngDataUrl(canvas);
  } catch (err) {
    throw new Error(sanitizeCaptureError(err));
  }
  if (!isValidCaptureDataUrl(dataUrl)) throw new Error('截图失败：未生成有效的图像');

  return {
    canvas,
    dataUrl,
    renderer: CAPTURE_RENDERER,
    limitations,
    scale,
    quality: effectiveQuality,
    viewRect: { left: viewLeft, top: viewTop, width: viewWidth, height: viewHeight },
  };
}
