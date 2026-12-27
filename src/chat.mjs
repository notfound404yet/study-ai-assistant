import { redactText } from './config.mjs';

export const MAX_HISTORY_MESSAGES = 10;
export const MAX_HISTORY_CHARS = 8000;
export const MAX_MESSAGE_CHARS = 4000;
export const MAX_INPUT_CHARS = 8000;
export const MAX_IMAGES_PER_REQUEST = 1;
export const REQUEST_TIMEOUT_MS = 120000;

export const IMAGE_DATA_URL_RE = /^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/i;

function escapeTagInner(inner) {
  return inner.replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeInlineHtml(line) {
  let out = '';
  let i = 0;
  const n = line.length;
  while (i < n) {
    const ch = line[i];
    if (ch === '`') {
      let run = 1;
      while (i + run < n && line[i + run] === '`') run++;
      let j = i + run;
      let close = -1;
      while (j < n) {
        if (line[j] === '`') {
          let r = 1;
          while (j + r < n && line[j + r] === '`') r++;
          if (r === run) {
            close = j;
            break;
          }
          j += r;
        } else {
          j++;
        }
      }
      if (close >= 0) {
        out += line.slice(i, close + run);
        i = close + run;
        continue;
      }
      out += line.slice(i, i + run);
      i += run;
      continue;
    }
    if (ch === '<' && i + 1 < n && /[A-Za-z/!?]/.test(line[i + 1])) {
      const limit = Math.min(n, i + 501);
      const gt = line.indexOf('>', i + 1);
      if (gt !== -1 && gt < limit) {
        out += `&lt;${escapeTagInner(line.slice(i + 1, gt))}&gt;`;
        i = gt + 1;
        continue;
      }
    }
    out += ch;
    i++;
  }
  return out;
}

export function sanitizeModelMarkdown(text) {
  const s = typeof text === 'string' ? text : '';
  const lines = s.split('\n');
  const out = [];
  let fenceChar = '';
  let fenceLen = 0;
  for (const line of lines) {
    const m = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (!fenceChar) {
      if (m) {
        fenceChar = m[1][0];
        fenceLen = m[1].length;
        out.push(line);
        continue;
      }
      out.push(escapeInlineHtml(line));
    } else {
      out.push(line);
      if (m && m[1][0] === fenceChar && m[1].length >= fenceLen) {
        const rest = line.slice(line.indexOf(m[1]) + m[1].length);
        if (!rest.trim()) {
          fenceChar = '';
          fenceLen = 0;
        }
      }
    }
  }
  return out.join('\n');
}

export function trimHistory(entries, options = {}) {
  const maxMessages = Number.isFinite(options.maxMessages) && options.maxMessages > 0 ? Math.floor(options.maxMessages) : MAX_HISTORY_MESSAGES;
  const maxChars = Number.isFinite(options.maxChars) && options.maxChars > 0 ? Math.floor(options.maxChars) : MAX_HISTORY_CHARS;
  const maxMessageChars = Number.isFinite(options.maxMessageChars) && options.maxMessageChars > 0 ? Math.floor(options.maxMessageChars) : MAX_MESSAGE_CHARS;
  const list = Array.isArray(entries) ? entries : [];
  const kept = [];
  let total = 0;
  for (let i = list.length - 1; i >= 0; i--) {
    const e = list[i];
    if (!e || typeof e !== 'object') continue;
    if (e.role !== 'user' && e.role !== 'assistant') continue;
    if (typeof e.text !== 'string') continue;
    let text = e.text.trim();
    if (!text) continue;
    if (kept.length >= maxMessages) break;
    if (text.length > maxMessageChars) {
      text = `${text.slice(0, Math.max(1, maxMessageChars - 1)).trimEnd()}\u2026`;
    }
    if (total + text.length > maxChars) {
      if (kept.length === 0 && maxChars >= 1) {
        text = maxChars > 1 ? `${text.slice(0, maxChars - 1).trimEnd()}\u2026` : text.slice(0, 1);
        kept.push({ role: e.role, text });
      }
      break;
    }
    kept.push({ role: e.role, text });
    total += text.length;
  }
  kept.reverse();
  while (kept.length && kept[0].role === 'assistant') kept.shift();
  return kept;
}

export function isImageDataUrl(value) {
  return typeof value === 'string' && IMAGE_DATA_URL_RE.test(value.trim());
}

export function buildChatPayload({ model, history, userText, imageDataUrls } = {}) {
  const m = typeof model === 'string' ? model.trim() : '';
  if (!m) throw new Error('\u7f3a\u5c11\u6a21\u578b ID');
  const text = typeof userText === 'string' ? userText.trim() : '';
  const rawImages = Array.isArray(imageDataUrls) ? imageDataUrls : imageDataUrls ? [imageDataUrls] : [];
  const images = rawImages.filter(isImageDataUrl).map((x) => x.trim()).slice(0, MAX_IMAGES_PER_REQUEST);
  if (!text && images.length === 0) throw new Error('\u8bf7\u8f93\u5165\u5185\u5bb9\u6216\u6dfb\u52a0\u622a\u56fe');

  const messages = trimHistory(history).map((h) => ({ role: h.role, content: h.text }));
  let content = text;
  if (images.length > 0) {
    const parts = [];
    if (text) parts.push({ type: 'text', text });
    for (const url of images) parts.push({ type: 'image_url', image_url: { url } });
    content = parts;
  }
  messages.push({ role: 'user', content });
  return { model: m, messages, stream: false };
}

export function canSend({ text, hasAttachment, isSending } = {}) {
  if (isSending) return { ok: false, reason: 'sending' };
  const t = typeof text === 'string' ? text.trim() : '';
  if (!t && !hasAttachment) return { ok: false, reason: 'empty' };
  if (t.length > MAX_INPUT_CHARS) return { ok: false, reason: 'too-long' };
  return { ok: true, reason: '' };
}

function extractContentText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    let out = '';
    for (const part of content) {
      if (typeof part === 'string') out += part;
      else if (part && typeof part === 'object' && (part.type === 'text' || part.type === 'output_text') && typeof part.text === 'string') {
        out += part.text;
      }
    }
    return out;
  }
  if (content && typeof content === 'object' && typeof content.text === 'string') return content.text;
  return '';
}

