import { MarkdownRenderer, Platform, setIcon } from 'obsidian';
import { MAX_INPUT_CHARS, canSend, sanitizeModelMarkdown } from './chat.mjs';
import { copyText, createEl } from './dom.mjs';
import {
  SWIPE_ZONE_WIDTH,
  clampSwipeShift,
  hasOutwardIntent,
  isCollapseSwipe,
  isInSwipeZone,
  isVerticalIntent,
  normalizeSide,
} from './swipe.mjs';

const SWIPE_INTERACTIVE_SELECTOR = 'textarea, input, select, button, a, label, [contenteditable=""], [contenteditable="true"], [role="button"]';

function setButtonIcon(btn, iconId, fallbackText, cls) {
  let ok = false;
  try {
    setIcon(btn, iconId);
    ok = !!btn.querySelector('svg');
  } catch {
    ok = false;
  }
  if (!ok) {
    btn.textContent = '';
    const span = createEl(btn.ownerDocument, 'span', cls || 'saia-btn-fallback', { text: fallbackText });
    btn.appendChild(span);
  }
}

export class ChatPanel {
  constructor(plugin, rootEl) {
    this.plugin = plugin;
    this.rootEl = rootEl;
    this.doc = rootEl.ownerDocument;
    this.win = this.doc.defaultView || window;
    this.isOpen = false;
    this.destroyed = false;
    this.messageEls = new Map();
    this.listeners = [];
    this.timers = new Set();
    this.mdSeq = 0;
    this.swipe = null;
    this.headerEl = null;

    this.build();
    this.render();
  }

  listen(target, type, handler, options) {
    target.addEventListener(type, handler, options);
    this.listeners.push([target, type, handler, options]);
  }

  later(fn, delay) {
    const id = setTimeout(() => {
      this.timers.delete(id);
      if (!this.destroyed) fn();
    }, delay);
    this.timers.add(id);
    return id;
  }

