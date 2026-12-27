import html2canvas from 'html2canvas';
import { CAPTURE_LIMITS, computeCaptureScale, rectsIntersect } from './geometry.mjs';
import { withTimeout } from './chat.mjs';

const CAPTURE_TIMEOUT_MS = 30000;
const CAPTURE_TIMEOUT_MESSAGE = '截图失败：页面渲染超时（30 秒），请稍后重试';
export const CAPTURE_IMAGE_TIMEOUT_MS = 3000;
export const CAPTURE_FALLBACK_LIMITATION = 'foreign-object-fallback';
const IMG_STATE_ATTR = 'data-saia-img-state';
const IMG_W_ATTR = 'data-saia-img-w';
const IMG_H_ATTR = 'data-saia-img-h';
const TRANSPARENT_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

const LIMITATION_DETAILS = {
  image: '页面中的图片因跨域或无法读取，已用占位框代替',
  'image-unloaded': '页面中有图片尚未加载完成，已用占位框代替',
  canvas: '页面中的 Canvas 画布无法读取内容，已用占位框代替',
  video: '页面中的视频无法读取当前画面，已用占位框代替',
  [CAPTURE_FALLBACK_LIMITATION]: '当前设备不支持高保真渲染，已回退到兼容渲染，画面可能与当前阅读界面不同',
};

