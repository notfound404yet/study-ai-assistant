import {
  CUSTOM_PROVIDER_ID,
  getDefaultModel,
  getDefaultProviderId,
  getProvider,
  inferProviderId,
  isKnownProviderId,
} from './providers.mjs';
import { DEFAULT_CAPTURE_QUALITY, normalizeCaptureQuality } from './geometry.mjs';

export const PLUGIN_ID = 'study-ai-assistant';
export const SECRET_ID = 'study-ai-assistant-api-key';
export const DEFAULT_PROVIDER_ID = getDefaultProviderId();
export const DEFAULT_BASE_URL = getProvider(DEFAULT_PROVIDER_ID).baseUrl;
export const DEFAULT_MODEL = getDefaultModel(DEFAULT_PROVIDER_ID);

export const DEFAULT_SETTINGS = Object.freeze({
  provider: DEFAULT_PROVIDER_ID,
  baseUrl: DEFAULT_BASE_URL,
  model: DEFAULT_MODEL,
  showFullscreenButton: true,
  showRegionButton: true,
  allowInsecureHttp: false,
  captureQuality: DEFAULT_CAPTURE_QUALITY,
  orb: Object.freeze({ side: 'right', ratio: 0.5 }),
});

const MASK_BULLETS = '\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022';
const REDACTED = '[\u5df2\u9690\u85cf]';

function numOr(v, fallback) {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

export function normalizeSettings(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const rawOrb = r.orb && typeof r.orb === 'object' ? r.orb : {};
  const side = rawOrb.side === 'left' ? 'left' : 'right';
  const ratio = Math.min(1, Math.max(0, numOr(rawOrb.ratio, DEFAULT_SETTINGS.orb.ratio)));
  const legacyButtonsOff = r.showScreenshotButtons === false;
  const rawBaseUrl = typeof r.baseUrl === 'string' ? r.baseUrl.trim() : '';
  const baseUrl = rawBaseUrl || DEFAULT_SETTINGS.baseUrl;
  let provider;
  if (!rawBaseUrl) provider = inferProviderId(baseUrl);
  else if (isKnownProviderId(r.provider)) provider = r.provider;
  else provider = inferProviderId(rawBaseUrl);
  let model = typeof r.model === 'string' ? r.model.trim() : '';
  if (!model && provider !== CUSTOM_PROVIDER_ID) model = getDefaultModel(provider);
  return {
    provider,
    baseUrl,
    model,
    showFullscreenButton: typeof r.showFullscreenButton === 'boolean' ? r.showFullscreenButton : !legacyButtonsOff,
    showRegionButton: typeof r.showRegionButton === 'boolean' ? r.showRegionButton : !legacyButtonsOff,
    allowInsecureHttp: r.allowInsecureHttp === true,
    captureQuality: normalizeCaptureQuality(r.captureQuality),
    orb: { side, ratio },
  };
}

export function serializeSettings(settings) {
  const s = normalizeSettings(settings);
  return {
    provider: s.provider,
    baseUrl: s.baseUrl,
    model: s.model,
    showFullscreenButton: s.showFullscreenButton,
    showRegionButton: s.showRegionButton,
    allowInsecureHttp: s.allowInsecureHttp,
    captureQuality: s.captureQuality,
    orb: { side: s.orb.side, ratio: s.orb.ratio },
  };
}

export function maskSecret(secret) {
  if (typeof secret !== 'string') return '';
  const s = secret.trim();
  if (!s) return '';
  if (s.length < 12) return MASK_BULLETS;
  const m = /^([A-Za-z]{1,6}-)/.exec(s);
  const prefix = m ? m[1] : '';
  return `${prefix}${MASK_BULLETS}${s.slice(-4)}`;
}

export function isMaskedValue(value) {
  return typeof value === 'string' && /[\u2022\u25cf]|\*{3,}/.test(value);
}

export function classifyKeyInput(input) {
  if (typeof input !== 'string') return { action: 'noop' };
  const trimmed = input.trim();
  if (!trimmed) return { action: 'noop' };
  if (isMaskedValue(input)) return { action: 'invalid', reason: 'masked' };
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return { action: 'invalid', reason: 'control' };
  if (/\s/.test(trimmed)) return { action: 'invalid', reason: 'whitespace' };
  if (trimmed.length > 4096) return { action: 'invalid', reason: 'too-long' };
  return { action: 'replace', value: trimmed };
}

export function isLocalHostname(hostname) {
  if (typeof hostname !== 'string') return false;
  let h = hostname.trim().toLowerCase();
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);
  if (!h) return false;
  if (h === 'localhost' || h === '127.0.0.1' || h === '::1') return true;
  if (h.endsWith('.localhost')) return true;
  return false;
}