  build() {
    const doc = this.doc;
    this.panelEl = createEl(doc, 'div', 'saia-panel', {
      role: 'dialog',
      'aria-label': 'AI 助手',
    });
    this.panelEl.hidden = true;

    const header = createEl(doc, 'div', 'saia-panel-header');
    header.appendChild(createEl(doc, 'div', 'saia-panel-title', { text: 'AI 助手' }));
    const actions = createEl(doc, 'div', 'saia-panel-actions');

    this.newBtn = createEl(doc, 'button', 'saia-icon-btn saia-btn-new', {
      type: 'button',
      'aria-label': '新对话',
      title: '新对话',
    });
    setButtonIcon(this.newBtn, 'plus', '新');
    this.settingsBtn = createEl(doc, 'button', 'saia-icon-btn saia-btn-settings', {
      type: 'button',
      'aria-label': '设置',
      title: '设置',
    });
    setButtonIcon(this.settingsBtn, 'settings', '设');
    this.minimizeBtn = createEl(doc, 'button', 'saia-icon-btn saia-btn-minimize', {
      type: 'button',
      'aria-label': '缩小面板',
      title: '缩小面板',
    });
    setButtonIcon(this.minimizeBtn, 'chevron-down', '缩');

    actions.appendChild(this.newBtn);
    actions.appendChild(this.settingsBtn);
    actions.appendChild(this.minimizeBtn);
    header.appendChild(actions);
    this.headerEl = header;

    this.messagesEl = createEl(doc, 'div', 'saia-messages', { role: 'log', 'aria-live': 'polite' });
    this.emptyEl = createEl(doc, 'div', 'saia-empty', {
      text: '有什么可以帮你？可以输入问题，或截取当前页面一起提问。',
    });
    this.messagesEl.appendChild(this.emptyEl);

    this.warningEl = createEl(doc, 'div', 'saia-warning', { role: 'status' });
    this.warningEl.hidden = true;
    this.warningTextEl = createEl(doc, 'span', 'saia-warning-text');
    this.warningEl.appendChild(this.warningTextEl);

    this.errorEl = createEl(doc, 'div', 'saia-error', { role: 'alert' });
    this.errorEl.hidden = true;
    this.errorTextEl = createEl(doc, 'span', 'saia-error-text');
    this.retryBtn = createEl(doc, 'button', 'saia-retry-btn', {
      type: 'button',
      text: '重试',
      'aria-label': '重试发送',
      title: '重试发送',
    });
    this.retryBtn.hidden = true;
    this.errorEl.appendChild(this.errorTextEl);
    this.errorEl.appendChild(this.retryBtn);

    this.attachEl = createEl(doc, 'div', 'saia-attach');
    this.attachEl.hidden = true;
    this.attachThumb = createEl(doc, 'img', 'saia-attach-thumb', { alt: '待发送截图' });
    this.attachInfoEl = createEl(doc, 'div', 'saia-attach-info');
    this.attachLabelEl = createEl(doc, 'span', 'saia-attach-label');
    this.attachInfoEl.appendChild(this.attachLabelEl);
    this.attachRemoveBtn = createEl(doc, 'button', 'saia-attach-remove', {
      type: 'button',
      text: '移除',
      'aria-label': '移除待发送截图',
      title: '移除待发送截图',
    });
    this.attachEl.appendChild(this.attachThumb);
    this.attachEl.appendChild(this.attachInfoEl);
    this.attachEl.appendChild(this.attachRemoveBtn);

    const composer = createEl(doc, 'div', 'saia-composer');
    this.inputEl = createEl(doc, 'textarea', 'saia-input', {
      rows: '1',
      placeholder: '输入问题…',
      'aria-label': '输入消息',
    });
    this.inputHintEl = createEl(doc, 'div', 'saia-input-hint', {
      text: `内容过长（最多 ${MAX_INPUT_CHARS} 字符）`,
    });
    this.inputHintEl.hidden = true;
    const bar = createEl(doc, 'div', 'saia-composer-bar');
    this.toolsEl = createEl(doc, 'div', 'saia-composer-tools');

    this.fullBtn = createEl(doc, 'button', 'saia-tool-btn saia-btn-full', {
      type: 'button',
      'aria-label': '全屏截图',
      title: '截取当前页面并添加到对话',
    });
    const fullIcon = createEl(doc, 'span', 'saia-tool-icon');
    try {
      setIcon(fullIcon, 'camera');
    } catch {
      // icon optional
    }
    if (!fullIcon.querySelector('svg')) fullIcon.remove();
    else this.fullBtn.appendChild(fullIcon);
    this.fullBtn.appendChild(createEl(doc, 'span', 'saia-tool-label', { text: '全屏截图' }));

    this.regionBtn = createEl(doc, 'button', 'saia-tool-btn saia-btn-region', {
      type: 'button',
      'aria-label': '框选截图',
      title: '框选当前页面的一个区域并添加到对话',
    });
    const regionIcon = createEl(doc, 'span', 'saia-tool-icon');
    try {
      setIcon(regionIcon, 'crop');
    } catch {
      // icon optional
    }
    if (!regionIcon.querySelector('svg')) regionIcon.remove();
    else this.regionBtn.appendChild(regionIcon);
    this.regionBtn.appendChild(createEl(doc, 'span', 'saia-tool-label', { text: '框选截图' }));

    this.toolsEl.appendChild(this.fullBtn);
    this.toolsEl.appendChild(this.regionBtn);

    this.sendBtn = createEl(doc, 'button', 'saia-send-btn', {
      type: 'button',
      text: '发送',
      'aria-label': '发送',
      title: '发送（Ctrl/⌘ + Enter）',
    });
    bar.appendChild(this.toolsEl);
    bar.appendChild(this.sendBtn);
    composer.appendChild(this.inputEl);
    composer.appendChild(this.inputHintEl);
    composer.appendChild(bar);

    this.panelEl.appendChild(this.headerEl);
    this.panelEl.appendChild(composer);
    this.panelEl.appendChild(this.attachEl);
    this.panelEl.appendChild(this.warningEl);
    this.panelEl.appendChild(this.errorEl);
    this.panelEl.appendChild(this.messagesEl);

    this.swipeGripEl = createEl(doc, 'div', 'saia-swipe-grip', { 'aria-hidden': 'true' });
    this.panelEl.appendChild(this.swipeGripEl);

    this.rootEl.appendChild(this.panelEl);

    this.listen(this.newBtn, 'click', () => this.plugin.clearConversation());
    this.listen(this.settingsBtn, 'click', () => this.plugin.openSettingsModal());
    this.listen(this.minimizeBtn, 'click', () => this.plugin.closePanel());
    this.listen(this.retryBtn, 'click', () => {
      void this.plugin.sendCurrentDraft();
    });
    this.listen(this.attachRemoveBtn, 'click', () => this.plugin.clearPendingAttachment());
    this.listen(this.fullBtn, 'click', () => {
      void this.plugin.captureFullscreenAndAttach();
    });
    this.listen(this.regionBtn, 'click', () => {
      void this.plugin.startSelectionCapture();
    });
    this.listen(this.sendBtn, 'click', () => {
      void this.plugin.sendCurrentDraft();
    });
    this.listen(this.inputEl, 'input', () => {
      this.plugin.draft = this.inputEl.value;
      this.autoGrow();
      this.syncControls();
    });
    this.listen(this.inputEl, 'keydown', (e) => this.handleInputKeyDown(e));

    this.listen(this.panelEl, 'pointerdown', (e) => this.handleSwipeStart(e));
    this.listen(this.win, 'pointermove', (e) => this.handleSwipeMove(e), { passive: false });
    this.listen(this.win, 'pointerup', (e) => this.handleSwipeEnd(e, false));
    this.listen(this.win, 'pointercancel', (e) => this.handleSwipeEnd(e, true));
  }

