import { rectsIntersect } from './geometry.mjs';

const OCCLUDER_SELECTORS = [
  '.workspace-drawer.mod-left.is-open',
  '.workspace-drawer.mod-right.is-open',
  '.workspace-sidedock.mod-left-split',
  '.workspace-sidedock.mod-right-split',
  '.workspace-split.mod-left-split',
  '.workspace-split.mod-right-split',
  '.workspace-ribbon.mod-left',
  '.workspace-ribbon.mod-right',
];

function toFinite(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function createEl(doc, tag, className, attrs) {
  const el = doc.createElement(tag);
  if (className) el.className = className;
  if (attrs && typeof attrs === 'object') {
    for (const key of Object.keys(attrs)) {
      const value = attrs[key];
      if (value === undefined || value === null) continue;
      if (key === 'text') el.textContent = String(value);
      else if (key === 'style' && typeof value === 'object') Object.assign(el.style, value);
      else el.setAttribute(key, String(value));
    }
  }
  return el;
}

export function waitPaint(win, frames = 2) {
  const count = Math.max(1, Math.floor(toFinite(frames, 2)));
  return new Promise((resolve) => {
    const raf = win && typeof win.requestAnimationFrame === 'function' ? win.requestAnimationFrame.bind(win) : null;
    if (!raf) {
      setTimeout(resolve, 0);
      return;
    }
    let left = count;
    const step = () => {
      left -= 1;
      if (left <= 0) resolve();
      else raf(step);
    };
    raf(step);
  });
}

export const BACKDROP_DECODE_TIMEOUT_MS = 5000;
const BACKDROP_LOAD_ERROR = '截图失败：未能加载截图预览，请重试';

export function loadBackdropImage(dataUrl, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const src = typeof dataUrl === 'string' ? dataUrl : '';
  const fail = () => Promise.reject(new Error(BACKDROP_LOAD_ERROR));
  if (!src) return fail();
  const ImageImpl = typeof opts.ImageImpl === 'function'
    ? opts.ImageImpl
    : (typeof Image !== 'undefined' ? Image : null);
  if (typeof ImageImpl !== 'function') return fail();
  const timeoutMs = Math.max(1, toFinite(opts.timeoutMs, BACKDROP_DECODE_TIMEOUT_MS));
  return new Promise((resolve, reject) => {
    let img;
    try {
      img = new ImageImpl();
    } catch {
      reject(new Error(BACKDROP_LOAD_ERROR));
      return;
    }
    let settled = false;
    let timer = null;
    const cleanup = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      try {
        img.onload = null;
        img.onerror = null;
      } catch {
        // ignore cleanup failures on exotic image objects
      }
    };
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (!ok) {
        reject(new Error(BACKDROP_LOAD_ERROR));
        return;
      }
      const width = toFinite(img.naturalWidth, 0) || toFinite(img.width, 0);
      const height = toFinite(img.naturalHeight, 0) || toFinite(img.height, 0);
      if (!(width > 0) || !(height > 0)) {
        reject(new Error(BACKDROP_LOAD_ERROR));
        return;
      }
      resolve({ img, width, height });
    };
    img.onload = () => finish(true);
    img.onerror = () => finish(false);
    timer = setTimeout(() => finish(false), timeoutMs);
    try {
      img.src = src;
    } catch {
      finish(false);
      return;
    }
    if (typeof img.decode === 'function') {
      try {
        Promise.resolve(img.decode()).then(() => finish(true), () => finish(false));
      } catch {
        finish(false);
      }
    } else if (img.complete === true) {
      finish(true);
    }
  });
}

export function prepareBackdropElement(doc, preloaded, dataUrl) {
  if (preloaded && preloaded.nodeType === 1) {
    if (preloaded.classList && typeof preloaded.classList.add === 'function') {
      preloaded.classList.add('saia-sel-backdrop');
    } else if (typeof preloaded.className === 'string') {
      preloaded.className = `${preloaded.className} saia-sel-backdrop`.trim();
    }
    if (typeof preloaded.setAttribute === 'function') {
      preloaded.setAttribute('alt', '');
      preloaded.setAttribute('draggable', 'false');
      preloaded.setAttribute('aria-hidden', 'true');
    }
    return preloaded;
  }
  const el = createEl(doc, 'img', 'saia-sel-backdrop', { alt: '', draggable: 'false', src: dataUrl });
  if (typeof el.setAttribute === 'function') el.setAttribute('aria-hidden', 'true');
  return el;
}

export function getVisualViewportRect(win) {
  const vv = win && win.visualViewport;
  if (vv && typeof vv.width === 'number' && vv.width > 0 && typeof vv.height === 'number' && vv.height > 0) {
    return {
      left: toFinite(vv.offsetLeft, 0),
      top: toFinite(vv.offsetTop, 0),
      width: vv.width,
      height: vv.height,
    };
  }
  return {
    left: 0,
    top: 0,
    width: Math.max(0, toFinite(win && win.innerWidth, 0)),
    height: Math.max(0, toFinite(win && win.innerHeight, 0)),
  };
}

