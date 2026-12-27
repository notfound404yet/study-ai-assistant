import { Notice, Plugin, requestUrl } from 'obsidian';
import {
  SECRET_ID,
  normalizeSettings,
  redactText,
  sanitizeErrorForLog,
  serializeSettings,
  validateRequestConfig,
} from './config.mjs';
import {
  MAX_INPUT_CHARS,
  REQUEST_TIMEOUT_MS,
  buildAuthHeaders,
  buildChatPayload,
  canSend,
  describeHttpError,
  isImageDataUrl,
  parseChatResponse,
  withTimeout,
} from './chat.mjs';
import {
  CAPTURE_LIMITS,
  ORB_MARGIN,
  ORB_SIZE,
  computeOrbRect,
  computePanelLayout,
  computeSafeArea,
  normalizeCaptureQuality,
} from './geometry.mjs';
import {
  getVisualViewportRect,
  loadBackdropImage,
  measureActiveDocRect,
  measureOccluders,
} from './dom.mjs';
import { OrbController } from './orb.mjs';
import { ChatPanel } from './panel.mjs';
import { SelectionOverlay } from './selection.mjs';
import { StudyAiAssistantSettingTab } from './settings-tab.mjs';
import { StudyAiAssistantSettingsModal } from './settings-modal.mjs';
import { StudyAiAssistantAdvancedSettingsModal } from './advanced-settings-modal.mjs';
import { checkModelAttachment } from './providers.mjs';
import { captureVisibleRoot, describeLimitations } from './capture.mjs';
import { importImageFile } from './import.mjs';

const LOG_PREFIX = '[study-ai-assistant] ';

export default class StudyAiAssistantPlugin extends Plugin {
  settings = normalizeSettings(null);
  messages = [];
  pendingAttachment = null;
  draft = '';
  sending = false;
  error = null;
  warning = null;
  capturing = false;
  selectionOverlay = null;
  apiKey = '';
  safeArea = null;
  panelSide = null;
  rootEl = null;
  panel = null;
  orbController = null;
  settingsModal = null;
  advancedSettingsModal = null;
  _cleanups = [];
  _destroyed = false;
  _mounted = false;
  _messageSeq = 0;
  _importSeq = 0;
  _layoutRaf = null;

  async onload() {
    this._destroyed = false;
    this.messages = [];
    this.pendingAttachment = null;
    this.draft = '';
    this.sending = false;
    this.error = null;
    this.warning = null;
    this.capturing = false;
    this.panelSide = null;
    this.safeArea = null;

    await this.loadSettings();

    this.addSettingTab(new StudyAiAssistantSettingTab(this.app, this));

    this.addCommand({
      id: 'toggle-panel',
      name: '打开或关闭 AI 助手面板',
      callback: () => this.togglePanel(),
    });
    this.addCommand({
      id: 'new-chat',
      name: '开始新的对话',
      callback: () => {
        this.clearConversation();
        this.openPanel();
      },
    });
    this.addCommand({
      id: 'capture-fullscreen',
      name: '截取当前屏幕并添加到对话',
      callback: () => {
        void this.captureFullscreenAndAttach();
      },
    });
    this.addCommand({
      id: 'capture-selection',
      name: '框选当前屏幕区域并添加到对话',
      callback: () => {
        void this.startSelectionCapture();
      },
    });
    this.addCommand({
      id: 'open-settings',
      name: '打开 AI 助手设置',
      callback: () => this.openSettingsModal(),
    });

    this.register(() => this._cleanup());
    this.app.workspace.onLayoutReady(() => this.mountUI());
  }

  onunload() {
    this._cleanup();
  }

  async loadSettings() {
    let data = null;
    try {
      data = await this.loadData();
    } catch (err) {
      console.error(`${LOG_PREFIX}读取设置失败：${sanitizeErrorForLog(err)}`);
    }
    this.settings = normalizeSettings(data);

    this.apiKey = '';
    try {
      const ss = this._secretStorage();
      const secret = ss ? await ss.getSecret(SECRET_ID) : null;
      if (typeof secret === 'string' && secret.trim()) this.apiKey = secret.trim();
    } catch (err) {
      console.error(`${LOG_PREFIX}读取 API Key 失败：${sanitizeErrorForLog(err)}`);
    }
  }