  getPanelSide() {
    const plugin = this.plugin;
    const side = plugin
      ? plugin.panelSide || (plugin.settings && plugin.settings.orb && plugin.settings.orb.side)
      : null;
    return normalizeSide(side);
  }

  syncSideClass(side) {
    if (!this.panelEl) return;
    const resolved = normalizeSide(side || this.getPanelSide());
    this.panelEl.classList.toggle('is-side-left', resolved === 'left');
    this.panelEl.classList.toggle('is-side-right', resolved === 'right');
  }

  handleSwipeStart(e) {
    if (this.destroyed || !this.isOpen || this.swipe || !e) return;
    if (e.isPrimary === false) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const target = e.target;
    if (target && typeof target.closest === 'function' && target.closest(SWIPE_INTERACTIVE_SELECTOR)) return;
    const rect = this.panelEl.getBoundingClientRect();
    if (!(rect.width > 0)) return;
    const localX = e.clientX - rect.left;
    const localY = e.clientY - rect.top;
    if (this.headerEl) {
      const headerBottom = this.headerEl.getBoundingClientRect().bottom - rect.top;
      if (localY < headerBottom) return;
    }
    if (localY > rect.height) return;
    const side = this.getPanelSide();
    if (!isInSwipeZone(side, localX, rect.width, SWIPE_ZONE_WIDTH)) return;
    this.swipe = {
      id: e.pointerId,
      side,
      startX: e.clientX,
      startY: e.clientY,
      dx: 0,
      dy: 0,
      captured: false,
    };
  }

  handleSwipeMove(e) {
    const s = this.swipe;
    if (!s || !e || e.pointerId !== s.id) return;
    const dx = e.clientX - s.startX;
    const dy = e.clientY - s.startY;
    s.dx = dx;
    s.dy = dy;
    if (!s.captured) {
      if (isVerticalIntent(dx, dy)) {
        this.cancelSwipe();
        return;
      }
      if (!hasOutwardIntent(s.side, dx, dy)) return;
      s.captured = true;
      try {
        this.panelEl.setPointerCapture(e.pointerId);
      } catch {
        // pointer capture is best-effort
      }
      this.panelEl.classList.add('is-swiping');
    }
    if (e.cancelable) e.preventDefault();
    const shift = clampSwipeShift(s.side, dx);
    this.panelEl.style.transform = shift ? `translateX(${shift}px)` : '';
  }

  handleSwipeEnd(e, cancelled) {
    const s = this.swipe;
    if (!s || !e || e.pointerId !== s.id) return;
    const dx = Number.isFinite(e.clientX) ? e.clientX - s.startX : s.dx;
    const dy = Number.isFinite(e.clientY) ? e.clientY - s.startY : s.dy;
    s.dx = dx;
    s.dy = dy;
    const shouldClose = !cancelled && isCollapseSwipe(s.side, dx, dy);
    this.cancelSwipe();
    if (!shouldClose || this.destroyed) return;
    if (this.plugin && typeof this.plugin.closePanel === 'function') this.plugin.closePanel();
  }

  cancelSwipe() {
    const s = this.swipe;
    this.swipe = null;
    if (!this.panelEl) return;
    if (s && s.captured) {
      try {
        if (typeof this.panelEl.hasPointerCapture === 'function' && this.panelEl.hasPointerCapture(s.id)) {
          this.panelEl.releasePointerCapture(s.id);
        }
      } catch {
        // pointer capture release is best-effort
      }
    }
    this.panelEl.classList.remove('is-swiping');
    this.panelEl.style.transform = '';
  }

