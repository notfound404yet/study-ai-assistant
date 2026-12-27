import { CAPTURE_LIMITS } from './geometry.mjs';
import { isImageDataUrl } from './chat.mjs';

export const IMPORT_MAX_BYTES = 32 * 1024 * 1024;
export const IMPORT_ALLOWED_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
export const IMPORT_ACCEPT = IMPORT_ALLOWED_TYPES.join(',');
export const IMPORT_LABEL = '导入图片';
export const IMPORT_KIND = 'import';
export const IMPORT_ERROR_PREFIX = '导入失败：';

const ERR_NO_FILE = `${IMPORT_ERROR_PREFIX}未选择图片`;
const ERR_BAD_TYPE = `${IMPORT_ERROR_PREFIX}仅支持 PNG、JPEG 或 WebP 图片`;
const ERR_EMPTY = `${IMPORT_ERROR_PREFIX}图片文件为空`;
const ERR_TOO_LARGE = `${IMPORT_ERROR_PREFIX}图片大小超过 32MB，请先裁剪或压缩后再导入`;
const ERR_NO_READER = `${IMPORT_ERROR_PREFIX}当前环境不支持读取图片`;
const ERR_NO_DECODER = `${IMPORT_ERROR_PREFIX}当前环境不支持解码图片`;
const ERR_READ_FAILED = `${IMPORT_ERROR_PREFIX}读取图片失败，请重试`;
const ERR_READ_ABORTED = `${IMPORT_ERROR_PREFIX}读取图片已取消`;
const ERR_DECODE_FAILED = `${IMPORT_ERROR_PREFIX}图片无法解码，请确认是有效的 PNG、JPEG 或 WebP 图片`;
const ERR_PROCESS_FAILED = `${IMPORT_ERROR_PREFIX}图片处理失败，请重试`;
const ERR_BAD_DATA_URL = `${IMPORT_ERROR_PREFIX}无法生成有效的图片数据`;

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function fail(message) {
  return { ok: false, error: message };
}

export function validateImportFile(file) {
  if (!file || typeof file !== 'object') return fail(ERR_NO_FILE);
  const rawType = typeof file.type === 'string' ? file.type.trim().toLowerCase() : '';
  if (!IMPORT_ALLOWED_TYPES.includes(rawType)) return fail(ERR_BAD_TYPE);
  const size = file.size;
  if (typeof size !== 'number' || !Number.isFinite(size) || size <= 0) return fail(ERR_EMPTY);
  if (size > IMPORT_MAX_BYTES) return fail(ERR_TOO_LARGE);
  return { ok: true, mime: rawType };
}

export function computeImportedSize(width, height, limits = CAPTURE_LIMITS) {
  const w = Number(width);
  const h = Number(height);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    return { width: 0, height: 0, scaled: false };
  }
  if (limits === false) {
    return { width: Math.floor(w), height: Math.floor(h), scaled: false };
  }
  const maxSide = Math.max(1, Number(limits && Number.isFinite(limits.maxSide) ? limits.maxSide : CAPTURE_LIMITS.maxSide));
  const maxPixels = Math.max(1, Number(limits && Number.isFinite(limits.maxPixels) ? limits.maxPixels : CAPTURE_LIMITS.maxPixels));
  const scale = Math.min(1, maxSide / Math.max(w, h), Math.sqrt(maxPixels / (w * h)));
  if (!(scale < 1)) {
    return { width: Math.floor(w), height: Math.floor(h), scaled: false };
  }
  const outW = Math.max(1, Math.floor(w * scale));
  const outH = Math.max(1, Math.floor(h * scale));
  return { width: outW, height: outH, scaled: true };
}

export function buildImportedAttachment({ dataUrl, width, height }) {
  return {
    dataUrl,
    width,
    height,
    kind: IMPORT_KIND,
    label: IMPORT_LABEL,
  };
}