  async saveSettings() {
    const data = serializeSettings(this.settings);
    this.settings = normalizeSettings(data);
    try {
      await this.saveData(data);
    } catch (err) {
      new Notice(`保存设置失败：${this._errorMessage(err)}`);
    }
  }

  _secretStorage() {
    const ss = this.app && this.app.secretStorage;
    if (ss && typeof ss.setSecret === 'function' && typeof ss.getSecret === 'function') return ss;
    return null;
  }

  hasSecretStorage() {
    return !!this._secretStorage();
  }

  getApiKey() {
    return typeof this.apiKey === 'string' ? this.apiKey : '';
  }

  async setApiKey(key) {
    const value = typeof key === 'string' ? key.trim() : '';
    if (!value) return this.deleteApiKey();
    const ss = this._secretStorage();
    if (!ss) {
      new Notice('当前环境不支持系统安全存储，无法保存 API Key');
      return false;
    }
    try {
      await ss.setSecret(SECRET_ID, value);
      this.apiKey = value;
      return true;
    } catch (err) {
      new Notice(`保存 API Key 失败：${this._errorMessage(err)}`);
      return false;
    }
  }

  async deleteApiKey() {
    const ss = this._secretStorage();
    if (!ss) {
      new Notice('当前环境不支持系统安全存储，无法删除 API Key');
      return false;
    }
    try {
      await ss.setSecret(SECRET_ID, '');
      this.apiKey = '';
      return true;
    } catch (err) {
      new Notice(`删除 API Key 失败：${this._errorMessage(err)}`);
      return false;
    }
  }

  mountUI() {
    if (this._destroyed || this._mounted) return;
    const doc = document;
    const win = window;
    if (!doc.body) return;
    this._mounted = true;

    const rootEl = doc.createElement('div');
    rootEl.className = 'saia-root';
    rootEl.setAttribute('data-saia-root', '');
    doc.body.appendChild(rootEl);
    this.rootEl = rootEl;

    this.orbController = new OrbController(this, rootEl);
    this.panel = new ChatPanel(this, rootEl);

    const schedule = () => this._scheduleLayout();
    const ws = this.app.workspace;
    for (const name of ['layout-change', 'active-leaf-change', 'file-open', 'resize']) {
      try {
        const ref = ws && typeof ws.on === 'function' ? ws.on(name, schedule) : null;
        if (ref) this.registerEvent(ref);
      } catch (err) {
        console.warn(`${LOG_PREFIX}注册工作区事件失败（${name}）：${sanitizeErrorForLog(err)}`);
      }
    }

    this.registerDomEvent(win, 'resize', schedule);
    this.registerDomEvent(win, 'orientationchange', schedule);
    const vv = win.visualViewport;
    if (vv && typeof vv.addEventListener === 'function') {
      this.registerDomEvent(vv, 'resize', schedule);
      this.registerDomEvent(vv, 'scroll', schedule);
    }

    if (typeof win.ResizeObserver === 'function') {
      try {
        const target = doc.querySelector('.workspace') || doc.body;
        const observer = new win.ResizeObserver(schedule);
        observer.observe(target);
        this._cleanups.push(() => observer.disconnect());
      } catch (err) {
        console.warn(`${LOG_PREFIX}创建尺寸监听失败：${sanitizeErrorForLog(err)}`);
      }
    }

    if (typeof win.MutationObserver === 'function') {
      const target = doc.querySelector('.workspace');
      if (target) {
        try {
          const observer = new win.MutationObserver(schedule);
          observer.observe(target, { attributes: true, attributeFilter: ['class'], subtree: true, childList: false });
          this._cleanups.push(() => observer.disconnect());
        } catch (err) {
          console.warn(`${LOG_PREFIX}创建布局监听失败：${sanitizeErrorForLog(err)}`);
        }
      }
    }

    this.layout();
  }

  _scheduleLayout() {
    if (this._destroyed || this._layoutRaf !== null) return;
    const win = this.rootEl && this.rootEl.ownerDocument ? this.rootEl.ownerDocument.defaultView : window;
    const run = () => {
      this._layoutRaf = null;
      if (!this._destroyed) this.layout();
    };
    if (win && typeof win.requestAnimationFrame === 'function') {
      this._layoutRaf = { type: 'raf', id: win.requestAnimationFrame(run) };
    } else {
      this._layoutRaf = { type: 'timeout', id: setTimeout(run, 16) };
    }
  }