function extractErrorMessage(data) {
  if (!data || typeof data !== 'object') return '';
  const e = data.error;
  if (typeof e === 'string') return e;
  if (e && typeof e === 'object' && typeof e.message === 'string') return e.message;
  if (typeof data.message === 'string') return data.message;
  return '';
}

export function parseChatResponse(data, secrets = []) {
  if (!data || typeof data !== 'object') {
    return { ok: false, error: '\u670d\u52a1\u5546\u8fd4\u56de\u4e86\u65e0\u6cd5\u89e3\u6790\u7684\u54cd\u5e94' };
  }
  if (data.error) {
    const msg = extractErrorMessage(data);
    const safe = redactText(msg || '\u672a\u77e5\u9519\u8bef', secrets).slice(0, 300);
    return { ok: false, error: `\u670d\u52a1\u5546\u8fd4\u56de\u9519\u8bef\uff1a${safe}` };
  }
  const choices = Array.isArray(data.choices) ? data.choices : [];
  if (choices.length === 0) {
    return { ok: false, error: '\u670d\u52a1\u5546\u8fd4\u56de\u4e86\u7a7a\u7684\u54cd\u5e94' };
  }
  const choice = choices[0] && typeof choices[0] === 'object' ? choices[0] : {};
  let text = '';
  if (choice.message && typeof choice.message === 'object') text = extractContentText(choice.message.content);
  if (!text && typeof choice.text === 'string') text = choice.text;
  if (!text.trim()) {
    return { ok: false, error: '\u670d\u52a1\u5546\u8fd4\u56de\u4e86\u7a7a\u5185\u5bb9' };
  }
  return { ok: true, text };
}

