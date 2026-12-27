import { Notice } from 'obsidian';
import {
  MIN_SELECTION_SIZE,
  SELECTION_HANDLES,
  clampRectToBounds,
  computeCropRect,
  createDefaultSelection,
  moveRect,
  rectFromPoints,
  resizeRect,
  selectionIsValid,
} from './geometry.mjs';
import { canvasToPngDataUrl, cropCaptureCanvas } from './capture.mjs';
import { createEl, prepareBackdropElement } from './dom.mjs';

export class SelectionOverlay {
  constructor(plugin, rootEl, options) {
    const opts = options || {};
    this.plugin = plugin;
    this.rootEl = rootEl;
    this.doc = rootEl.ownerDocument;
    this.win = this.doc.defaultView || window;
    this.captureCanvas = opts.captureCanvas || null;
    this.dataUrl = typeof opts.dataUrl === 'string' ? opts.dataUrl : '';
    this.backdropImage = opts.backdropImage && opts.backdropImage.nodeType === 1 ? opts.backdropImage : null;
    this.limitations = Array.isArray(opts.limitations) ? opts.limitations : [];
    const vr = opts.viewRect || {};
    this.viewRect = {
      left: Number.isFinite(vr.left) ? vr.left : 0,
      top: Number.isFinite(vr.top) ? vr.top : 0,
      width: Number.isFinite(vr.width) && vr.width > 0 ? vr.width : 0,
      height: Number.isFinite(vr.height) && vr.height > 0 ? vr.height : 0,
    };
    this.bounds = { left: 0, top: 0, width: this.viewRect.width, height: this.viewRect.height };
    this.selection = createDefaultSelection(this.bounds);
    this.drag = null;
    this.done = false;
    this.destroyed = false;
    this.listeners = [];

    if (!this.captureCanvas || this.viewRect.width <= 0 || this.viewRect.height <= 0) {
      throw new Error('框选截图数据无效');
    }

    this.build();
    this._updateSelectionEl();
  }

  listen(target, type, handler, options) {
    target.addEventListener(type, handler, options);
    this.listeners.push([target, type, handler, options]);
  }

  build() {
    const doc = this.doc;
    this.overlayEl = createEl(doc, 'div', 'saia-sel-overlay', {
      role: 'dialog',
      'aria-label': '框选截图',
    });
    this.overlayEl.style.left = `${this.viewRect.left}px`;
    this.overlayEl.style.top = `${this.viewRect.top}px`;
    this.overlayEl.style.width = `${this.viewRect.width}px`;
    this.overlayEl.style.height = `${this.viewRect.height}px`;

    this.backdropEl = prepareBackdropElement(doc, this.backdropImage, this.dataUrl);
    this.overlayEl.appendChild(this.backdropEl);

    this.boxEl = createEl(doc, 'div', 'saia-sel-box');
    for (const handle of SELECTION_HANDLES) {
      const handleEl = createEl(doc, 'div', `saia-sel-handle is-${handle}`, {
        'data-handle': handle,
        'aria-hidden': 'true',
      });
      this.boxEl.appendChild(handleEl);
    }
    this.overlayEl.appendChild(this.boxEl);

    this.toolbarEl = createEl(doc, 'div', 'saia-sel-toolbar');
    this.toolbarEl.appendChild(createEl(doc, 'div', 'saia-sel-hint', {
      text: '拖动框选区域，调整边角后点「截取」。页面渲染截图，与系统截屏可能不同。',
    }));
    const actions = createEl(doc, 'div', 'saia-sel-actions');
    this.cancelBtn = createEl(doc, 'button', 'saia-sel-btn saia-sel-cancel', {
      type: 'button',
      text: '取消',
      'aria-label': '取消框选',
    });
    this.okBtn = createEl(doc, 'button', 'saia-sel-btn saia-sel-ok', {
      type: 'button',
      text: '截取',
      'aria-label': '截取所选区域',
    });
    actions.appendChild(this.cancelBtn);
    actions.appendChild(this.okBtn);
    this.toolbarEl.appendChild(actions);
    this.overlayEl.appendChild(this.toolbarEl);

    this.rootEl.appendChild(this.overlayEl);

    this._onPointerDown = (e) => this.handlePointerDown(e);
    this._onPointerMove = (e) => this.handlePointerMove(e);
    this._onPointerUp = (e) => this.handlePointerUp(e, false);
    this._onPointerCancel = (e) => this.handlePointerUp(e, true);
    this._onKeyDown = (e) => this.handleKeyDown(e);

    this.listen(this.overlayEl, 'pointerdown', this._onPointerDown);
    this.listen(this.win, 'pointermove', this._onPointerMove, true);
    this.listen(this.win, 'pointerup', this._onPointerUp, true);
    this.listen(this.win, 'pointercancel', this._onPointerCancel, true);
    this.listen(this.win, 'keydown', this._onKeyDown, true);
    this.listen(this.cancelBtn, 'click', () => this.plugin.cancelSelection());
    this.listen(this.okBtn, 'click', () => this.confirm());
    this.listen(this.overlayEl, 'contextmenu', (e) => e.preventDefault());
  }

  point(e) {
    const x = (Number.isFinite(e.clientX) ? e.clientX : 0) - this.viewRect.left;
    const y = (Number.isFinite(e.clientY) ? e.clientY : 0) - this.viewRect.top;
    return { x, y };
  }

