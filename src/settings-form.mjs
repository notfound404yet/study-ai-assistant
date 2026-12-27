import { Notice, Setting } from 'obsidian';
import {
  DEFAULT_BASE_URL,
  classifyKeyInput,
  maskSecret,
  validateBaseUrl,
} from './config.mjs';
import {
  CUSTOM_PROVIDER_ID,
  PROVIDERS,
  applyAdvancedBaseUrl,
  getModelInfo,
  getModels,
  getProvider,
  modelOptionLabel,
  selectModel,
  selectProvider,
} from './providers.mjs';
import { normalizeCaptureQuality } from './geometry.mjs';

const KEY_ERRORS = {
  masked: '请粘贴新的 API Key，不要提交掩码占位',
  control: 'API Key 不能包含控制字符',
  whitespace: 'API Key 不能包含空白字符',
  'too-long': 'API Key 过长',
};

export const PRIVACY_TEXT = '输入的文字和截图只会在点击发送后传给所选厂商的接口以生成回复。API Key 保存在系统安全存储（secretStorage）中，不写入 data.json，复制或同步 vault 时不会带上 Key。插件不会自动请求模型列表，也不会产生额外计费请求。';

function renderApiKeySettings(plugin, containerEl, rerender) {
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
}

function renderModelInfo(plugin, containerEl, doc) {
  const settings = plugin.settings;
  const info = getModelInfo(settings.provider, settings.model);
  const infoEl = doc.createElement('div');
  infoEl.className = 'saia-model-info';

  const head = doc.createElement('div');
  head.className = 'saia-model-head';
  const nameEl = doc.createElement('span');
  nameEl.className = 'saia-model-name';
  const tagEl = doc.createElement('span');
  tagEl.className = 'saia-model-tag';
  const descEl = doc.createElement('div');
  descEl.className = 'saia-model-desc';
  const warnEl = doc.createElement('div');
  warnEl.className = 'saia-model-warn';

  if (info) {
    nameEl.textContent = info.name;
    const idEl = doc.createElement('span');
    idEl.className = 'saia-model-id';
    idEl.textContent = info.id;
    head.appendChild(nameEl);
    head.appendChild(idEl);
    if (info.vision) {
      tagEl.textContent = '支持截图';
      tagEl.classList.add('is-vision');
    } else {
      tagEl.textContent = '仅文字';
      tagEl.classList.add('is-text-only');
    }
    head.appendChild(tagEl);
    descEl.textContent = info.note || '';
    if (!info.vision) {
      warnEl.textContent = '该模型仅支持文字，不能发送截图：带截图点击发送会被阻止并给出提示，纯文字聊天仍可正常使用。';
    }
  } else {
    nameEl.textContent = settings.model ? `自定义模型：${settings.model}` : '自定义模型（请填写模型 ID）';
    head.appendChild(nameEl);
    tagEl.textContent = '自定义';
    tagEl.classList.add('is-custom');
    head.appendChild(tagEl);
    descEl.textContent = settings.provider === CUSTOM_PROVIDER_ID
      ? '当前使用自定义接口，不会校验模型是否支持截图；请自行确认接口与模型的兼容性。'
      : '当前模型不在预设列表中，请自行确认该模型是否支持图片输入。';
    warnEl.classList.add('is-custom');
    warnEl.textContent = '自定义模型不受「仅文字」保护：若模型不支持图片，请避免发送截图。';
  }

  infoEl.appendChild(head);
  if (descEl.textContent) infoEl.appendChild(descEl);
  if (warnEl.textContent) infoEl.appendChild(warnEl);
  containerEl.appendChild(infoEl);
}

