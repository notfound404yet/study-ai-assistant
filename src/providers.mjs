export const CUSTOM_PROVIDER_ID = 'custom';

export const PROVIDERS = Object.freeze([
  Object.freeze({
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    aliases: Object.freeze([]),
    models: Object.freeze([
      Object.freeze({
        id: 'gpt-5.4-mini',
        name: 'GPT-5.4 Mini',
        vision: true,
        isDefault: true,
        note: '默认推荐：响应快、价格低，支持截图提问，适合日常笔记问答。',
      }),
      Object.freeze({
        id: 'gpt-5.4',
        name: 'GPT-5.4',
        vision: true,
        isDefault: false,
        note: '能力更强，支持截图，适合复杂题目和较长推理。',
      }),
      Object.freeze({
        id: 'gpt-5.2',
        name: 'GPT-5.2',
        vision: true,
        isDefault: false,
        note: '上一代模型，支持截图，输出稳定。',
      }),
    ]),
  }),
  Object.freeze({
    id: 'kimi',
    label: 'Kimi（月之暗面）',
    baseUrl: 'https://api.moonshot.cn/v1',
    aliases: Object.freeze([]),
    models: Object.freeze([
      Object.freeze({
        id: 'kimi-k3.1-pro',
        name: 'Kimi K3.1 Pro',
        vision: true,
        isDefault: true,
        note: '默认推荐：能力均衡，支持截图提问。',
      }),
      Object.freeze({
        id: 'kimi-k3.1-pro-highspeed',
        name: 'Kimi K3.1 Pro 高速版',
        vision: true,
        isDefault: false,
        note: '响应更快，支持截图，适合日常快速问答。',
      }),
      Object.freeze({
        id: 'kimi-k3',
        name: 'Kimi K3',
        vision: true,
        isDefault: false,
        note: '上一代模型，支持截图。',
      }),
    ]),
  }),
  Object.freeze({
    id: 'deepseek',
    label: 'DeepSeek（深度求索）',
    baseUrl: 'https://api.deepseek.com',
    aliases: Object.freeze(['https://api.deepseek.com/v1']),
    models: Object.freeze([
      Object.freeze({
        id: 'deepseek-flash',
        name: 'DeepSeek Flash',
        vision: true,
        isDefault: true,
        note: '默认推荐：速度快，支持截图提问。',
      }),
      Object.freeze({
        id: 'deepseek-v4-pro',
        name: 'DeepSeek V4 Pro',
        vision: false,
        isDefault: false,
        note: '能力更强，但仅支持文字，不能发送截图。',
      }),
    ]),
  }),
  Object.freeze({
    id: CUSTOM_PROVIDER_ID,
    label: '自定义接口（高级）',
    baseUrl: '',
    aliases: Object.freeze([]),
    models: Object.freeze([]),
  }),
]);

function normalizeBase(base) {
  if (typeof base !== 'string') return '';
  return base
    .trim()
    .toLowerCase()
    .replace(/\/chat\/completions$/i, '')
    .replace(/\/+$/, '');
}

export function getDefaultProviderId() {
  return 'openai';
}

export function isKnownProviderId(providerId) {
  return PROVIDERS.some((p) => p.id === providerId);
}

export function getProvider(providerId) {
  return PROVIDERS.find((p) => p.id === providerId) || null;
}

export function getModels(providerId) {
  const provider = getProvider(providerId);
  return provider ? provider.models : [];
}

export function getDefaultModel(providerId) {
  const models = getModels(providerId);
  const picked = models.find((m) => m.isDefault) || models[0];
  return picked ? picked.id : '';
}

export function getModelInfo(providerId, modelId) {
  const id = typeof modelId === 'string' ? modelId.trim() : '';
  if (!id) return null;
  if (providerId === CUSTOM_PROVIDER_ID) return null;
  const found = getModels(providerId).find((m) => m.id === id);
  return found || null;
}

export function modelSupportsVision(providerId, modelId) {
  const info = getModelInfo(providerId, modelId);
  return info ? info.vision === true : null;
}

export function isTextOnlyModel(providerId, modelId) {
  return modelSupportsVision(providerId, modelId) === false;
}

export function modelOptionLabel(model) {
  if (!model || typeof model !== 'object') return '';
  const tag = model.vision ? '支持截图' : '仅文字';
  return `${model.name} · ${tag}`;
}

export function inferProviderId(baseUrl) {
  const norm = normalizeBase(baseUrl);
  if (!norm) return CUSTOM_PROVIDER_ID;
  for (const provider of PROVIDERS) {
    if (provider.id === CUSTOM_PROVIDER_ID) continue;
    if (normalizeBase(provider.baseUrl) === norm) return provider.id;
    for (const alias of provider.aliases) {
      if (normalizeBase(alias) === norm) return provider.id;
    }
  }
  return CUSTOM_PROVIDER_ID;
}

export function checkModelAttachment({ provider, model, hasAttachment } = {}) {
  if (!hasAttachment) return { ok: true, error: '' };
  const info = getModelInfo(provider, model);
  if (!info || info.vision !== false) return { ok: true, error: '' };
  return {
    ok: false,
    error: `当前模型「${info.name}」（${info.id}）仅支持文字，不能发送截图。请在设置中切换到支持截图的模型，或移除截图后再发送；纯文字聊天不受影响。`,
  };
}

export function selectProvider(settings, providerId) {
  const base = settings && typeof settings === 'object' ? settings : {};
  const provider = getProvider(providerId);
  if (!provider || provider.id === CUSTOM_PROVIDER_ID) {
    return { ...base, provider: CUSTOM_PROVIDER_ID };
  }
  return {
    ...base,
    provider: provider.id,
    baseUrl: provider.baseUrl,
    model: getDefaultModel(provider.id),
  };
}

export function selectModel(settings, modelId) {
  const base = settings && typeof settings === 'object' ? settings : {};
  return { ...base, model: typeof modelId === 'string' ? modelId.trim() : '' };
}

export function applyAdvancedBaseUrl(settings, rawBaseUrl) {
  const base = settings && typeof settings === 'object' ? settings : {};
  const baseUrl = typeof rawBaseUrl === 'string' ? rawBaseUrl.trim() : '';
  if (!baseUrl) return { ...base, baseUrl: '' };
  return { ...base, baseUrl, provider: inferProviderId(baseUrl) };
}