  clampPoint(p) {
    const x = Math.min(Math.max(p.x, 0), this.bounds.width);
    const y = Math.min(Math.max(p.y, 0), this.bounds.height);
    return { x, y };
  }

  setSelection(rect) {
    this.selection = rect;
    this._updateSelectionEl();
  }

  _updateSelectionEl() {
    if (this.destroyed || !this.boxEl) return;
    const s = this.selection;
    this.boxEl.style.left = `${s.left}px`;
    this.boxEl.style.top = `${s.top}px`;
    this.boxEl.style.width = `${s.width}px`;
    this.boxEl.style.height = `${s.height}px`;
    if (this.okBtn) this.okBtn.disabled = !selectionIsValid(s, MIN_SELECTION_SIZE);
  }

  handlePointerDown(e) {
    if (this.destroyed || this.done || this.drag) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const target = e.target;
    if (target && typeof target.closest === 'function') {
      if (target.closest('.saia-sel-toolbar')) return;
    }
    e.preventDefault();
    const p = this.clampPoint(this.point(e));
    const handleEl = target && typeof target.closest === 'function' ? target.closest('.saia-sel-handle') : null;
    const onBox = target && typeof target.closest === 'function' ? target.closest('.saia-sel-box') : null;
    let mode = 'create';
    let handle = null;
    let origin = null;
    if (handleEl && this.boxEl.contains(handleEl)) {
      mode = 'resize';
      handle = handleEl.getAttribute('data-handle');
    } else if (onBox) {
      mode = 'move';
    } else {
      origin = p;
    }
    this.drag = {
      pointerId: e.pointerId,
      mode,
      handle,
      startX: e.clientX,
      startY: e.clientY,
      startSelection: { ...this.selection },
      origin,
    };
    if (mode === 'create') this.setSelection(rectFromPoints(origin, origin));
    try {
      this.overlayEl.setPointerCapture(e.pointerId);
    } catch {
      // pointer capture is best-effort
    }
  }

  handlePointerMove(e) {
    const drag = this.drag;
    if (!drag || this.destroyed) return;
    if (e.pointerId !== undefined && e.pointerId !== drag.pointerId) return;
    e.preventDefault();
    const dx = (Number.isFinite(e.clientX) ? e.clientX : 0) - drag.startX;
    const dy = (Number.isFinite(e.clientY) ? e.clientY : 0) - drag.startY;
    let next;
    if (drag.mode === 'move') {
      next = moveRect(drag.startSelection, dx, dy, this.bounds);
    } else if (drag.mode === 'resize') {
      next = resizeRect(drag.startSelection, drag.handle, dx, dy, this.bounds, MIN_SELECTION_SIZE);
    } else {
      const p = this.clampPoint(this.point(e));
      next = clampRectToBounds(rectFromPoints(drag.origin, p), this.bounds);
    }
    this.setSelection(next);
  }

  handlePointerUp(e, cancelled) {
    const drag = this.drag;
    if (!drag || this.destroyed) return;
    if (e && e.pointerId !== undefined && e.pointerId !== drag.pointerId) return;
    this.drag = null;
    try {
      if (e && e.pointerId !== undefined && typeof this.overlayEl.releasePointerCapture === 'function') {
        this.overlayEl.releasePointerCapture(e.pointerId);
      }
    } catch {
      // pointer capture is best-effort
    }
    if (cancelled) {
      this.setSelection(drag.startSelection);
      return;
    }
    if (drag.mode === 'create' && !selectionIsValid(this.selection, MIN_SELECTION_SIZE)) {
      this.setSelection(drag.startSelection);
    }
  }

  handleKeyDown(e) {
    if (this.destroyed || this.done) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.plugin.cancelSelection();
      return;
    }
    if (e.key === 'Enter') {
      const target = e.target;
      const tag = target && target.tagName ? String(target.tagName).toUpperCase() : '';
      if (tag === 'BUTTON') return;
      e.preventDefault();
      e.stopPropagation();
      this.confirm();
      return;
    }
    e.stopPropagation();
  }

  confirm() {
    if (this.destroyed || this.done) return;
    if (!selectionIsValid(this.selection, MIN_SELECTION_SIZE)) return;
    this.done = true;
    try {
      const crop = computeCropRect(
        this.selection,
        { left: 0, top: 0, width: this.viewRect.width, height: this.viewRect.height },
        { width: this.captureCanvas.width, height: this.captureCanvas.height },
      );
      const cropped = cropCaptureCanvas(this.captureCanvas, crop);
      const dataUrl = canvasToPngDataUrl(cropped);
      this.plugin.finishSelectionCapture({
        dataUrl,
        width: cropped.width,
        height: cropped.height,
        limitations: this.limitations,
      });
    } catch {
      this.plugin.cancelSelection();
      new Notice('裁剪截图失败，请重试');
    }
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.drag = null;
    for (const [target, type, handler, options] of this.listeners) {
      try {
        target.removeEventListener(type, handler, options);
      } catch {
        // ignore teardown failures
      }
    }
    this.listeners = [];
    try {
      this.overlayEl.remove();
    } catch {
      // ignore teardown failures
    }
  }
}