export function describeHttpError(status, bodyText, secrets = []) {
  const code = Number.isFinite(status) ? Math.round(status) : 0;
  let detail = '';
  if (typeof bodyText === 'string' && bodyText.trim()) {
    try {
      const parsed = JSON.parse(bodyText);
      detail = extractErrorMessage(parsed) || (typeof parsed === 'object' ? '' : String(parsed));
    } catch {
      detail = bodyText;
    }
  }
  detail = redactText(detail.replace(/\s+/g, ' ').trim(), secrets);
  if (detail.length > 300) detail = `${detail.slice(0, 300)}\u2026`;

  let base = `\u8bf7\u6c42\u5931\u8d25\uff08HTTP ${code}\uff09`;
  if (code === 400) base = '\u8bf7\u6c42\u53c2\u6570\u6709\u8bef\uff08HTTP 400\uff09';
  else if (code === 401) base = 'API Key \u65e0\u6548\u6216\u5df2\u8fc7\u671f\uff08HTTP 401\uff09\uff0c\u8bf7\u5728\u8bbe\u7f6e\u4e2d\u68c0\u67e5 API Key';
  else if (code === 402) base = '\u8d26\u6237\u4f59\u989d\u4e0d\u8db3\uff08HTTP 402\uff09\uff0c\u8bf7\u5230\u670d\u52a1\u5546\u63a7\u5236\u53f0\u5145\u503c\u540e\u91cd\u8bd5';
  else if (code === 403) base = '\u6ca1\u6709\u8bbf\u95ee\u6743\u9650\uff08HTTP 403\uff09\uff0c\u8bf7\u68c0\u67e5 API Key \u6743\u9650\u6216\u6a21\u578b\u662f\u5426\u53ef\u7528';
  else if (code === 404) base = '\u63a5\u53e3\u6216\u6a21\u578b\u4e0d\u5b58\u5728\uff08HTTP 404\uff09\uff0c\u8bf7\u68c0\u67e5 Base URL \u548c\u6a21\u578b ID';
  else if (code === 408 || code === 504) base = `\u8bf7\u6c42\u8d85\u65f6\uff08HTTP ${code}\uff09\uff0c\u8bf7\u7a0d\u540e\u91cd\u8bd5`;
  else if (code === 413) base = '\u8bf7\u6c42\u5185\u5bb9\u8fc7\u5927\uff08HTTP 413\uff09';
  else if (code === 429) base = '\u8bf7\u6c42\u8fc7\u4e8e\u9891\u7e41\u6216\u989d\u5ea6\u4e0d\u8db3\uff08HTTP 429\uff09\uff0c\u8bf7\u7a0d\u540e\u91cd\u8bd5';
  else if (code >= 500) base = `\u670d\u52a1\u5546\u6682\u65f6\u4e0d\u53ef\u7528\uff08HTTP ${code}\uff09\uff0c\u8bf7\u7a0d\u540e\u91cd\u8bd5`;

  const full = detail ? `${base}\uff1a${detail}` : base;
  return redactText(full, secrets);
}

export function withTimeout(promise, ms, message = '\u8bf7\u6c42\u8d85\u65f6', onTimeout) {
  const limit = Number.isFinite(ms) && ms > 0 ? ms : REQUEST_TIMEOUT_MS;
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        if (typeof onTimeout === 'function') onTimeout();
      } catch {
        // ignore
      }
      reject(new Error(message));
    }, limit);
    Promise.resolve(promise).then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

export function buildAuthHeaders(apiKey) {
  const key = typeof apiKey === 'string' ? apiKey.trim() : '';
  return {
    Authorization: `Bearer ${key}`,
    Accept: 'application/json',
  };
}

export function shouldSendOnEnter(e) {
  if (!e || typeof e !== 'object') return false;
  if (e.isComposing || e.keyCode === 229 || e.key === 'Process') return false;
  if (e.key !== 'Enter') return false;
  if (e.shiftKey || e.altKey) return false;
  return true;
}