  _cancelScheduledLayout() {
    const pending = this._layoutRaf;
    this._layoutRaf = null;
    if (!pending) return;
    try {
      if (pending.type === 'raf') {
        const win = this.rootEl && this.rootEl.ownerDocument ? this.rootEl.ownerDocument.defaultView : window;
        if (win && typeof win.cancelAnimationFrame === 'function') win.cancelAnimationFrame(pending.id);
      } else {
        clearTimeout(pending.id);
      }
    } catch {
      // ignore cancel failures
    }
  }

  layout() {
    if (this._destroyed || !this.rootEl || !this.orbController) return;
    const doc = this.rootEl.ownerDocument;
    const win = doc.defaultView || window;
    const vv = getVisualViewportRect(win);
    const occluders = measureOccluders(doc, vv);
    const safeArea = computeSafeArea(vv, occluders, { minWidth: ORB_SIZE + ORB_MARGIN * 2 });
    this.safeArea = safeArea;

    this.orbController.applyRect(computeOrbRect({
      side: this.settings.orb.side,
      ratio: this.settings.orb.ratio,
      safeArea,
      size: ORB_SIZE,
      margin: ORB_MARGIN,
    }));

    if (this.panel && this.panel.isOpen) {
      const panelLayout = computePanelLayout({
        side: this.panelSide || this.settings.orb.side,
        safeArea,
        docRect: measureActiveDocRect(this.app, vv),
      });
      this.panel.applyLayout(panelLayout);
    }

    if (this.selectionOverlay) {
      const overlayRect = this.selectionOverlay.viewRect;
      const changed = Math.abs(overlayRect.left - vv.left) > 0.5
        || Math.abs(overlayRect.top - vv.top) > 0.5
        || Math.abs(overlayRect.width - vv.width) > 0.5
        || Math.abs(overlayRect.height - vv.height) > 0.5;
      if (changed) this.cancelSelection();
    }
  }

  openPanel(options) {
    const opts = options && typeof options === 'object' ? options : {};
    if (this._destroyed || !this.panel || this.selectionOverlay) return;
    const side = opts.side === 'left' || opts.side === 'right' ? opts.side : this.settings.orb.side;
    this.panelSide = side;
    if (this.rootEl) this.rootEl.classList.add('is-panel-open');
    this.panel.open();
    this.layout();
    this.panel.scrollToBottom();
    this.panel.focusInput();
  }

  closePanel() {
    this.panelSide = null;
    if (this.rootEl) this.rootEl.classList.remove('is-panel-open');
    if (this.panel) this.panel.close();
    this.layout();
  }

  togglePanel() {
    if (this.panel && this.panel.isOpen) this.closePanel();
    else this.openPanel();
  }

  updateOrbSettings(snap) {
    if (!snap || typeof snap !== 'object') return;
    this.settings = normalizeSettings({
      ...this.settings,
      orb: {
        side: snap.side === 'left' ? 'left' : 'right',
        ratio: snap.ratio,
      },
    });
    void this.saveSettings();
    this.layout();
  }

  clearConversation() {
    this._importSeq += 1;
    this.messages = [];
    this.pendingAttachment = null;
    this.draft = '';
    this.error = null;
    this.warning = null;
    if (this.panel) {
      this.panel.clearInput();
      this.panel.render();
    }
  }

  clearSession() {
    this.clearConversation();
    this.closePanel();
  }

  clearPendingAttachment() {
    this.pendingAttachment = null;
    if (this.panel) this.panel.render();
  }

  onSettingsChanged() {
    if (this.panel) this.panel.applySettings();
    this.layout();
  }

  openSettingsModal() {
    if (this._destroyed) return;
    this._closeAdvancedSettingsModal();
    if (this.settingsModal) {
      try {
        this.settingsModal.close();
      } catch {
        this.settingsModal = null;
      }
    }
    const modal = new StudyAiAssistantSettingsModal(this.app, this);
    this.settingsModal = modal;
    modal.open();
  }

  openAdvancedSettingsModal() {
    if (this._destroyed) return;
    this._closeAdvancedSettingsModal();
    const modal = new StudyAiAssistantAdvancedSettingsModal(this.app, this);
    this.advancedSettingsModal = modal;
    modal.open();
  }