function finite(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function stripPrefix(message) {
  const raw = message && typeof message === 'object' && typeof message.message === 'string' ? message.message : message;
  const text = String(raw == null ? '' : raw).replace(/\s+/g, ' ').trim();
  if (!text) return '截图失败：未知错误';
  return text.startsWith('截图失败') ? text : `截图失败：${text}`;
}

function makePlaceholderDataUrl(doc, width, height, label) {
  const w = Math.max(40, Math.min(2000, Math.round(finite(width, 120)) || 120));
  const h = Math.max(30, Math.min(2000, Math.round(finite(height, 80)) || 80));
  try {
    const canvas = doc.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    ctx.fillStyle = '#eceff3';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(150,162,178,0.55)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    for (let x = -h; x < w + h; x += 18) {
      ctx.moveTo(x, h);
      ctx.lineTo(x + h, 0);
    }
    ctx.stroke();
    ctx.strokeStyle = '#aeb8c4';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, w - 2, h - 2);
    ctx.fillStyle = '#4f5a68';
    const fontSize = Math.max(12, Math.min(20, Math.round(Math.min(w, h) / 3)));
    ctx.font = `${fontSize}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(label || ''), w / 2, h / 2);
    return canvas.toDataURL('image/png');
  } catch {
    return '';
  }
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

function computeClonePath(doc, el, isIgnored) {
  const path = [];
  let node = el;
  while (node && node !== doc.documentElement) {
    const parent = node.parentNode;
    if (!parent || !parent.children) return null;
    const kids = parent.children;
    let index = 0;
    let found = -1;
    for (let i = 0; i < kids.length; i++) {
      const child = kids[i];
      if (child === node) {
        found = index;
        break;
      }
      if (child.tagName === 'SCRIPT') continue;
      if (child.hasAttribute('data-html2canvas-ignore')) continue;
      if (isIgnored(child)) continue;
      index++;
    }
    if (found < 0) return null;
    path.unshift(found);
    node = parent;
  }
  if (node !== doc.documentElement) return null;
  return path;
}

function resolveClonePath(clonedDoc, path) {
  let node = clonedDoc && clonedDoc.documentElement;
  if (!node || !Array.isArray(path)) return null;
  for (const index of path) {
    const kids = node.children;
    if (!kids || index < 0 || index >= kids.length) return null;
    node = kids[index];
  }
  return node;
}

export function buildCaptureOptions(params = {}) {
  const p = params && typeof params === 'object' ? params : {};
  return {
    x: finite(p.x, 0),
    y: finite(p.y, 0),
    width: finite(p.width, 0),
    height: finite(p.height, 0),
    windowWidth: finite(p.windowWidth, 0),
    windowHeight: finite(p.windowHeight, 0),
    scrollX: finite(p.scrollX, 0),
    scrollY: finite(p.scrollY, 0),
    scale: finite(p.scale, 1),
    backgroundColor: typeof p.backgroundColor === 'string' && p.backgroundColor ? p.backgroundColor : '#ffffff',
    logging: false,
    useCORS: true,
    allowTaint: false,
    imageTimeout: CAPTURE_IMAGE_TIMEOUT_MS,
    foreignObjectRendering: p.foreignObjectRendering !== false,
    ignoreElements: p.ignoreElements,
    onclone: p.onclone,
  };
}

export function buildFallbackCaptureOptions(options) {
  if (!options || typeof options !== 'object') return null;
  return { ...options, foreignObjectRendering: false };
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

export function shouldFallbackToCanvasRenderer(renderer, failureKind) {
  if (renderer !== 'foreignObject') return false;
  return failureKind === 'error' || failureKind === 'invalid-canvas' || failureKind === 'encode';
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

export async function captureViewport({ win, doc, viewRect, ignoreRoot, html2canvasImpl = html2canvas, limits = CAPTURE_LIMITS } = {}) {
  if (!win || !doc || !doc.body || !doc.documentElement) throw new Error('截图失败：缺少页面上下文');
  const viewLeft = finite(viewRect && viewRect.left, 0);
  const viewTop = finite(viewRect && viewRect.top, 0);
  const viewWidth = Math.floor(finite(viewRect && viewRect.width, 0));
  const viewHeight = Math.floor(finite(viewRect && viewRect.height, 0));
  if (!(viewWidth > 0) || !(viewHeight > 0)) throw new Error('截图失败：当前视口尺寸无效');
  const effectiveLimits = limits && typeof limits === 'object' ? limits : CAPTURE_LIMITS;
  const scale = computeCaptureScale(viewWidth, viewHeight, finite(win.devicePixelRatio, 1), effectiveLimits);
  const scrollX = finite(win.scrollX, finite(win.pageXOffset, 0));
  const scrollY = finite(win.scrollY, finite(win.pageYOffset, 0));
  const layoutView = { left: viewLeft, top: viewTop, width: viewWidth, height: viewHeight };

  const isIgnored = (el) => {
    if (!ignoreRoot || !el) return false;
    if (el === ignoreRoot) return true;
    return typeof ignoreRoot.contains === 'function' ? ignoreRoot.contains(el) : false;
  };

  const toLayoutRect = (rect) => ({ left: rect.left + scrollX, top: rect.top + scrollY, width: rect.width, height: rect.height });
  const isVisibleInView = (el) => {
    let rect;
    try {
      rect = el.getBoundingClientRect();
    } catch {
      return null;
    }
    if (!rect || rect.width < 1 || rect.height < 1) return null;
    const layoutRect = toLayoutRect(rect);
    if (!rectsIntersect(layoutRect, layoutView)) return null;
    return { rect, layoutRect };
  };

  const counts = new Map();
  const record = (type) => {
    if (!LIMITATION_DETAILS[type]) return;
    counts.set(type, (counts.get(type) || 0) + 1);
  };

  const markedImgs = [];
  const plans = [];

  const all = Array.from(doc.querySelectorAll('img, canvas, video'));
  for (const el of all) {
    if (isIgnored(el)) continue;
    const hit = isVisibleInView(el);
    if (!hit) continue;
    const tag = el.tagName;

    if (tag === 'IMG') {
      let state = '';
      if (!el.complete || el.naturalWidth === 0) {
        state = 'unloaded';
      } else {
        try {
          const probe = doc.createElement('canvas');
          probe.width = 1;
          probe.height = 1;
          const pctx = probe.getContext('2d');
          if (!pctx) throw new Error('no 2d context');
          pctx.drawImage(el, 0, 0, 1, 1);
          pctx.getImageData(0, 0, 1, 1);
        } catch {
          state = 'tainted';
        }
      }
      if (state) {
        el.setAttribute(IMG_STATE_ATTR, state);
        el.setAttribute(IMG_W_ATTR, String(Math.round(hit.rect.width || el.naturalWidth || 120)));
        el.setAttribute(IMG_H_ATTR, String(Math.round(hit.rect.height || el.naturalHeight || 80)));
        markedImgs.push(el);
        record(state === 'unloaded' ? 'image-unloaded' : 'image');
      }
      continue;
    }

    let root = null;
    try {
      root = typeof el.getRootNode === 'function' ? el.getRootNode() : null;
    } catch {
      root = null;
    }
    if (root && root !== doc) continue;
    const path = computeClonePath(doc, el, isIgnored);
    if (!path) continue;
    const cssWidth = Math.max(1, Math.round(hit.rect.width));
    const cssHeight = Math.max(1, Math.round(hit.rect.height));
    const inlineStyle = el.getAttribute('style') || '';
    const className = typeof el.className === 'string' ? el.className : '';

    if (tag === 'CANVAS') {
      let dataUrl = '';
      try {
        dataUrl = el.toDataURL('image/png');
      } catch {
        dataUrl = '';
      }
      const readable = typeof dataUrl === 'string' && dataUrl.startsWith('data:image/');
      if (!readable) {
        dataUrl = '';
        record('canvas');
      }
      plans.push({ kind: 'canvas', path, dataUrl, readable, className, inlineStyle, cssWidth, cssHeight, objectFit: '' });
      continue;
    }

    if (tag === 'VIDEO') {
      let dataUrl = '';
      let readable = false;
      if (el.readyState >= 2 && el.videoWidth > 0 && el.videoHeight > 0) {
        try {
          const probe = doc.createElement('canvas');
          probe.width = 1;
          probe.height = 1;
          const pctx = probe.getContext('2d');
          if (!pctx) throw new Error('no 2d context');
          pctx.drawImage(el, 0, 0, 1, 1);
          pctx.getImageData(0, 0, 1, 1);
          const maxSide = finite(effectiveLimits.maxSide, CAPTURE_LIMITS.maxSide);
          const ratio = Math.min(1, maxSide / Math.max(el.videoWidth, el.videoHeight));
          const frame = doc.createElement('canvas');
          frame.width = Math.max(1, Math.round(el.videoWidth * ratio));
          frame.height = Math.max(1, Math.round(el.videoHeight * ratio));
          const fctx = frame.getContext('2d');
          if (!fctx) throw new Error('no 2d context');
          fctx.drawImage(el, 0, 0, frame.width, frame.height);
          dataUrl = frame.toDataURL('image/png');
          readable = typeof dataUrl === 'string' && dataUrl.startsWith('data:image/');
        } catch {
          readable = false;
          dataUrl = '';
        }
      }
      if (!readable) {
        dataUrl = '';
        record('video');
      }
      let objectFit = 'contain';
      try {
        objectFit = win.getComputedStyle(el).objectFit || 'contain';
      } catch {
        objectFit = 'contain';
      }
      plans.push({ kind: 'video', path, dataUrl, readable, className, inlineStyle, cssWidth, cssHeight, objectFit });
      continue;
    }
  }

  try {
    const placeholderCache = new Map();
    const placeholderFor = (clonedDoc, width, height, label) => {
      const w = Math.max(40, Math.min(2000, Math.round(finite(width, 120))));
      const h = Math.max(30, Math.min(2000, Math.round(finite(height, 80))));
      const key = `${label}|${w}|${h}`;
      if (placeholderCache.has(key)) return placeholderCache.get(key);
      const url = makePlaceholderDataUrl(clonedDoc, w, h, label) || TRANSPARENT_PNG;
      placeholderCache.set(key, url);
      return url;
    };

    const handleClone = (clonedDoc) => {
      if (!clonedDoc) return;
      let imgs = [];
      try {
        imgs = Array.from(clonedDoc.querySelectorAll(`img[${IMG_STATE_ATTR}]`));
      } catch {
        imgs = [];
      }
      for (const img of imgs) {
        try {
          const state = img.getAttribute(IMG_STATE_ATTR);
          const w = parseFloat(img.getAttribute(IMG_W_ATTR)) || img.naturalWidth || 120;
          const h = parseFloat(img.getAttribute(IMG_H_ATTR)) || img.naturalHeight || 80;
          const label = state === 'unloaded' ? '图片未加载' : '图片无法显示';
          const url = placeholderFor(clonedDoc, w, h, label);
          img.removeAttribute('srcset');
          img.removeAttribute('sizes');
          img.setAttribute('src', url);
          img.removeAttribute(IMG_STATE_ATTR);
          img.removeAttribute(IMG_W_ATTR);
          img.removeAttribute(IMG_H_ATTR);
        } catch {
          // keep the original clone for this image
        }
      }

      for (const plan of plans) {
        try {
          const node = resolveClonePath(clonedDoc, plan.path);
          if (!node || !node.parentNode) continue;
          if (node.tagName !== 'IMG' && node.tagName !== 'CANVAS') continue;
          const img = clonedDoc.createElement('img');
          img.setAttribute('alt', '');
          if (plan.className) img.setAttribute('class', plan.className);
          const styleParts = [];
          const inline = String(plan.inlineStyle || '').replace(/;\s*$/, '');
          if (inline) styleParts.push(inline);
          styleParts.push(`width: ${plan.cssWidth}px`);
          styleParts.push(`height: ${plan.cssHeight}px`);
          if (plan.kind === 'video' && plan.objectFit) styleParts.push(`object-fit: ${plan.objectFit}`);
          img.setAttribute('style', `${styleParts.join('; ')};`);
          let url;
          if (plan.readable && plan.dataUrl) {
            url = plan.dataUrl;
          } else {
            const label = plan.kind === 'video' ? '视频画面无法显示' : '画布无法显示';
            url = placeholderFor(clonedDoc, plan.cssWidth, plan.cssHeight, label);
          }
          img.setAttribute('src', url);
          node.parentNode.replaceChild(img, node);
        } catch {
          // leave html2canvas's own clone for this element
        }
      }
    };

    const baseOptions = buildCaptureOptions({
      x: viewLeft,
      y: viewTop,
      width: viewWidth,
      height: viewHeight,
      windowWidth: doc.documentElement.clientWidth || finite(win.innerWidth, viewWidth),
      windowHeight: doc.documentElement.clientHeight || finite(win.innerHeight, viewHeight),
      scrollX,
      scrollY,
      scale,
      backgroundColor: resolveBackgroundColor(win, doc),
      foreignObjectRendering: true,
      ignoreElements: (el) => isIgnored(el),
      onclone: (clonedDoc) => {
        try {
          handleClone(clonedDoc);
        } catch {
          // never let our clone tweaks abort the render
        }
      },
    });
    const fallbackOptions = buildFallbackCaptureOptions(baseOptions);

    const runAttempt = async (options) => {
      let pending;
      try {
        pending = Promise.resolve(html2canvasImpl(doc.body, options));
      } catch (err) {
        const failure = new Error(stripPrefix(err));
        failure.kind = 'error';
        throw failure;
      }
      let canvas;
      try {
        canvas = await withTimeout(pending, CAPTURE_TIMEOUT_MS, CAPTURE_TIMEOUT_MESSAGE);
      } catch (err) {
        const message = stripPrefix(err);
        const failure = new Error(message);
        failure.kind = message.includes('超时') ? 'timeout' : 'error';
        throw failure;
      }
      if (!isValidCaptureCanvas(canvas)) {
        const failure = new Error('截图失败：未生成有效的图像');
        failure.kind = 'invalid-canvas';
        throw failure;
      }
      let dataUrl = '';
      try {
        dataUrl = canvasToPngDataUrl(canvas);
      } catch (err) {
        const failure = new Error(stripPrefix(err));
        failure.kind = 'encode';
        throw failure;
      }
      if (!isValidCaptureDataUrl(dataUrl)) {
        const failure = new Error('截图失败：未生成有效的图像');
        failure.kind = 'encode';
        throw failure;
      }
      return { canvas, dataUrl };
    };

    const attempts = [
      { renderer: 'foreignObject', options: baseOptions },
      { renderer: 'canvas', options: fallbackOptions },
    ];
    let outcome = null;
    let rendererUsed = '';
    let lastError = null;
    for (const attempt of attempts) {
      try {
        outcome = await runAttempt(attempt.options);
        rendererUsed = attempt.renderer;
        break;
      } catch (err) {
        const failure = err instanceof Error ? err : new Error(stripPrefix(err));
        const kind = err && typeof err === 'object' && typeof err.kind === 'string' ? err.kind : 'error';
        lastError = failure;
        if (!attempt.options || !shouldFallbackToCanvasRenderer(attempt.renderer, kind)) throw failure;
        record(CAPTURE_FALLBACK_LIMITATION);
      }
    }
    if (!outcome) throw lastError || new Error('截图失败：未生成有效的图像');

    const limitations = [];
    for (const [type, count] of counts) {
      limitations.push({ type, detail: LIMITATION_DETAILS[type], count });
    }
    return {
      canvas: outcome.canvas,
      dataUrl: outcome.dataUrl,
      renderer: rendererUsed,
      limitations,
      scale,
      viewRect: { left: viewLeft, top: viewTop, width: viewWidth, height: viewHeight },
    };
  } finally {
    for (const img of markedImgs) {
      try {
        img.removeAttribute(IMG_STATE_ATTR);
        img.removeAttribute(IMG_W_ATTR);
        img.removeAttribute(IMG_H_ATTR);
      } catch {
        // ignore cleanup failures
      }
    }
  }
}
