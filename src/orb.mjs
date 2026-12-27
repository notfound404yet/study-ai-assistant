import { setIcon } from 'obsidian';
import {
  DRAG_THRESHOLD,
  ORB_MARGIN,
  ORB_SIZE,
  clampOrbTopLeft,
  isTap,
  snapOrbPosition,
} from './geometry.mjs';
import { createEl } from './dom.mjs';

export class OrbController {
  constructor(plugin, rootEl) {
    this.plugin = plugin;
    this.rootEl = rootEl;
    this.doc = rootEl.ownerDocument;
    this.win = this.doc.defaultView || window;
    this.rect = { left: 0, top: 0, width: ORB_SIZE, height: ORB_SIZE };
    this.dragging = false;
    this.drag = null;
    this.listeners = [];
    this.destroyed = false;

    this.el = createEl(this.doc, 'div', 'saia-orb', {
      role: 'button',
      tabindex: '0',
      'aria-label': 'AI 助手（点击打开，拖动移动）',
      title: 'AI 助手（点击打开，拖动移动）',
    });
    let iconRendered = false;
    try {
      setIcon(this.el, 'sparkles');
      iconRendered = !!this.el.querySelector('svg');
    } catch {
      iconRendered = false;
    }
    if (!iconRendered) {
      this.el.textContent = 'AI';
      this.el.classList.add('is-fallback-icon');
    }
    this.rootEl.appendChild(this.el);

    this._onPointerDown = (e) => this.handlePointerDown(e);
    this._onPointerMove = (e) => this.handlePointerMove(e);
    this._onPointerUp = (e) => this.handlePointerUp(e, false);
    this._onPointerCancel = (e) => this.handlePointerUp(e, true);
    this._onKeyDown = (e) => this.handleKeyDown(e);
    this._onContextMenu = (e) => e.preventDefault();

    this.listen(this.el, 'pointerdown', this._onPointerDown);
    this.listen(this.el, 'pointermove', this._onPointerMove);
    this.listen(this.el, 'pointerup', this._onPointerUp);
    this.listen(this.el, 'pointercancel', this._onPointerCancel);
    this.listen(this.el, 'lostpointercapture', this._onPointerCancel);
    this.listen(this.el, 'keydown', this._onKeyDown);
    this.listen(this.el, 'contextmenu', this._onContextMenu);
  }

  listen(target, type, handler) {
    target.addEventListener(type, handler);
    this.listeners.push([target, type, handler]);
  }

  applyRect(rect) {
    if (this.destroyed || !rect) return;
    const left = Number.isFinite(rect.left) ? rect.left : 0;
    const top = Number.isFinite(rect.top) ? rect.top : 0;
    const width = Number.isFinite(rect.width) && rect.width > 0 ? rect.width : ORB_SIZE;
    const height = Number.isFinite(rect.height) && rect.height > 0 ? rect.height : ORB_SIZE;
    this.rect = { left, top, width, height };
    if (this.dragging) return;
    this.el.style.left = `${left}px`;
    this.el.style.top = `${top}px`;
    this.el.style.width = `${width}px`;
    this.el.style.height = `${height}px`;
  }

  setDragging(value) {
    const next = !!value;
    if (this.dragging === next) return;
    this.dragging = next;
    this.el.classList.toggle('is-dragging', next);
  }

  handlePointerDown(e) {
    if (this.destroyed) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (this.drag) return;
    e.preventDefault();
    this.drag = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startLeft: this.rect.left,
      startTop: this.rect.top,
      moved: false,
      lastLeft: this.rect.left,
      lastTop: this.rect.top,
    };
    try {
      this.el.setPointerCapture(e.pointerId);
    } catch {
      // pointer capture is best-effort
    }
  }

  handlePointerMove(e) {
    const drag = this.drag;
    if (!drag || e.pointerId !== drag.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.moved) {
      if (isTap(dx, dy, DRAG_THRESHOLD)) return;
      drag.moved = true;
      this.setDragging(true);
    }
    e.preventDefault();
    const safeArea = this.plugin.safeArea || this.plugin.getSafeArea?.() || null;
    if (!safeArea) {
      drag.lastLeft = drag.startLeft + dx;
      drag.lastTop = drag.startTop + dy;
    } else {
      const next = clampOrbTopLeft({
        left: drag.startLeft + dx,
        top: drag.startTop + dy,
        safeArea,
        size: ORB_SIZE,
        margin: ORB_MARGIN,
      });
      drag.lastLeft = next.left;
      drag.lastTop = next.top;
    }
    this.el.style.left = `${drag.lastLeft}px`;
    this.el.style.top = `${drag.lastTop}px`;
    this.rect = { left: drag.lastLeft, top: drag.lastTop, width: ORB_SIZE, height: ORB_SIZE };
  }

  handlePointerUp(e, cancelled) {
    const drag = this.drag;
    if (!drag || (e && e.pointerId !== undefined && e.pointerId !== drag.pointerId)) return;
    this.drag = null;
    try {
      if (e && e.pointerId !== undefined && typeof this.el.releasePointerCapture === 'function') {
        this.el.releasePointerCapture(e.pointerId);
      }
    } catch {
      // pointer capture is best-effort
    }
    if (this.destroyed) return;
    if (cancelled) {
      this.setDragging(false);
      return;
    }
    if (!drag.moved) {
      this.plugin.openPanel();
      return;
    }
    this.setDragging(false);
    const safeArea = this.plugin.safeArea || this.plugin.getSafeArea?.() || null;
    if (safeArea) {
      const snap = snapOrbPosition({
        left: drag.lastLeft,
        top: drag.lastTop,
        safeArea,
        size: ORB_SIZE,
        margin: ORB_MARGIN,
      });
      this.plugin.updateOrbSettings(snap);
    }
  }

  handleKeyDown(e) {
    if (this.destroyed) return;
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
      e.preventDefault();
      this.plugin.openPanel();
    }
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    for (const [target, type, handler] of this.listeners) {
      try {
        target.removeEventListener(type, handler);
      } catch {
        // ignore teardown failures
      }
    }
    this.listeners = [];
    this.drag = null;
    this.dragging = false;
    try {
      this.el.remove();
    } catch {
      // ignore teardown failures
    }
  }
}