  _closeAdvancedSettingsModal() {
    const modal = this.advancedSettingsModal;
    this.advancedSettingsModal = null;
    if (!modal) return;
    try {
      modal.close();
    } catch {
      // ignore teardown failures
    }
  }

  async captureVisiblePage() {
    if (this._destroyed || !this.rootEl) throw new Error('截图失败：助手尚未就绪');
    if (this.capturing) throw new Error('截图失败：正在截图中，请稍候');
    const doc = this.rootEl.ownerDocument || document;
    const win = (doc && doc.defaultView) || window;
    this.capturing = true;
    try {
      return await captureVisibleRoot({
        rootEl: this.rootEl,
        win,
        doc,
        quality: normalizeCaptureQuality(this.settings.captureQuality),
      });
    } finally {
      this.capturing = false;
    }
  }

  async captureFullscreenAndAttach() {
    if (this._destroyed) return;
    if (this.sending) {
      new Notice('请等待当前回复完成');
      return;
    }
    if (this.capturing || this.selectionOverlay) {
      new Notice('正在截图中，请稍候');
      return;
    }
    let result;
    try {
      result = await this.captureVisiblePage();
    } catch (err) {
      this._handleCaptureError(err);
      return;
    }
    if (this._destroyed || !this.panel) return;
    try {
      const dataUrl = result.dataUrl;
      this.pendingAttachment = {
        dataUrl,
        width: result.canvas.width,
        height: result.canvas.height,
        kind: 'fullscreen',
        label: '全屏截图',
      };
      this.error = null;
      this.warning = describeLimitations(result.limitations) || null;
    } catch (err) {
      this._handleCaptureError(err);
      return;
    }
    this.openPanel();
    this.panel.render();
    if (this.warning) new Notice(this.warning, 6000);
  }

  async startSelectionCapture() {
    if (this._destroyed) return;
    if (this.sending) {
      new Notice('请等待当前回复完成');
      return;
    }
    if (this.capturing || this.selectionOverlay) {
      new Notice('正在截图中，请稍候');
      return;
    }
    let result;
    try {
      result = await this.captureVisiblePage();
    } catch (err) {
      this._handleCaptureError(err);
      return;
    }
    if (this._destroyed || !this.rootEl || this.selectionOverlay) return;
    this.capturing = true;
    let backdrop;
    try {
      backdrop = await loadBackdropImage(result.dataUrl);
    } catch (err) {
      this._handleCaptureError(err);
      return;
    } finally {
      this.capturing = false;
    }
    if (this._destroyed || !this.rootEl || this.selectionOverlay) return;
    try {
      const win = this.rootEl.ownerDocument.defaultView || window;
      const vv = getVisualViewportRect(win);
      this.error = null;
      this.warning = null;
      const overlay = new SelectionOverlay(this, this.rootEl, {
        captureCanvas: result.canvas,
        dataUrl: result.dataUrl,
        backdropImage: backdrop.img,
        viewRect: { left: vv.left, top: vv.top, width: vv.width, height: vv.height },
        limitations: result.limitations,
      });
      this.rootEl.classList.add('is-selecting');
      this.selectionOverlay = overlay;
    } catch (err) {
      this.rootEl.classList.remove('is-selecting');
      this._handleCaptureError(err);
    }
  }

  finishSelectionCapture(info) {
    const details = info && typeof info === 'object' ? info : {};
    this._teardownSelectionOverlay();
    const dataUrl = typeof details.dataUrl === 'string' ? details.dataUrl : '';
    if (!dataUrl || !isImageDataUrl(dataUrl)) {
      new Notice('截图失败：无法导出所选区域');
      return;
    }
    this.pendingAttachment = {
      dataUrl,
      width: Math.round(Number.isFinite(details.width) ? details.width : 0),
      height: Math.round(Number.isFinite(details.height) ? details.height : 0),
      kind: 'region',
      label: '框选截图',
    };
    this.error = null;
    this.warning = describeLimitations(details.limitations) || null;
    this.openPanel();
    if (this.panel) this.panel.render();
    if (this.warning) new Notice(this.warning, 6000);
  }

  cancelSelection() {
    if (!this.selectionOverlay) return;
    this._teardownSelectionOverlay();
    if (this.panel) this.panel.render();
  }

