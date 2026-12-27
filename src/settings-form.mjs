import { Notice, Setting } from 'obsidian';
import {
  DEFAULT_BASE_URL,
  classifyKeyInput,
  maskSecret,
  validateBaseUrl,
} from './config.mjs';

const KEY_ERRORS = {
  masked: '请粘贴新的 API Key，不要提交掩码占位',
  control: 'API Key 不能包含控制字符',
  whitespace: 'API Key 不能包含空白字符',
  'too-long': 'API Key 过长',
};

export const PRIVACY_TEXT = '输入的文字和截图会发送到上方配置的服务商接口以生成回复。API Key 保存在系统安全存储（secretStorage）中，不写入 data.json，复制或同步 vault 时不会带上 Key。';

export function renderSettingsForm(plugin, containerEl, options = {}) {
  const doc = containerEl.ownerDocument || document;
  const rerender = typeof options.rerender === 'function'
    ? options.rerender
    : () => renderSettingsForm(plugin, containerEl);
  const settings = plugin.settings;

  containerEl.empty();
  containerEl.classList.add('saia-settings-form');

  new Setting(containerEl).setName('接口设置').setHeading();

  let baseUrlInput = null;
  const baseUrlHint = doc.createElement('div');
  baseUrlHint.className = 'saia-settings-hint';
  const refreshBaseUrlHint = () => {
    const result = validateBaseUrl(settings.baseUrl, {
      allowInsecureHttp: settings.allowInsecureHttp,
    });
    baseUrlHint.textContent = result.ok ? '' : result.error;
    baseUrlHint.classList.toggle('is-error', !result.ok);
    if (baseUrlInput) baseUrlInput.classList.toggle('is-invalid', !result.ok);
  };

  new Setting(containerEl)
    .setName('Base URL')
    .setDesc('OpenAI 兼容接口地址，如 https://api.openai.com/v1 或本机 http://127.0.0.1:11434/v1。')
    .addText((text) => {
      baseUrlInput = text.inputEl;
      text.inputEl.type = 'url';
      text.inputEl.spellcheck = false;
      text.inputEl.setAttribute('autocomplete', 'off');
      text.inputEl.setAttribute('aria-label', 'Base URL');
      text
        .setPlaceholder(DEFAULT_BASE_URL)
        .setValue(settings.baseUrl)
        .onChange(async (value) => {
          settings.baseUrl = typeof value === 'string' ? value.trim() : '';
          await plugin.saveSettings();
          refreshBaseUrlHint();
        });
      return text;
    });
  refreshBaseUrlHint();
  containerEl.appendChild(baseUrlHint);

  new Setting(containerEl)
    .setName('模型 ID')
    .setDesc('服务商要求的模型标识，例如 gpt-4o-mini；需服务商支持看图才能使用截图功能。')
    .addText((text) => {
      text.inputEl.spellcheck = false;
      text.inputEl.setAttribute('autocomplete', 'off');
      text.inputEl.setAttribute('aria-label', '模型 ID');
      text
        .setPlaceholder('例如 gpt-4o-mini')
        .setValue(settings.model)
        .onChange(async (value) => {
          settings.model = typeof value === 'string' ? value.trim() : '';
          await plugin.saveSettings();
        });
      return text;
    });

  const savedKey = plugin.getApiKey();
  const hasStorage = plugin.hasSecretStorage();
  let keyDesc = '保存后存入系统安全存储，不写入 data.json。';
  if (!hasStorage) {
    keyDesc = '当前环境不支持系统安全存储（secretStorage），无法保存 API Key。';
  } else if (savedKey) {
    keyDesc = `当前已保存：${maskSecret(savedKey)}（保存在系统安全存储中，不写入 data.json。）`;
  } else {
    keyDesc = '当前未设置。保存后存入系统安全存储，不写入 data.json。';
  }

  let keyInputEl = null;
  const keySetting = new Setting(containerEl)
    .setName('API Key')
    .setDesc(keyDesc)
    .addText((text) => {
      keyInputEl = text.inputEl;
      keyInputEl.type = 'password';
      keyInputEl.classList.add('saia-key-input');
      keyInputEl.setAttribute('autocomplete', 'off');
      keyInputEl.setAttribute('autocapitalize', 'off');
      keyInputEl.setAttribute('autocorrect', 'off');
      keyInputEl.setAttribute('aria-label', 'API Key');
      keyInputEl.spellcheck = false;
      keyInputEl.value = '';
      keyInputEl.placeholder = savedKey ? maskSecret(savedKey) : '粘贴 API Key';
      if (!hasStorage) keyInputEl.disabled = true;
      return text;
    });

  keySetting.addButton((btn) => {
    btn.setButtonText('保存 Key').setCta();
    if (!hasStorage) btn.setDisabled(true);
    btn.onClick(async () => {
      const input = keyInputEl;
      if (!input) return;
      const result = classifyKeyInput(input.value);
      input.value = '';
      if (result.action === 'replace') {
        const saved = await plugin.setApiKey(result.value);
        if (saved) new Notice('API Key 已保存');
        rerender();
        return;
      }
      if (result.action === 'invalid') {
        new Notice(KEY_ERRORS[result.reason] || 'API Key 无效，请重新粘贴');
        return;
      }
      new Notice('请输入要保存的 API Key');
    });
    return btn;
  });

  if (savedKey) {
    keySetting.addButton((btn) => {
      btn.setButtonText('删除 Key').setWarning();
      btn.onClick(async () => {
        const removed = await plugin.deleteApiKey();
        if (removed) new Notice('API Key 已删除');
        rerender();
      });
      return btn;
    });
  }

  new Setting(containerEl)
    .setName('显示全屏截图按钮')
    .setDesc('在输入框下方显示「全屏截图」按钮（仍可通过命令面板调用）。')
    .addToggle((toggle) => {
      toggle.setValue(!!settings.showFullscreenButton).onChange(async (value) => {
        settings.showFullscreenButton = !!value;
        await plugin.saveSettings();
        plugin.onSettingsChanged();
      });
    });

  new Setting(containerEl)
    .setName('显示框选截图按钮')
    .setDesc('在输入框下方显示「框选截图」按钮（仍可通过命令面板调用）。')
    .addToggle((toggle) => {
      toggle.setValue(!!settings.showRegionButton).onChange(async (value) => {
        settings.showRegionButton = !!value;
        await plugin.saveSettings();
        plugin.onSettingsChanged();
      });
    });

  new Setting(containerEl)
    .setName('允许不安全 HTTP')
    .setDesc('允许连接局域网内的明文 HTTP 接口（仅本机或可信局域网使用；明文传输有泄露风险）。')
    .addToggle((toggle) => {
      toggle.setValue(!!settings.allowInsecureHttp).onChange(async (value) => {
        settings.allowInsecureHttp = !!value;
        await plugin.saveSettings();
        plugin.onSettingsChanged();
        refreshBaseUrlHint();
      });
    });

  new Setting(containerEl).setName('会话').setHeading();

  new Setting(containerEl)
    .setName('清除当前会话')
    .setDesc('清空聊天记录、待发送截图和输入草稿，并关闭助手面板。')
    .addButton((btn) => {
      btn.setButtonText('清除会话').setWarning().onClick(() => {
        plugin.clearSession();
        new Notice('会话已清除');
      });
    });

  const privacy = doc.createElement('div');
  privacy.className = 'saia-settings-privacy';
  const privacyTitle = doc.createElement('div');
  privacyTitle.className = 'saia-settings-privacy-title';
  privacyTitle.textContent = '隐私说明';
  const privacyText = doc.createElement('p');
  privacyText.textContent = PRIVACY_TEXT;
  privacy.appendChild(privacyTitle);
  privacy.appendChild(privacyText);
  containerEl.appendChild(privacy);
}
