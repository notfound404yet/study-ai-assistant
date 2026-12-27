import { snapdom } from '@zumer/snapdom';
import { redactText } from './config.mjs';
import { CAPTURE_LIMITS, computeCaptureScale } from './geometry.mjs';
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

function finite(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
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
    const code = typeof item.code === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(item.code) ? item.code : 'render-warning';
    counts.set(code, (counts.get(code) || 0) + 1);
  }
  const out = [];
  for (const [type, count] of counts) {
    out.push({ type, detail: WARNING_DETAILS[type] || DEFAULT_WARNING_DETAIL, count });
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
    clip: 'viewport',
    dpr: scale > 0 ? scale : 1,
    backgroundColor: typeof p.backgroundColor === 'string' && p.backgroundColor ? p.backgroundColor : '#ffffff',
    exclude,
    excludeMode: 'remove',
    fast: 'auto',
    compress: true,
    embedFonts: 'auto',
    cache: 'soft',
  };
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

export async function captureViewport({ win, doc, viewRect, ignoreRoot, snapdomImpl = snapdom, limits = CAPTURE_LIMITS } = {}) {
  if (!win || !doc || !doc.body || !doc.documentElement) throw new Error('截图失败：缺少页面上下文');
  const viewLeft = finite(viewRect && viewRect.left, 0);
  const viewTop = finite(viewRect && viewRect.top, 0);
  const viewWidth = Math.floor(finite(viewRect && viewRect.width, 0));
  const viewHeight = Math.floor(finite(viewRect && viewRect.height, 0));
  if (!(viewWidth > 0) || !(viewHeight > 0)) throw new Error('截图失败：当前视口尺寸无效');
  if (typeof snapdomImpl !== 'function') throw new Error('截图失败：截图引擎不可用');
  const effectiveLimits = limits && typeof limits === 'object' ? limits : CAPTURE_LIMITS;
  const scale = computeCaptureScale(viewWidth, viewHeight, finite(win.devicePixelRatio, 1), effectiveLimits);
  const options = buildSnapdomOptions({
    ignoreRoot,
    scale,
    backgroundColor: resolveBackgroundColor(win, doc),
  });

  const result = await runCaptureStep(() => snapdomImpl(doc.body, options));
  if (!result || typeof result !== 'object' || typeof result.toCanvas !== 'function') {
    throw new Error('截图失败：未生成有效的图像');
  }
  const canvas = await runCaptureStep(() => result.toCanvas());
  if (!isValidCaptureCanvas(canvas)) throw new Error('截图失败：未生成有效的图像');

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
    limitations: mapSnapdomWarnings(result.warnings),
    scale,
    viewRect: { left: viewLeft, top: viewTop, width: viewWidth, height: viewHeight },
  };
}