  async importImageFromFile(file) {
    if (this._destroyed) return;
    if (this.sending) {
      new Notice('请等待当前回复完成');
      return;
    }
    if (this.capturing || this.selectionOverlay) {
      new Notice('正在截图中，请稍候');
      return;
    }
    const seq = ++this._importSeq;
    const doc = (this.rootEl && this.rootEl.ownerDocument) || document;
    const quality = normalizeCaptureQuality(this.settings.captureQuality);
    const limits = quality === 'original' ? false : CAPTURE_LIMITS;
    let attachment;
    try {
      attachment = await importImageFile(file, { doc, limits });
    } catch (err) {
      if (this._destroyed || seq !== this._importSeq) return;
      console.warn(`${LOG_PREFIX}导入图片失败：${sanitizeErrorForLog(err)}`);
      const message = err && typeof err.message === 'string' ? err.message : '';
      const text = message.startsWith('导入失败') ? message : '导入失败：处理图片时出错，请重试';
      this.error = { text, retry: false };
      this.warning = null;
      new Notice(text, 6000);
      this.openPanel();
      if (this.panel) this.panel.render();
      return;
    }
    if (this._destroyed || seq !== this._importSeq) return;
    this.pendingAttachment = attachment;
    this.error = null;
    this.warning = null;
    this.openPanel();
    if (this.panel) this.panel.render();
  }

  _teardownSelectionOverlay() {
    const overlay = this.selectionOverlay;
    this.selectionOverlay = null;
    if (this.rootEl) this.rootEl.classList.remove('is-selecting');
    if (overlay) {
      try {
        overlay.destroy();
      } catch (err) {
        console.warn(`${LOG_PREFIX}关闭框选层失败：${sanitizeErrorForLog(err)}`);
      }
    }
  }

  _handleCaptureError(err) {
    const message = this._errorMessage(err);
    const text = message.startsWith('截图失败') ? message : `截图失败：${message}`;
    this.error = { text, retry: false };
    this.warning = null;
    new Notice(text, 6000);
    if (this.panel && this.panel.isOpen) this.panel.render();
  }

  async sendCurrentDraft() {
    if (this._destroyed || this.sending) return;
    const panel = this.panel;
    const draft = typeof this.draft === 'string' ? this.draft : '';
    const attachment = this.pendingAttachment;
    const draftText = draft.trim();

    const state = canSend({ text: draft, hasAttachment: !!attachment, isSending: this.sending });
    if (!state.ok) {
      if (state.reason === 'too-long') {
        this.error = { text: `内容过长，请精简到 ${MAX_INPUT_CHARS} 字以内`, retry: false };
        if (panel) panel.render();
      }
      return;
    }

    const config = validateRequestConfig({
      baseUrl: this.settings.baseUrl,
      model: this.settings.model,
      apiKey: this.apiKey,
      allowInsecureHttp: this.settings.allowInsecureHttp,
    });
    if (!config.ok) {
      this.error = { text: `无法发送：${config.errors.join('；')}`, retry: false };
      if (panel) panel.render();
      return;
    }

    if (attachment) {
      const guard = checkModelAttachment({
        provider: this.settings.provider,
        model: config.model,
        hasAttachment: true,
      });
      if (!guard.ok) {
        this.error = { text: `无法发送：${guard.error}`, retry: false };
        if (panel) panel.render();
        return;
      }
    }

    let payload;
    try {
      payload = buildChatPayload({
        model: config.model,
        history: this.messages,
        userText: draftText,
        imageDataUrls: attachment ? [attachment.dataUrl] : [],
      });
    } catch (err) {
      this.error = { text: `无法发送：${this._errorMessage(err)}`, retry: false };
      if (panel) panel.render();
      return;
    }

    const apiKey = this.apiKey;
    const secrets = [apiKey];
    this.sending = true;
    this.error = null;
    if (panel) {
      panel.updateSending(true);
      panel.render();
      panel.scrollToBottom();
    }

    try {
      const response = await withTimeout(
        requestUrl({
          url: config.endpoint,
          method: 'POST',
          contentType: 'application/json',
          headers: buildAuthHeaders(apiKey),
          body: JSON.stringify(payload),
          throw: false,
        }),
        REQUEST_TIMEOUT_MS,
        '请求超时（120 秒），请检查网络后重试',
      );
      if (this._destroyed) return;
      const status = response && Number.isFinite(response.status) ? response.status : 0;
      const bodyText = response && typeof response.text === 'string' ? response.text : '';
      if (status < 200 || status >= 300) {
        throw new Error(describeHttpError(status, bodyText, secrets));
      }
      let json;
      try {
        json = JSON.parse(bodyText);
      } catch {
        throw new Error('服务商返回的内容不是有效的 JSON，请检查 Base URL 是否正确');
      }
      const parsed = parseChatResponse(json, secrets);
      if (!parsed.ok) throw new Error(parsed.error);

      this.messages.push({
        id: this._nextId('u'),
        role: 'user',
        text: draftText || (attachment ? '[截图]' : ''),
      });
      this.messages.push({
        id: this._nextId('a'),
        role: 'assistant',
        text: parsed.text,
      });
      if (this.draft.trim() === draftText) {
        this.draft = '';
        if (panel) panel.clearInput();
      }
      if (this.pendingAttachment === attachment) this.pendingAttachment = null;
      this.error = null;
      this.warning = null;
      if (panel) {
        panel.render();
        panel.scrollToBottom();
      }
      if (!panel || !panel.isOpen) new Notice('AI 回复已就绪');
    } catch (err) {
      if (this._destroyed) return;
      console.warn(`${LOG_PREFIX}请求失败：${sanitizeErrorForLog(err, secrets)}`);
      const failedText = this._friendlyRequestError(err);
      this.error = { text: failedText, retry: true };
      if (panel) panel.render();
      try {
        new Notice(failedText, 8000);
      } catch {
        // notice is a secondary channel; the inline error remains visible
      }
    } finally {
      this.sending = false;
      if (!this._destroyed && panel) panel.updateSending(false);
    }
  }