export function measureOccluders(doc, viewRect) {
  const view = viewRect || {};
  const viewLeft = toFinite(view.left, 0);
  const viewTop = toFinite(view.top, 0);
  const viewWidth = Math.max(0, toFinite(view.width, 0));
  const viewHeight = Math.max(0, toFinite(view.height, 0));
  if (!doc || viewWidth <= 0 || viewHeight <= 0) return [];
  const win = doc.defaultView;
  if (!win || typeof win.getComputedStyle !== 'function') return [];
  const viewRight = viewLeft + viewWidth;
  const viewBottom = viewTop + viewHeight;
  const found = new Map();
  const seen = new Set();

  for (const selector of OCCLUDER_SELECTORS) {
    let list;
    try {
      list = doc.querySelectorAll(selector);
    } catch {
      continue;
    }
    for (const el of list) {
      if (seen.has(el)) continue;
      seen.add(el);
      if (el.closest && el.closest('.saia-root')) continue;
      let cs;
      try {
        cs = win.getComputedStyle(el);
      } catch {
        continue;
      }
      if (!cs || cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) continue;
      if (el.classList && el.classList.contains('is-collapsed')) continue;
      // Skip drawers that are slid off-screen but still match a selector.
      if (el.classList && el.classList.contains('workspace-drawer') && !el.classList.contains('is-open')) continue;
      let rect;
      try {
        rect = el.getBoundingClientRect();
      } catch {
        continue;
      }
      if (!rect || rect.width < 1 || rect.height < 1) continue;
      if (rect.bottom <= viewTop + 1 || rect.top >= viewBottom - 1) continue;
      if (rect.left <= viewLeft + 8 && rect.right > viewLeft + 40 && rect.right < viewRight - 1) {
        const edge = rect.right;
        const current = found.get('left');
        if (current === undefined || edge > current) found.set('left', edge);
      } else if (rect.right >= viewRight - 8 && rect.left < viewRight - 40 && rect.left > viewLeft + 1) {
        const edge = rect.left;
        const current = found.get('right');
        if (current === undefined || edge < current) found.set('right', edge);
      }
    }
  }

  const out = [];
  for (const [side, edge] of found) out.push({ side, edge });
  return out;
}

export function measureActiveDocRect(app, viewRect) {
  const view = viewRect || {};
  const viewLeft = toFinite(view.left, 0);
  const viewTop = toFinite(view.top, 0);
  const viewWidth = Math.max(0, toFinite(view.width, 0));
  const viewHeight = Math.max(0, toFinite(view.height, 0));
  if (viewWidth <= 0 || viewHeight <= 0) return null;
  const ws = app && app.workspace;
  if (!ws) return null;
  let leaf = null;
  try {
    leaf = typeof ws.getMostRecentLeaf === 'function' ? ws.getMostRecentLeaf() : null;
  } catch {
    leaf = null;
  }
  if (!leaf) leaf = ws.activeLeaf || null;
  const leafView = leaf && leaf.view;
  if (!leafView || typeof leafView.getViewType !== 'function' || leafView.getViewType() !== 'markdown') return null;
  const container = leafView.containerEl || leafView.contentEl;
  if (!container || typeof container.querySelector !== 'function') return null;
  const el = container.querySelector('.markdown-preview-sizer')
    || container.querySelector('.markdown-preview-view')
    || container.querySelector('.markdown-source-view')
    || leafView.contentEl
    || container;
  let rect;
  try {
    rect = el.getBoundingClientRect();
  } catch {
    return null;
  }
  if (!rect || !(rect.width > 0) || !(rect.height > 0)) return null;
  // getBoundingClientRect and visualViewport offsetLeft/Top share the same client coordinate space.
  const docRect = { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
  if (!rectsIntersect(docRect, { left: viewLeft, top: viewTop, width: viewWidth, height: viewHeight })) return null;
  return docRect;
}

export async function copyText(win, text) {
  const value = typeof text === 'string' ? text : String(text == null ? '' : text);
  try {
    const clipboard = win && win.navigator && win.navigator.clipboard;
    if (clipboard && typeof clipboard.writeText === 'function') {
      await clipboard.writeText(value);
      return true;
    }
  } catch {
    // fall through to the execCommand path
  }
  try {
    const doc = win && win.document;
    if (!doc || !doc.body) return false;
    const ta = doc.createElement('textarea');
    ta.value = value;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '0';
    ta.style.left = '0';
    ta.style.width = '1px';
    ta.style.height = '1px';
    ta.style.opacity = '0';
    ta.style.pointerEvents = 'none';
    doc.body.appendChild(ta);
    try {
      if (typeof ta.focus === 'function') ta.focus({ preventScroll: true });
      if (typeof ta.select === 'function') ta.select();
      if (typeof ta.setSelectionRange === 'function') ta.setSelectionRange(0, value.length);
      const ok = typeof doc.execCommand === 'function' ? doc.execCommand('copy') : false;
      return ok === true;
    } finally {
      ta.remove();
    }
  } catch {
    return false;
  }
}