  handleInputKeyDown(e) {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key !== 'Enter') return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod) {
      e.preventDefault();
      void this.plugin.sendCurrentDraft();
      return;
    }
    if (Platform.isMobile || Platform.isMobileApp === true) return;
    if (e.shiftKey || e.altKey) return;
    e.preventDefault();
    void this.plugin.sendCurrentDraft();
  }

  autoGrow() {
    const el = this.inputEl;
    if (!el) return;
    el.style.height = 'auto';
    const height = Math.min(160, Math.max(44, el.scrollHeight || 44));
    el.style.height = `${height}px`;
  }

  open() {
    if (this.destroyed) return;
    this.isOpen = true;
    this.cancelSwipe();
    this.syncSideClass();
    this.panelEl.hidden = false;
    this.render();
    this.scrollToBottom();
  }

  close() {
    if (this.destroyed) return;
    this.isOpen = false;
    this.cancelSwipe();
    this.panelEl.hidden = true;
  }

  applyLayout(rect) {
    if (this.destroyed || !this.panelEl || !rect) return;
    this.syncSideClass(rect.side);
    const left = Number.isFinite(rect.left) ? rect.left : 0;
    const top = Number.isFinite(rect.top) ? rect.top : 0;
    const width = Number.isFinite(rect.width) ? rect.width : 0;
    const height = Number.isFinite(rect.height) ? rect.height : 0;
    this.panelEl.style.left = `${left}px`;
    this.panelEl.style.top = `${top}px`;
    this.panelEl.style.width = `${width}px`;
    this.panelEl.style.height = `${height}px`;
  }

  applySettings() {
    if (this.destroyed) return;
    this.syncControls();
  }

  render() {
    if (this.destroyed) return;
    this.syncMessages();
    this.syncAttachment();
    this.renderStatus();
    this.syncControls();
  }

  syncMessages() {
    const list = Array.isArray(this.plugin.messages) ? this.plugin.messages : [];
    const seen = new Set();
    for (const message of list) {
      if (!message || typeof message !== 'object' || message.id === undefined || message.id === null) continue;
      const id = String(message.id);
      if (seen.has(id)) continue;
      seen.add(id);
      if (!this.messageEls.has(id)) {
        const el = this.createMessageEl(message);
        this.messageEls.set(id, el);
        this.messagesEl.appendChild(el);
      }
    }
    for (const [id, el] of Array.from(this.messageEls.entries())) {
      if (seen.has(id)) continue;
      el.remove();
      this.messageEls.delete(id);
    }
    this.emptyEl.hidden = list.length > 0;
  }

  createMessageEl(message) {
    const doc = this.doc;
    const isUser = message.role === 'user';
    const text = typeof message.text === 'string' ? message.text : String(message.text == null ? '' : message.text);
    const row = createEl(doc, 'div', `saia-msg ${isUser ? 'is-user' : 'is-assistant'}`);
    const bubble = createEl(doc, 'div', 'saia-bubble');
    row.appendChild(bubble);

    if (isUser) {
      bubble.textContent = text;
      return row;
    }

    const body = createEl(doc, 'div', 'saia-md');
    bubble.appendChild(body);
    void this.renderMarkdown(text, body);

    const actions = createEl(doc, 'div', 'saia-msg-actions');
    const copyBtn = createEl(doc, 'button', 'saia-copy-btn', {
      type: 'button',
      text: '复制',
      'aria-label': '复制回复',
      title: '复制回复',
    });
    this.listen(copyBtn, 'click', () => {
      void this.handleCopy(copyBtn, text);
    });
    actions.appendChild(copyBtn);
    bubble.appendChild(actions);
    return row;
  }

  async renderMarkdown(text, body) {
    const token = String(++this.mdSeq);
    body.setAttribute('data-saia-md-token', token);
    const fallback = () => {
      if (this.destroyed || body.getAttribute('data-saia-md-token') !== token) return;
      body.textContent = text;
      body.classList.add('is-plain');
    };
    try {
      const md = sanitizeModelMarkdown(text);
      if (!md) {
        fallback();
        return;
      }
      await MarkdownRenderer.render(this.plugin.app, md, body, '', this.plugin);
      if (this.destroyed || body.getAttribute('data-saia-md-token') !== token) return;
      if (!body.childNodes || body.childNodes.length === 0) fallback();
    } catch {
      fallback();
    }
  }

  async handleCopy(btn, text) {
    if (this.destroyed) return;
    const ok = await copyText(this.win, text);
    if (this.destroyed || !btn) return;
    btn.textContent = ok ? '已复制' : '复制失败';
    btn.classList.toggle('is-copied', ok);
    btn.classList.toggle('is-copy-failed', !ok);
    this.later(() => {
      if (this.destroyed) return;
      btn.textContent = '复制';
      btn.classList.remove('is-copied', 'is-copy-failed');
    }, 1500);
  }

  syncAttachment() {
    const att = this.plugin.pendingAttachment;
    const valid = !!(att && typeof att === 'object' && typeof att.dataUrl === 'string' && att.dataUrl);
    this.attachEl.hidden = !valid;
    if (!valid) {
      this.attachThumb.removeAttribute('src');
      this.attachLabelEl.textContent = '';
      return;
    }
    if (this.attachThumb.getAttribute('src') !== att.dataUrl) this.attachThumb.setAttribute('src', att.dataUrl);
    const width = Number.isFinite(att.width) ? att.width : 0;
    const height = Number.isFinite(att.height) ? att.height : 0;
    const label = typeof att.label === 'string' && att.label ? att.label : '截图';
    this.attachLabelEl.textContent = `${label} · ${width}×${height}`;
  }

  renderStatus() {
    const warning = typeof this.plugin.warning === 'string' ? this.plugin.warning.trim() : '';
    this.warningEl.hidden = !warning;
    this.warningTextEl.textContent = warning;

    const err = this.plugin.error;
    let text = '';
    let retry = false;
    if (typeof err === 'string') {
      text = err;
    } else if (err && typeof err === 'object') {
      text = typeof err.text === 'string' ? err.text : '';
      retry = !!err.retry;
    }
    text = text.trim();
    this.errorEl.hidden = !text;
    this.errorTextEl.textContent = text;
    this.retryBtn.hidden = !(text && retry);
  }

  setError(message) {
    if (this.destroyed) return;
    if (!message) {
      this.plugin.error = null;
    } else if (typeof message === 'string') {
      this.plugin.error = { text: message, retry: false };
    } else if (typeof message === 'object' && typeof message.text === 'string' && message.text) {
      this.plugin.error = { text: message.text, retry: !!message.retry };
    } else {
      this.plugin.error = null;
    }
    this.renderStatus();
  }

  setWarning(message) {
    if (this.destroyed) return;
    this.plugin.warning = typeof message === 'string' && message.trim() ? message.trim() : null;
    this.renderStatus();
  }

  syncControls() {
    if (this.destroyed) return;
    const busy = !!this.plugin.sending;
    const draft = typeof this.plugin.draft === 'string' ? this.plugin.draft : '';
    const state = canSend({
      text: draft,
      hasAttachment: !!this.plugin.pendingAttachment,
      isSending: busy,
    });
    this.sendBtn.disabled = !state.ok;
    this.sendBtn.textContent = busy ? '发送中…' : '发送';
    this.sendBtn.classList.toggle('is-sending', busy);
    this.sendBtn.setAttribute('aria-label', busy ? '正在发送' : '发送');
    this.newBtn.disabled = busy;
    this.fullBtn.disabled = busy;
    this.regionBtn.disabled = busy;
    this.attachRemoveBtn.disabled = busy;

    const showFull = !!(this.plugin.settings && this.plugin.settings.showFullscreenButton);
    const showRegion = !!(this.plugin.settings && this.plugin.settings.showRegionButton);
    this.toolsEl.hidden = !showFull && !showRegion;
    this.fullBtn.hidden = !showFull;
    this.regionBtn.hidden = !showRegion;

    const overLimit = draft.length > MAX_INPUT_CHARS;
    this.inputHintEl.hidden = !overLimit;
    this.inputEl.classList.toggle('is-over-limit', overLimit);
  }

  updateSending(value) {
    if (this.destroyed) return;
    this.plugin.sending = !!value;
    this.syncControls();
  }

  focusInput() {
    if (this.destroyed || !this.inputEl) return;
    if (Platform.isMobile || Platform.isMobileApp === true) return;
    try {
      this.inputEl.focus({ preventScroll: true });
    } catch {
      try {
        this.inputEl.focus();
      } catch {
        // focus is best-effort
      }
    }
  }

  scrollToBottom() {
    if (this.destroyed || !this.messagesEl) return;
    try {
      this.messagesEl.scrollTop = this.messagesEl.scrollHeight;
    } catch {
      // ignore scroll failures
    }
  }

  clearInput() {
    if (this.destroyed || !this.inputEl) return;
    this.inputEl.value = '';
    this.plugin.draft = '';
    this.autoGrow();
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.swipe = null;
    for (const id of this.timers) clearTimeout(id);
    this.timers.clear();
    for (const [target, type, handler, options] of this.listeners) {
      try {
        target.removeEventListener(type, handler, options);
      } catch {
        // ignore teardown failures
      }
    }
    this.listeners = [];
    this.messageEls.clear();
    try {
      this.panelEl.remove();
    } catch {
      // ignore teardown failures
    }
  }
}