export function renderSettingsForm(plugin, containerEl, options = {}) {
  const doc = containerEl.ownerDocument || document;
  const rerender = typeof options.rerender === 'function'
    ? options.rerender
    : () => renderSettingsForm(plugin, containerEl);

  containerEl.empty();
  containerEl.classList.add('saia-settings-form');

  new Setting(containerEl).setName('快速设置').setHeading();

  const initial = plugin.settings;
  new Setting(containerEl)
    .setName('服务商')
    .setDesc('选择提供 AI 服务的厂商，会自动填入对应的接口地址和默认模型。')
    .addDropdown((dd) => {
      for (const provider of PROVIDERS) dd.addOption(provider.id, provider.label);
      dd.setValue(initial.provider);
      dd.onChange(async (value) => {
        Object.assign(plugin.settings, selectProvider(plugin.settings, value));
        await plugin.saveSettings();
        plugin.onSettingsChanged();
        rerender();
      });
      return dd;
    });

  const presetModels = getModels(initial.provider);
  const isPresetModel = presetModels.some((m) => m.id === initial.model);
  new Setting(containerEl)
    .setName('模型')
    .setDesc('选择要使用的模型；标注「仅文字」的模型不能发送截图。')
    .addDropdown((dd) => {
      for (const model of presetModels) dd.addOption(model.id, modelOptionLabel(model));
      if (!isPresetModel) {
        dd.addOption(initial.model, initial.model ? `当前自定义：${initial.model}` : '自定义模型（请在高级设置中填写）');
      }
      dd.setValue(initial.model);
      dd.onChange(async (value) => {
        Object.assign(plugin.settings, selectModel(plugin.settings, value));
        await plugin.saveSettings();
        plugin.onSettingsChanged();
        rerender();
      });
      return dd;
    });

  renderModelInfo(plugin, containerEl, doc);

  renderApiKeySettings(plugin, containerEl, rerender);

  new Setting(containerEl)
    .setName('显示全屏截图按钮')
    .setDesc('在输入框下方显示「全屏截图」按钮（仍可通过命令面板调用）。')
    .addToggle((toggle) => {
      toggle.setValue(!!initial.showFullscreenButton).onChange(async (value) => {
        plugin.settings.showFullscreenButton = !!value;
        await plugin.saveSettings();
        plugin.onSettingsChanged();
      });
    });

  new Setting(containerEl)
    .setName('显示框选截图按钮')
    .setDesc('在输入框下方显示「框选截图」按钮（仍可通过命令面板调用）。')
    .addToggle((toggle) => {
      toggle.setValue(!!initial.showRegionButton).onChange(async (value) => {
        plugin.settings.showRegionButton = !!value;
        await plugin.saveSettings();
        plugin.onSettingsChanged();
      });
    });

  new Setting(containerEl)
    .setName('截图清晰度')
    .setDesc('「快速」按当前上限缩小截图，响应快；「原分辨率」使用设备真实像素倍率，更清晰，但可能更占内存。')
    .addDropdown((dd) => {
      dd.addOption('fast', '快速（当前上限，响应快）');
      dd.addOption('original', '原分辨率（使用设备真实像素倍率，更清晰，可能更占内存）');
      dd.setValue(initial.captureQuality === 'original' ? 'original' : 'fast');
      dd.onChange(async (value) => {
        plugin.settings.captureQuality = normalizeCaptureQuality(value);
        await plugin.saveSettings();
        plugin.onSettingsChanged();
      });
    });

  const advancedRow = doc.createElement('div');
  advancedRow.className = 'saia-advanced-row';
  const advancedBtn = doc.createElement('button');
  advancedBtn.type = 'button';
  advancedBtn.className = 'saia-advanced-btn';
  advancedBtn.textContent = '高级设置（Base URL / 模型 ID / 允许不安全 HTTP）';
  advancedBtn.setAttribute('aria-label', '打开高级设置');
  advancedBtn.addEventListener('click', () => {
    if (typeof plugin.openAdvancedSettingsModal === 'function') plugin.openAdvancedSettingsModal();
  });
  advancedRow.appendChild(advancedBtn);
  containerEl.appendChild(advancedRow);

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

export function renderAdvancedSettingsForm(plugin, containerEl, options = {}) {
  const doc = containerEl.ownerDocument || document;
  const rerender = typeof options.rerender === 'function'
    ? options.rerender
    : () => renderAdvancedSettingsForm(plugin, containerEl);

  containerEl.empty();
  containerEl.classList.add('saia-settings-form', 'saia-advanced-form');

  const intro = doc.createElement('p');
  intro.className = 'saia-advanced-intro';
  intro.textContent = '以下为备用配置，普通使用无需修改。建议先在「快速设置」里选择厂商和模型；仅在通过代理、自建接口或使用特殊模型时，才需要改动 Base URL 和模型 ID。';
  containerEl.appendChild(intro);

  new Setting(containerEl).setName('自定义接口').setHeading();

  const initial = plugin.settings;
  let baseUrlInput = null;
  const baseUrlHint = doc.createElement('div');
  baseUrlHint.className = 'saia-settings-hint';
  const providerHint = doc.createElement('div');
  providerHint.className = 'saia-advanced-provider';
  const refreshHints = () => {
    const current = plugin.settings;
    const result = validateBaseUrl(current.baseUrl, {
      allowInsecureHttp: current.allowInsecureHttp,
    });
    baseUrlHint.textContent = result.ok ? '' : result.error;
    baseUrlHint.classList.toggle('is-error', !result.ok);
    if (baseUrlInput) baseUrlInput.classList.toggle('is-invalid', !result.ok);
    const provider = getProvider(current.provider);
    const isPreset = !!provider && provider.id !== CUSTOM_PROVIDER_ID;
    providerHint.textContent = isPreset
      ? `当前识别为预设厂商：${provider.label}`
      : '当前为自定义接口：不会校验模型是否支持截图，请自行确认兼容性。';
    providerHint.classList.toggle('is-custom', !isPreset);
  };

  new Setting(containerEl)
    .setName('Base URL')
    .setDesc('OpenAI 兼容接口地址。留空会恢复 OpenAI 默认地址；填回预设厂商地址会自动识别厂商，其他地址会标记为自定义接口。')
    .addText((text) => {
      baseUrlInput = text.inputEl;
      text.inputEl.type = 'url';
      text.inputEl.spellcheck = false;
      text.inputEl.setAttribute('autocomplete', 'off');
      text.inputEl.setAttribute('aria-label', 'Base URL');
      text
        .setPlaceholder(DEFAULT_BASE_URL)
        .setValue(initial.baseUrl)
        .onChange(async (value) => {
          Object.assign(plugin.settings, applyAdvancedBaseUrl(plugin.settings, value));
          await plugin.saveSettings();
          refreshHints();
        });
      return text;
    });
  refreshHints();
  containerEl.appendChild(baseUrlHint);
  containerEl.appendChild(providerHint);

  new Setting(containerEl)
    .setName('模型 ID')
    .setDesc('服务商要求的模型标识。这里只改模型，不改厂商；手动填写其他模型时，请自行确认是否支持截图。')
    .addText((text) => {
      text.inputEl.spellcheck = false;
      text.inputEl.setAttribute('autocomplete', 'off');
      text.inputEl.setAttribute('aria-label', '模型 ID');
      text
        .setPlaceholder('例如 gpt-5.4-mini')
        .setValue(initial.model)
        .onChange(async (value) => {
          plugin.settings.model = typeof value === 'string' ? value.trim() : '';
          await plugin.saveSettings();
        });
      return text;
    });

  new Setting(containerEl)
    .setName('允许不安全 HTTP')
    .setDesc('允许连接局域网内的明文 HTTP 接口（仅本机或可信局域网使用；明文传输有泄露风险）。')
    .addToggle((toggle) => {
      toggle.setValue(!!initial.allowInsecureHttp).onChange(async (value) => {
        plugin.settings.allowInsecureHttp = !!value;
        await plugin.saveSettings();
        plugin.onSettingsChanged();
        refreshHints();
      });
    });
}