function readFileAsDataUrl(file, ReaderImpl) {
  return new Promise((resolve, reject) => {
    let reader;
    try {
      reader = new ReaderImpl();
    } catch {
      reject(new Error(ERR_READ_FAILED));
      return;
    }
    let settled = false;
    const cleanup = () => {
      settled = true;
      reader.onload = null;
      reader.onerror = null;
      reader.onabort = null;
    };
    reader.onload = () => {
      if (settled) return;
      const result = reader.result;
      cleanup();
      if (typeof result !== 'string' || result.length === 0) {
        reject(new Error(ERR_READ_FAILED));
        return;
      }
      resolve(result);
    };
    reader.onerror = () => {
      if (settled) return;
      cleanup();
      reject(new Error(ERR_READ_FAILED));
    };
    reader.onabort = () => {
      if (settled) return;
      cleanup();
      reject(new Error(ERR_READ_ABORTED));
    };
    try {
      reader.readAsDataURL(file);
    } catch {
      if (settled) return;
      cleanup();
      reject(new Error(ERR_READ_FAILED));
    }
  });
}

function decodeImage(dataUrl, ImageImpl) {
  return new Promise((resolve, reject) => {
    let img;
    try {
      img = new ImageImpl();
    } catch {
      reject(new Error(ERR_DECODE_FAILED));
      return;
    }
    let settled = false;
    const cleanup = () => {
      img.onload = null;
      img.onerror = null;
    };
    img.onload = () => {
      if (settled) return;
      settled = true;
      cleanup();
      const width = Number(img.naturalWidth || img.width || 0);
      const height = Number(img.naturalHeight || img.height || 0);
      if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
        reject(new Error(ERR_DECODE_FAILED));
        return;
      }
      resolve({ img, width, height });
    };
    img.onerror = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(ERR_DECODE_FAILED));
    };
    try {
      img.src = dataUrl;
    } catch {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(ERR_DECODE_FAILED));
    }
  });
}

function encodeCanvas(doc, img, width, height, mime) {
  let canvas;
  try {
    canvas = doc.createElement('canvas');
  } catch {
    throw new Error(ERR_PROCESS_FAILED);
  }
  if (!canvas) throw new Error(ERR_PROCESS_FAILED);
  try {
    canvas.width = width;
    canvas.height = height;
  } catch {
    throw new Error(ERR_PROCESS_FAILED);
  }
  let ctx;
  try {
    ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
  } catch {
    ctx = null;
  }
  if (!ctx || typeof ctx.drawImage !== 'function') throw new Error(ERR_PROCESS_FAILED);
  try {
    ctx.drawImage(img, 0, 0, width, height);
  } catch {
    throw new Error(ERR_DECODE_FAILED);
  }
  let out;
  try {
    out = mime === 'image/png' ? canvas.toDataURL('image/png') : canvas.toDataURL(mime, 0.92);
  } catch {
    throw new Error(ERR_PROCESS_FAILED);
  }
  if (!isImageDataUrl(out)) throw new Error(ERR_BAD_DATA_URL);
  return out;
}

export async function importImageFile(file, deps = {}) {
  const d = deps && typeof deps === 'object' ? deps : {};
  const validation = validateImportFile(file);
  if (!validation.ok) throw new Error(validation.error);
  const mime = validation.mime;

  const ReaderImpl = hasOwn(d, 'FileReaderImpl') ? d.FileReaderImpl : (typeof FileReader !== 'undefined' ? FileReader : null);
  if (typeof ReaderImpl !== 'function') throw new Error(ERR_NO_READER);
  const ImageImpl = hasOwn(d, 'ImageImpl') ? d.ImageImpl : (typeof Image !== 'undefined' ? Image : null);
  if (typeof ImageImpl !== 'function') throw new Error(ERR_NO_DECODER);
  const doc = hasOwn(d, 'doc') ? d.doc : (typeof document !== 'undefined' ? document : null);
  if (!doc || typeof doc.createElement !== 'function') throw new Error(ERR_PROCESS_FAILED);
  const limits = hasOwn(d, 'limits') ? d.limits : CAPTURE_LIMITS;

  const dataUrl = await readFileAsDataUrl(file, ReaderImpl);
  const decoded = await decodeImage(dataUrl, ImageImpl);
  const size = computeImportedSize(decoded.width, decoded.height, limits);
  if (!(size.width > 0) || !(size.height > 0)) throw new Error(ERR_DECODE_FAILED);
  const out = encodeCanvas(doc, decoded.img, size.width, size.height, mime);
  return buildImportedAttachment({ dataUrl: out, width: size.width, height: size.height });
}