  _nextId(prefix) {
    this._messageSeq += 1;
    return `${prefix}${this._messageSeq}`;
  }

  _errorMessage(err) {
    let raw = '';
    if (err && typeof err === 'object') {
      raw = typeof err.message === 'string' && err.message ? err.message : String(err);
    } else {
      raw = String(err == null ? '' : err);
    }
    raw = raw.replace(/\s+/g, ' ').trim();
    const safe = redactText(raw, [this.apiKey]);
    if (!safe) return '未知错误';
    return safe.length > 300 ? `${safe.slice(0, 300)}…` : safe;
  }

  _friendlyRequestError(err) {
    const raw = this._errorMessage(err);
    if (/^(请求超时|请求失败|请|API Key|没有访问权限|接口或模型|服务商|内容过长|缺少模型|账户余额不足)/.test(raw)) return raw;
    if (/net::|ERR_|Failed to fetch|NetworkError|Load failed|network/i.test(raw)) {
      return '网络请求失败，请检查网络连接、Base URL 是否正确，或该服务是否允许跨域访问';
    }
    return raw;
  }

  _cleanup() {
    if (this._destroyed) return;
    this._destroyed = true;
    this._cancelScheduledLayout();
    const cleanups = this._cleanups.slice();
    this._cleanups = [];
    for (const fn of cleanups) {
      try {
        if (typeof fn === 'function') fn();
      } catch {
        // ignore teardown failures
      }
    }
    this._closeAdvancedSettingsModal();
    const modal = this.settingsModal;
    this.settingsModal = null;
    if (modal) {
      try {
        modal.close();
      } catch {
        // ignore teardown failures
      }
    }
    const overlay = this.selectionOverlay;
    this.selectionOverlay = null;
    if (overlay) {
      try {
        overlay.destroy();
      } catch {
        // ignore teardown failures
      }
    }
    if (this.panel) {
      try {
        this.panel.destroy();
      } catch {
        // ignore teardown failures
      }
      this.panel = null;
    }
    if (this.orbController) {
      try {
        this.orbController.destroy();
      } catch {
        // ignore teardown failures
      }
      this.orbController = null;
    }
    if (this.rootEl) {
      try {
        this.rootEl.remove();
      } catch {
        // ignore teardown failures
      }
      this.rootEl = null;
    }
    this.apiKey = '';
    this.capturing = false;
    this.sending = false;
    this._mounted = false;
    this.safeArea = null;
    this.panelSide = null;
  }
}