export function validateBaseUrl(raw, options = {}) {
  const allowInsecureHttp = options.allowInsecureHttp === true;
  if (typeof raw !== 'string' || !raw.trim()) {
    return { ok: false, url: '', error: '\u8bf7\u586b\u5199 Base URL' };
  }
  const trimmed = raw.trim();
  if (/\s/.test(trimmed)) {
    return { ok: false, url: '', error: 'Base URL \u4e0d\u80fd\u5305\u542b\u7a7a\u767d\u5b57\u7b26' };
  }
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
    return { ok: false, url: '', error: 'Base URL \u9700\u8981\u4ee5 https:// \u5f00\u5934' };
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, url: '', error: 'Base URL \u683c\u5f0f\u65e0\u6548' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, url: '', error: 'Base URL \u4ec5\u652f\u6301 http \u6216 https' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, url: '', error: 'Base URL \u4e0d\u80fd\u5305\u542b\u7528\u6237\u540d\u6216\u5bc6\u7801' };
  }
  if (!parsed.hostname) {
    return { ok: false, url: '', error: 'Base URL \u683c\u5f0f\u65e0\u6548' };
  }
  if (parsed.protocol === 'http:' && !isLocalHostname(parsed.hostname) && !allowInsecureHttp) {
    return {
      ok: false,
      url: '',
      error: '\u9664\u672c\u673a\u5916\u8bf7\u4f7f\u7528 HTTPS\u3002\u82e5\u786e\u5b9e\u9700\u8981\u5c40\u57df\u7f51 HTTP\uff0c\u8bf7\u5728\u8bbe\u7f6e\u4e2d\u5f00\u542f\u300c\u5141\u8bb8\u4e0d\u5b89\u5168 HTTP\u300d',
    };
  }
  const path = parsed.pathname.replace(/\/+$/, '');
  const cleaned = `${parsed.protocol}//${parsed.host}${path === '/' ? '' : path}`;
  return { ok: true, url: cleaned, error: '' };
}

export function chatEndpointFor(baseUrl) {
  const base = typeof baseUrl === 'string' ? baseUrl.trim().replace(/\/+$/, '') : '';
  if (!base) return '';
  if (/\/chat\/completions$/i.test(base)) return base;
  return `${base}/chat/completions`;
}

export function validateRequestConfig(config = {}) {
  const errors = [];
  const base = validateBaseUrl(config.baseUrl, { allowInsecureHttp: config.allowInsecureHttp === true });
  if (!base.ok) errors.push(base.error);
  const model = typeof config.model === 'string' ? config.model.trim() : '';
  if (!model) errors.push('\u8bf7\u5728\u8bbe\u7f6e\u4e2d\u586b\u5199\u6a21\u578b ID');
  else if (/\s/.test(model)) errors.push('\u6a21\u578b ID \u4e0d\u80fd\u5305\u542b\u7a7a\u767d\u5b57\u7b26');
  const apiKey = typeof config.apiKey === 'string' ? config.apiKey.trim() : '';
  if (!apiKey) errors.push('\u8bf7\u5728\u8bbe\u7f6e\u4e2d\u586b\u5199 API Key');
  return {
    ok: errors.length === 0,
    errors,
    endpoint: base.ok ? chatEndpointFor(base.url) : '',
    baseUrl: base.ok ? base.url : '',
    model,
  };
}

export function redactText(text, secrets = []) {
  let s = typeof text === 'string' ? text : String(text ?? '');
  const list = (Array.isArray(secrets) ? secrets : [secrets])
    .filter((x) => typeof x === 'string' && x.trim().length >= 4)
    .map((x) => x.trim())
    .sort((a, b) => b.length - a.length);
  for (const secret of list) {
    s = s.split(secret).join(REDACTED);
  }
  s = s.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{4,}/gi, `$1${REDACTED}`);
  s = s.replace(/(Authorization\s*[:=]\s*)(["']?)[^\s"',;}]+/gi, `$1$2${REDACTED}`);
  s = s.replace(/\bsk-[A-Za-z0-9_-]{6,}/g, REDACTED);
  s = s.replace(/\b(api[_-]?key|apikey|access[_-]?token|x-api-key|secret)\b(\s*["']?\s*[:=]\s*["']?)[^\s"',;}&]+/gi, `$1$2${REDACTED}`);
  return s;
}

export function sanitizeErrorForLog(error, secrets = []) {
  let raw = '';
  if (error && typeof error === 'object') {
    raw = typeof error.message === 'string' && error.message ? error.message : String(error);
  } else {
    raw = String(error ?? '');
  }
  raw = raw.replace(/\s+/g, ' ').trim();
  const redacted = redactText(raw, secrets);
  return redacted.length > 500 ? `${redacted.slice(0, 500)}\u2026` : redacted;
}
