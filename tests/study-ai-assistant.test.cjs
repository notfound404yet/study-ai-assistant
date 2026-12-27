'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test, before } = require('node:test');

let G;
let C;
let A;
let P;
let S;
let K;
let I;
let D;

before(async () => {
  G = await import('../src/geometry.mjs');
  C = await import('../src/config.mjs');
  A = await import('../src/chat.mjs');
  P = await import('../src/providers.mjs');
  S = await import('../src/swipe.mjs');
  K = await import('../src/capture.mjs');
  I = await import('../src/import.mjs');
  D = await import('../src/dom.mjs');
});

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `expected ${a} ≈ ${b}`);
const view = (w = 1200, h = 800, left = 0, top = 0) => ({ left, top, width: w, height: h });

/* ================= geometry ================= */

test('safe area: no occluders equals the viewport', () => {
  const safe = G.computeSafeArea(view(1200, 800, 10, 20), []);
  assert.deepEqual(safe, { left: 10, top: 20, right: 1210, bottom: 820, width: 1200, height: 800 });
});

test('safe area: left/right drawers shrink the remaining center', () => {
  const safe = G.computeSafeArea(view(1200, 800), [
    { side: 'left', edge: 280 },
    { side: 'right', edge: 980 },
  ]);
  assert.equal(safe.left, 280);
  assert.equal(safe.right, 980);
  assert.equal(safe.width, 700);
});

test('safe area: max occluder edge wins per side and non-overlapping edges are clamped', () => {
  const safe = G.computeSafeArea(view(1200, 800), [
    { side: 'left', edge: 200 },
    { side: 'left', edge: 320 },
    { side: 'left', edge: -50 },
    { side: 'right', edge: 5000 },
  ]);
  assert.equal(safe.left, 320);
  assert.equal(safe.right, 1200);
  assert.equal(safe.width, 880);
});

test('safe area: minWidth is honoured by cutting right then left inset', () => {
  const safe = G.computeSafeArea(view(1000, 800), [
    { side: 'left', edge: 400 },
    { side: 'right', edge: 700 },
  ], { minWidth: 400 });
  assert.equal(safe.width, 400);
  assert.equal(safe.left, 400);
  assert.equal(safe.right, 800);
});

test('safe area: minWidth larger than view clamps to view width', () => {
  const safe = G.computeSafeArea(view(300, 500), [{ side: 'left', edge: 200 }], { minWidth: 600 });
  assert.equal(safe.left, 0);
  assert.equal(safe.right, 300);
  assert.equal(safe.width, 300);
});

test('orb rect: side and ratio placement', () => {
  const safe = G.computeSafeArea(view(1200, 800), []);
  const right = G.computeOrbRect({ side: 'right', ratio: 0.5, safeArea: safe });
  assert.equal(right.left, 1200 - 8 - 48);
  close(right.top, 8 + (800 - 16 - 48) * 0.5);
  assert.equal(right.width, 48);
  const left = G.computeOrbRect({ side: 'left', ratio: 0, safeArea: safe });
  assert.equal(left.left, 8);
  assert.equal(left.top, 8);
  const bottom = G.computeOrbRect({ side: 'left', ratio: 1, safeArea: safe });
  assert.equal(bottom.top, 800 - 8 - 48);
});

test('orb rect: invalid ratio falls back to 0.5 and out-of-range clamps', () => {
  const safe = G.computeSafeArea(view(1200, 800), []);
  const bad = G.computeOrbRect({ side: 'right', ratio: NaN, safeArea: safe });
  close(bad.top, 8 + (800 - 16 - 48) * 0.5);
  const big = G.computeOrbRect({ side: 'right', ratio: 9, safeArea: safe });
  assert.equal(big.top, 800 - 8 - 48);
  const neg = G.computeOrbRect({ side: 'right', ratio: -3, safeArea: safe });
  assert.equal(neg.top, 8);
});

test('orb rect: narrow safe area still stays inside it', () => {
  const safe = { left: 100, top: 0, right: 180, bottom: 60, width: 80, height: 60 };
  const r = G.computeOrbRect({ side: 'right', ratio: 0.5, safeArea: safe });
  assert.ok(r.left >= 100 && r.left + r.width <= 180, `left ${r.left}`);
  assert.ok(r.top >= 0 && r.top + r.height <= 60, `top ${r.top}`);
});

test('clampOrbTopLeft keeps the orb inside margins', () => {
  const safe = { left: 100, top: 50, right: 1100, bottom: 850, width: 1000, height: 800 };
  assert.deepEqual(G.clampOrbTopLeft({ left: -50, top: -50, safeArea: safe }), { left: 108, top: 58 });
  assert.deepEqual(G.clampOrbTopLeft({ left: 5000, top: 5000, safeArea: safe }), { left: 1100 - 8 - 48, top: 850 - 8 - 48 });
  assert.deepEqual(G.clampOrbTopLeft({ left: 500, top: 300, safeArea: safe }), { left: 500, top: 300 });
});

test('snapOrbPosition picks the nearest side and keeps vertical ratio', () => {
  const safe = G.computeSafeArea(view(1200, 800), []);
  const fromLeft = G.snapOrbPosition({ left: 300, top: 8 + (800 - 16 - 48) * 0.25, safeArea: safe });
  assert.equal(fromLeft.side, 'left');
  close(fromLeft.ratio, 0.25, 1e-4);
  const fromRight = G.snapOrbPosition({ left: 900, top: 744, safeArea: safe });
  assert.equal(fromRight.side, 'right');
  assert.equal(fromRight.ratio, 1);
  const above = G.snapOrbPosition({ left: 900, top: -20, safeArea: safe });
  assert.equal(above.ratio, 0);
});

test('snap then compute round-trips to the same position', () => {
  const safe = G.computeSafeArea(view(1000, 700), [{ side: 'left', edge: 200 }]);
  const snapped = G.snapOrbPosition({ left: 101, top: 240.4, safeArea: safe });
  const rect = G.computeOrbRect({ side: snapped.side, ratio: snapped.ratio, safeArea: safe });
  assert.equal(rect.left, 200 + 8);
  close(rect.top, 240.4, 0.02);
});

test('isTap uses the drag threshold', () => {
  assert.equal(G.isTap(0, 0), true);
  assert.equal(G.isTap(3, 4), true);
  assert.equal(G.isTap(6, 0), true);
  assert.equal(G.isTap(6.01, 0), false);
  assert.equal(G.isTap(-10, 0), false);
  assert.equal(G.isTap(5, 5, 10), true);
});

test('panel layout: left panel respects the left gutter of the active document', () => {
  const safe = G.computeSafeArea(view(1200, 800), []);
  const doc = { left: 320, top: 0, width: 880, height: 800 };
  const layout = G.computePanelLayout({ side: 'left', safeArea: safe, docRect: doc });
  assert.equal(layout.side, 'left');
  assert.equal(layout.left, 8);
  assert.equal(layout.width, 312);
  assert.equal(layout.top, 8);
  assert.equal(layout.height, 784);
});

test('panel layout: right panel sits opposite the active document gutter', () => {
  const safe = G.computeSafeArea(view(1200, 800), []);
  const doc = { left: 200, top: 0, width: 600, height: 800 };
  const layout = G.computePanelLayout({ side: 'right', safeArea: safe, docRect: doc });
  assert.equal(layout.side, 'right');
  assert.equal(layout.width, 392);
  assert.equal(layout.left, 800);
});

test('panel layout: clamps gutter width to 280..480 and falls back to 360', () => {
  const safe = G.computeSafeArea(view(1200, 800), []);
  const narrow = G.computePanelLayout({ side: 'left', safeArea: safe, docRect: { left: 120, width: 900 } });
  assert.equal(narrow.width, 280);
  const wide = G.computePanelLayout({ side: 'left', safeArea: safe, docRect: { left: 800, width: 400 } });
  assert.equal(wide.width, 480);
  const none = G.computePanelLayout({ side: 'right', safeArea: safe, docRect: null });
  assert.equal(none.width, 360);
  assert.equal(none.left, 1200 - 8 - 360);
  const zeroDoc = G.computePanelLayout({ side: 'right', safeArea: safe, docRect: { left: 0, width: 0 } });
  assert.equal(zeroDoc.width, 360);
});

test('panel layout: safe area from drawers limits max width and keeps panel inside', () => {
  const safe = G.computeSafeArea(view(1200, 800), [{ side: 'left', edge: 300 }, { side: 'right', edge: 900 }]);
  assert.equal(safe.width, 600);
  const doc = { left: 300, width: 600 };
  const layout = G.computePanelLayout({ side: 'left', safeArea: safe, docRect: doc });
  assert.equal(layout.width, 280);
  assert.equal(layout.left, 308);
  const narrowSafe = { left: 0, top: 10, right: 260, bottom: 810, width: 260, height: 800 };
  const small = G.computePanelLayout({ side: 'left', safeArea: narrowSafe, docRect: null });
  assert.equal(small.width, 244);
  assert.equal(small.left, 8);
  assert.equal(small.top, 18);
  assert.equal(small.height, 784);
});

test('panel layout: right panel with offset visual viewport', () => {
  const safe = { left: 100, top: 40, right: 700, bottom: 640, width: 600, height: 600 };
  const layout = G.computePanelLayout({ side: 'right', safeArea: safe, docRect: { left: 100, width: 200 } });
  assert.equal(layout.width, 392);
  assert.equal(layout.left, 300);
  assert.equal(layout.top, 48);
});

test('rectFromPoints normalises reversed drags', () => {
  assert.deepEqual(G.rectFromPoints({ x: 300, y: 250 }, { x: 100, y: 50 }), { left: 100, top: 50, width: 200, height: 200 });
});

test('clampRectToBounds shifts and shrinks rectangles', () => {
  const bounds = { left: 0, top: 0, width: 500, height: 400 };
  assert.deepEqual(G.clampRectToBounds({ left: -50, top: -20, width: 100, height: 100 }, bounds), { left: 0, top: 0, width: 100, height: 100 });
  assert.deepEqual(G.clampRectToBounds({ left: 480, top: 380, width: 100, height: 100 }, bounds), { left: 400, top: 300, width: 100, height: 100 });
  assert.deepEqual(G.clampRectToBounds({ left: 10, top: 10, width: 900, height: 900 }, bounds), { left: 0, top: 0, width: 500, height: 400 });
});

test('createDefaultSelection centres about 70% x 60% of the bounds', () => {
  const sel = G.createDefaultSelection({ left: 10, top: 20, width: 1000, height: 500 });
  assert.equal(sel.width, 700);
  assert.equal(sel.height, 300);
  assert.equal(sel.left, 160);
  assert.equal(sel.top, 120);
  const custom = G.createDefaultSelection({ left: 0, top: 0, width: 100, height: 100 }, { widthRatio: 0.5, heightRatio: 0.5 });
  assert.deepEqual(custom, { left: 25, top: 25, width: 50, height: 50 });
});

test('moveRect clamps the rect while dragging to the edges', () => {
  const bounds = { left: 0, top: 0, width: 400, height: 300 };
  const rect = { left: 50, top: 50, width: 100, height: 80 };
  assert.deepEqual(G.moveRect(rect, 20, -10, bounds), { left: 70, top: 40, width: 100, height: 80 });
  assert.deepEqual(G.moveRect(rect, -500, -500, bounds), { left: 0, top: 0, width: 100, height: 80 });
  assert.deepEqual(G.moveRect(rect, 500, 500, bounds), { left: 300, top: 220, width: 100, height: 80 });
});

test('resizeRect supports every edge and corner handle', () => {
  const bounds = { left: 0, top: 0, width: 500, height: 500 };
  const rect = { left: 100, top: 100, width: 200, height: 200 };
  assert.deepEqual(G.resizeRect(rect, 'se', 30, 40, bounds), { left: 100, top: 100, width: 230, height: 240 });
  assert.deepEqual(G.resizeRect(rect, 'nw', -20, -10, bounds), { left: 80, top: 90, width: 220, height: 210 });
  assert.deepEqual(G.resizeRect(rect, 'e', 50, 0, bounds), { left: 100, top: 100, width: 250, height: 200 });
  assert.deepEqual(G.resizeRect(rect, 'w', 50, 0, bounds), { left: 150, top: 100, width: 150, height: 200 });
  assert.deepEqual(G.resizeRect(rect, 'n', 0, 30, bounds), { left: 100, top: 130, width: 200, height: 170 });
  assert.deepEqual(G.resizeRect(rect, 's', 0, 999, bounds), { left: 100, top: 100, width: 200, height: 400 });
  assert.deepEqual(G.resizeRect(rect, 'ne', 10, -10, bounds), { left: 100, top: 90, width: 210, height: 210 });
  assert.deepEqual(G.resizeRect(rect, 'sw', -10, 10, bounds), { left: 90, top: 100, width: 210, height: 210 });
});

test('resizeRect clamps to bounds and enforces the minimum size', () => {
  const bounds = { left: 0, top: 0, width: 500, height: 500 };
  const rect = { left: 100, top: 100, width: 200, height: 200 };
  assert.deepEqual(G.resizeRect(rect, 'se', 900, 900, bounds), { left: 100, top: 100, width: 400, height: 400 });
  assert.deepEqual(G.resizeRect(rect, 'nw', -400, -400, bounds), { left: 0, top: 0, width: 300, height: 300 });
  assert.deepEqual(G.resizeRect(rect, 'w', 400, 0, bounds, 24), { left: 276, top: 100, width: 24, height: 200 });
  assert.deepEqual(G.resizeRect(rect, 'n', 0, 400, bounds, 24), { left: 100, top: 276, width: 200, height: 24 });
  assert.deepEqual(G.resizeRect(rect, 'e', -400, 0, bounds, 24), { left: 100, top: 100, width: 24, height: 200 });
  assert.deepEqual(G.resizeRect(rect, 's', 0, -400, bounds, 24), { left: 100, top: 100, width: 200, height: 24 });
  assert.deepEqual(G.resizeRect(rect, 'unknown', 50, 50, bounds), rect);
});

test('selectionIsValid rejects tiny or malformed selections', () => {
  assert.equal(G.selectionIsValid({ left: 0, top: 0, width: 100, height: 100 }), true);
  assert.equal(G.selectionIsValid({ left: 0, top: 0, width: 24, height: 24 }), true);
  assert.equal(G.selectionIsValid({ left: 0, top: 0, width: 23.9, height: 100 }), false);
  assert.equal(G.selectionIsValid({ left: 0, top: 0, width: 100, height: 10 }), false);
  assert.equal(G.selectionIsValid(null), false);
  assert.equal(G.selectionIsValid({ left: 0, top: 0, width: NaN, height: 100 }), false);
});

test('computeCropRect maps selection coordinates into capture pixels', () => {
  const viewport = { left: 0, top: 0, width: 1200, height: 800 };
  const pixel = { width: 2400, height: 1600 };
  assert.deepEqual(G.computeCropRect({ left: 100, top: 50, width: 300, height: 200 }, viewport, pixel), { x: 200, y: 100, width: 600, height: 400 });
});

test('computeCropRect handles offset viewports and clamps to pixel bounds', () => {
  const viewport = { left: 20, top: 30, width: 600, height: 400 };
  const pixel = { width: 600, height: 400 };
  assert.deepEqual(G.computeCropRect({ left: 20, top: 30, width: 600, height: 400 }, viewport, pixel), { x: 0, y: 0, width: 600, height: 400 });
  const clamped = G.computeCropRect({ left: -50, top: -50, width: 400, height: 400 }, viewport, pixel);
  assert.equal(clamped.x, 0);
  assert.equal(clamped.y, 0);
  assert.equal(clamped.width, 400);
  assert.equal(clamped.height, 400);
  const out = G.computeCropRect({ left: 590, top: 390, width: 100, height: 100 }, viewport, pixel);
  assert.equal(out.x, 570);
  assert.equal(out.y, 360);
  assert.equal(out.width, 30);
  assert.equal(out.height, 40);
  const tiny = G.computeCropRect({ left: 10, top: 10, width: 0.1, height: 0.1 }, viewport, pixel);
  assert.ok(tiny.width >= 1 && tiny.height >= 1);
});

test('computeCaptureScale keeps native resolution when within limits', () => {
  assert.equal(G.computeCaptureScale(1200, 800, 1), 1);
  assert.equal(G.computeCaptureScale(1200, 800, 2), 2);
  assert.equal(G.computeCaptureScale(600, 400, 3), 3);
  assert.equal(G.computeCaptureScale(600, 400, 8), 4);
  assert.equal(G.computeCaptureScale(1200, 800, 3) < 3, true);
  assert.equal(G.computeCaptureScale(400, 300, 1), 1);
});

test('computeCaptureScale downscales oversized viewports instead of upscaling', () => {
  const wide = G.computeCaptureScale(3000, 2000, 2);
  assert.ok(wide < 2);
  assert.ok(3000 * wide <= 2560.001);
  assert.ok(2000 * wide <= 2560.001);
  const huge = G.computeCaptureScale(5000, 4000, 2);
  assert.ok(huge * 5000 <= 2560.01 || huge * 5000 * huge * 4000 <= 4500000.1);
  assert.ok(5000 * huge * 4000 * huge <= 4500000 + 5000);
  assert.ok(huge <= 0.5);
  const pixelBound = G.computeCaptureScale(1000, 1000, 4, { maxSide: 99999, maxPixels: 1000000 });
  assert.equal(pixelBound, 1);
});

test('rect helpers intersect correctly', () => {
  const a = { left: 0, top: 0, width: 100, height: 100 };
  assert.equal(G.rectsIntersect(a, { left: 50, top: 50, width: 100, height: 100 }), true);
  assert.equal(G.rectsIntersect(a, { left: 100, top: 0, width: 10, height: 10 }), false);
  assert.deepEqual(G.intersectRects(a, { left: 50, top: 50, width: 100, height: 100 }), { left: 50, top: 50, width: 50, height: 50 });
});

/* ================= config ================= */

test('default settings and normalisation', () => {
  assert.equal(C.PLUGIN_ID, 'study-ai-assistant');
  assert.equal(C.SECRET_ID, 'study-ai-assistant-api-key');
  const d = C.normalizeSettings(null);
  assert.equal(d.provider, 'openai');
  assert.equal(d.baseUrl, 'https://api.openai.com/v1');
  assert.equal(d.model, 'gpt-5.4-mini');
  assert.equal(d.showFullscreenButton, true);
  assert.equal(d.showRegionButton, true);
  assert.equal('showScreenshotButtons' in d, false);
  assert.equal(d.allowInsecureHttp, false);
  assert.deepEqual(d.orb, { side: 'right', ratio: 0.5 });
  const n = C.normalizeSettings({
    baseUrl: ' https://example.com/v1/ ',
    model: ' gpt-4o ',
    showFullscreenButton: false,
    showRegionButton: false,
    allowInsecureHttp: true,
    orb: { side: 'left', ratio: 3 },
    apiKey: 'sk-should-not-survive',
  });
  assert.equal(n.provider, 'custom');
  assert.equal(n.baseUrl, 'https://example.com/v1/');
  assert.equal(n.model, 'gpt-4o');
  assert.equal(n.showFullscreenButton, false);
  assert.equal(n.showRegionButton, false);
  assert.equal('showScreenshotButtons' in n, false);
  assert.equal(n.allowInsecureHttp, true);
  assert.deepEqual(n.orb, { side: 'left', ratio: 1 });
  assert.equal('apiKey' in n, false);
  const weird = C.normalizeSettings({ orb: { side: 'top', ratio: 'x' }, baseUrl: '   ', model: 42 });
  assert.deepEqual(weird.orb, { side: 'right', ratio: 0.5 });
  assert.equal(weird.provider, 'openai');
  assert.equal(weird.baseUrl, 'https://api.openai.com/v1');
  assert.equal(weird.model, 'gpt-5.4-mini');
  assert.equal(weird.showFullscreenButton, true);
  assert.equal(weird.showRegionButton, true);
});

test('screenshot button toggles migrate legacy showScreenshotButtons data', () => {
  const legacyOff = C.normalizeSettings({ showScreenshotButtons: false, model: 'm' });
  assert.equal(legacyOff.showFullscreenButton, false);
  assert.equal(legacyOff.showRegionButton, false);
  assert.equal('showScreenshotButtons' in legacyOff, false);
  const legacyOn = C.normalizeSettings({ showScreenshotButtons: true });
  assert.equal(legacyOn.showFullscreenButton, true);
  assert.equal(legacyOn.showRegionButton, true);
  const legacyMissing = C.normalizeSettings({ model: 'm' });
  assert.equal(legacyMissing.showFullscreenButton, true);
  assert.equal(legacyMissing.showRegionButton, true);
  const fullOffOnly = C.normalizeSettings({ showFullscreenButton: false });
  assert.equal(fullOffOnly.showFullscreenButton, false);
  assert.equal(fullOffOnly.showRegionButton, true);
  const regionOffOnly = C.normalizeSettings({ showRegionButton: false });
  assert.equal(regionOffOnly.showFullscreenButton, true);
  assert.equal(regionOffOnly.showRegionButton, false);
  const newOverridesLegacy = C.normalizeSettings({
    showScreenshotButtons: false,
    showFullscreenButton: true,
    showRegionButton: false,
  });
  assert.equal(newOverridesLegacy.showFullscreenButton, true);
  assert.equal(newOverridesLegacy.showRegionButton, false);
  const nonBoolean = C.normalizeSettings({ showFullscreenButton: 'no', showRegionButton: 0 });
  assert.equal(nonBoolean.showFullscreenButton, true);
  assert.equal(nonBoolean.showRegionButton, true);
  const serialized = C.serializeSettings({ showScreenshotButtons: false });
  assert.deepEqual(Object.keys(serialized).sort(), ['allowInsecureHttp', 'baseUrl', 'captureQuality', 'model', 'orb', 'provider', 'showFullscreenButton', 'showRegionButton']);
  assert.equal(serialized.showFullscreenButton, false);
  assert.equal(serialized.showRegionButton, false);
  assert.equal('showScreenshotButtons' in serialized, false);
  assert.equal(C.DEFAULT_SETTINGS.showFullscreenButton, true);
  assert.equal(C.DEFAULT_SETTINGS.showRegionButton, true);
});

test('serializeSettings whitelists non-secret fields only', () => {
  const out = C.serializeSettings({
    ...C.DEFAULT_SETTINGS,
    model: 'm1',
    apiKey: 'sk-1234567890abcdef',
    key: 'x',
    authorization: 'Bearer abc',
    secret: 'y',
    token: 'z',
    orb: { side: 'left', ratio: 0.25, extra: 1 },
  });
  assert.deepEqual(Object.keys(out).sort(), ['allowInsecureHttp', 'baseUrl', 'captureQuality', 'model', 'orb', 'provider', 'showFullscreenButton', 'showRegionButton']);
  assert.deepEqual(Object.keys(out.orb).sort(), ['ratio', 'side']);
  const json = JSON.stringify(out);
  for (const leak of ['sk-1234567890abcdef', 'Bearer', 'authorization', 'apiKey', 'token', 'secret']) {
    assert.equal(json.includes(leak), false, `leaked ${leak}`);
  }
});

test('maskSecret shows a prefix marker plus last four characters', () => {
  assert.equal(C.maskSecret('sk-1234567890abcdef'), 'sk-\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022cdef');
  assert.equal(C.maskSecret('sk-proj-abcdefghijklmnop1234'), 'sk-\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022 1234'.replace(' ', ''));
  assert.equal(C.maskSecret('abcdefghijklmnop'), '\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022mnop');
  assert.equal(C.maskSecret('short'), '\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022');
  assert.equal(C.maskSecret(''), '');
  assert.equal(C.maskSecret(null), '');
  assert.equal(C.maskSecret('sk-1234567890abcdef').includes('123456'), false);
});

test('isMaskedValue detects placeholder masks', () => {
  assert.equal(C.isMaskedValue('sk-\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022cdef'), true);
  assert.equal(C.isMaskedValue('\u25cf\u25cf\u25cf'), true);
  assert.equal(C.isMaskedValue('***'), true);
  assert.equal(C.isMaskedValue('sk-real-key-123456'), false);
  assert.equal(C.isMaskedValue(''), false);
  assert.equal(C.isMaskedValue(undefined), false);
});

test('classifyKeyInput separates noop, invalid and replace', () => {
  assert.deepEqual(C.classifyKeyInput(''), { action: 'noop' });
  assert.deepEqual(C.classifyKeyInput('   \n\t'), { action: 'noop' });
  assert.deepEqual(C.classifyKeyInput(null), { action: 'noop' });
  assert.deepEqual(C.classifyKeyInput('sk-\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022cdef'), { action: 'invalid', reason: 'masked' });
  assert.deepEqual(C.classifyKeyInput('sk-abc def'), { action: 'invalid', reason: 'whitespace' });
  assert.deepEqual(C.classifyKeyInput('sk-abc\ndef'), { action: 'invalid', reason: 'control' });
  assert.deepEqual(C.classifyKeyInput(`sk-${'a'.repeat(4096)}`), { action: 'invalid', reason: 'too-long' });
  assert.deepEqual(C.classifyKeyInput('  sk-test-1234567890  '), { action: 'replace', value: 'sk-test-1234567890' });
});

test('maskSecret output is never accepted as a real key', () => {
  for (const secret of ['sk-1234567890abcdef', 'sk-proj-abcdefghijklmnop1234', 'abcdefghijklmnop', 'short']) {
    const mask = C.maskSecret(secret);
    assert.ok(mask);
    assert.deepEqual(C.classifyKeyInput(mask), { action: 'invalid', reason: 'masked' });
    assert.deepEqual(C.classifyKeyInput(` ${mask} `), { action: 'invalid', reason: 'masked' });
  }
});

test('isLocalHostname recognises loopback names only', () => {
  assert.equal(C.isLocalHostname('localhost'), true);
  assert.equal(C.isLocalHostname('LOCALHOST'), true);
  assert.equal(C.isLocalHostname('127.0.0.1'), true);
  assert.equal(C.isLocalHostname('::1'), true);
  assert.equal(C.isLocalHostname('[::1]'), true);
  assert.equal(C.isLocalHostname('dev.localhost'), true);
  assert.equal(C.isLocalHostname('example.com'), false);
  assert.equal(C.isLocalHostname('localhost.evil.com'), false);
  assert.equal(C.isLocalHostname('10.0.0.5'), false);
  assert.equal(C.isLocalHostname(''), false);
});

test('validateBaseUrl accepts clean HTTPS URLs and strips query/hash/trailing slash', () => {
  assert.deepEqual(C.validateBaseUrl('https://api.openai.com/v1'), { ok: true, url: 'https://api.openai.com/v1', error: '' });
  assert.equal(C.validateBaseUrl('  https://api.openai.com/v1/  ').url, 'https://api.openai.com/v1');
  assert.equal(C.validateBaseUrl('https://proxy.example.com/openai/v1/?x=1#frag').url, 'https://proxy.example.com/openai/v1');
  assert.equal(C.validateBaseUrl('https://example.com/').url, 'https://example.com');
  assert.equal(C.validateBaseUrl('https://example.com').url, 'https://example.com');
});

test('validateBaseUrl allows localhost HTTP and rejects public HTTP unless opted in', () => {
  assert.equal(C.validateBaseUrl('http://localhost:11434/v1').ok, true);
  assert.equal(C.validateBaseUrl('http://127.0.0.1:8000/v1').url, 'http://127.0.0.1:8000/v1');
  const pub = C.validateBaseUrl('http://api.example.com/v1');
  assert.equal(pub.ok, false);
  assert.match(pub.error, /HTTPS/);
  const lan = C.validateBaseUrl('http://192.168.1.20:8000/v1', { allowInsecureHttp: true });
  assert.equal(lan.ok, true);
  assert.equal(lan.url, 'http://192.168.1.20:8000/v1');
});

test('validateBaseUrl rejects malformed values and embedded credentials', () => {
  for (const bad of ['', '   ', 'api.openai.com/v1', 'ftp://example.com/v1', 'https://user:pass@example.com/v1', 'https://example.com/v 1', 'not a url']) {
    const r = C.validateBaseUrl(bad);
    assert.equal(r.ok, false, `expected invalid: ${JSON.stringify(bad)}`);
    assert.ok(r.error.length > 0);
  }
});

test('chatEndpointFor resolves the completions endpoint', () => {
  assert.equal(C.chatEndpointFor('https://api.openai.com/v1'), 'https://api.openai.com/v1/chat/completions');
  assert.equal(C.chatEndpointFor('https://api.openai.com/v1/'), 'https://api.openai.com/v1/chat/completions');
  assert.equal(C.chatEndpointFor('https://api.openai.com/v1/chat/completions'), 'https://api.openai.com/v1/chat/completions');
  assert.equal(C.chatEndpointFor('https://api.openai.com/v1/chat/completions/'), 'https://api.openai.com/v1/chat/completions');
  assert.equal(C.chatEndpointFor(''), '');
});

test('validateRequestConfig reports missing fields without echoing the key', () => {
  const bad = C.validateRequestConfig({ baseUrl: '', model: '', apiKey: 'sk-supersecret-999', allowInsecureHttp: false });
  assert.equal(bad.ok, false);
  assert.equal(bad.errors.length, 2);
  assert.equal(JSON.stringify(bad).includes('sk-supersecret-999'), false);
  assert.equal(bad.endpoint, '');
  const ok = C.validateRequestConfig({ baseUrl: 'https://api.openai.com/v1/', model: 'gpt-4o-mini', apiKey: 'sk-supersecret-999' });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.endpoint, 'https://api.openai.com/v1/chat/completions');
  assert.equal(JSON.stringify(ok).includes('sk-supersecret-999'), false);
  const badModel = C.validateRequestConfig({ baseUrl: 'https://api.openai.com/v1', model: 'bad model', apiKey: 'sk-x123456' });
  assert.equal(badModel.ok, false);
  assert.ok(badModel.errors.some((e) => e.includes('模型 ID')));
  const insecure = C.validateRequestConfig({ baseUrl: 'http://192.168.1.2:8000/v1', model: 'm', apiKey: 'k', allowInsecureHttp: false });
  assert.equal(insecure.ok, false);
  assert.equal(C.validateRequestConfig({ baseUrl: 'http://192.168.1.2:8000/v1', model: 'm', apiKey: 'k', allowInsecureHttp: true }).ok, true);
});

test('redactText removes literal secrets and common credential shapes', () => {
  const secret = 'sk-literal-ABCDEF123456';
  const out = C.redactText(`boom ${secret} and ${secret}`, [secret]);
  assert.equal(out.includes(secret), false);
  assert.equal(out.split('[\u5df2\u9690\u85cf]').length - 1, 2);
  assert.equal(C.redactText('Authorization: Bearer abc123xyz', [secret]).includes('abc123xyz'), false);
  assert.equal(C.redactText('{"api_key":"mykeyvalue123"}').includes('mykeyvalue123'), false);
  assert.equal(C.redactText('https://x.test/?api_key=topsecret99&a=1').includes('topsecret99'), false);
  assert.equal(C.redactText('use sk-abcdefghijk here').includes('sk-abcdefghijk'), false);
  assert.equal(C.redactText('x-api-key: zzzz9999').includes('zzzz9999'), false);
  const special = 'sk-a+b$c(d)';
  assert.equal(C.redactText(`val ${special}!`, [special]).includes(special), false);
  assert.equal(C.redactText('plain normal message', [secret]), 'plain normal message');
});

test('sanitizeErrorForLog redacts, collapses whitespace and truncates', () => {
  const secret = 'sk-topppppp-123456';
  const err = new Error(`bad\n   thing with ${secret} ${'x'.repeat(800)}`);
  const safe = C.sanitizeErrorForLog(err, [secret]);
  assert.equal(safe.includes(secret), false);
  assert.ok(safe.length <= 501);
  assert.ok(safe.endsWith('\u2026'));
  assert.ok(safe.startsWith('bad thing with'));
  assert.equal(C.sanitizeErrorForLog('hello', []), 'hello');
  assert.ok(C.sanitizeErrorForLog(null, []).length === 0);
});

/* ================= chat ================= */

test('sanitizeModelMarkdown escapes raw HTML but keeps markdown and math intact', () => {
  assert.equal(A.sanitizeModelMarkdown('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');
  assert.equal(A.sanitizeModelMarkdown('before <img src=x onerror=alert(1)> after'), 'before &lt;img src=x onerror=alert(1)&gt; after');
  assert.equal(A.sanitizeModelMarkdown('## 标题\n**粗体** 和 $a<b$ 与 a < b'), '## 标题\n**粗体** 和 $a<b$ 与 a < b');
  assert.equal(A.sanitizeModelMarkdown('inline `<div>` stays'), 'inline `<div>` stays');
  assert.equal(A.sanitizeModelMarkdown('</div>'), '&lt;/div&gt;');
  assert.equal(A.sanitizeModelMarkdown('<!-- note -->'), '&lt;!-- note --&gt;');
  assert.equal(A.sanitizeModelMarkdown('line with <span\nnext line >'), 'line with <span\nnext line >');
  assert.equal(A.sanitizeModelMarkdown('5<6 and 7>6'), '5<6 and 7>6');
});

test('sanitizeModelMarkdown leaves fenced code blocks untouched', () => {
  const md = 'text <b>x</b>\n```html\n<div class="a">hi</div>\n<script>1</script>\n```\nend <i>y</i>';
  const out = A.sanitizeModelMarkdown(md);
  assert.ok(out.includes('<div class="a">hi</div>'));
  assert.ok(out.includes('<script>1</script>'));
  assert.ok(out.startsWith('text &lt;b&gt;x&lt;/b&gt;'));
  assert.ok(out.endsWith('end &lt;i&gt;y&lt;/i&gt;'));
  const tilde = '~~~\n<a href="x">y</a>\n~~~\n<b>z</b>';
  const outT = A.sanitizeModelMarkdown(tilde);
  assert.ok(outT.includes('<a href="x">y</a>'));
  assert.ok(outT.endsWith('&lt;b&gt;z&lt;/b&gt;'));
});

test('trimHistory keeps recent messages, drops leading assistant and enforces limits', () => {
  const entries = [
    { role: 'assistant', text: 'old greeting' },
    { role: 'user', text: 'q1' },
    { role: 'assistant', text: 'a1' },
    { role: 'user', text: 'q2' },
    { role: 'assistant', text: 'a2' },
  ];
  assert.deepEqual(A.trimHistory(entries), entries.slice(1));
  assert.deepEqual(A.trimHistory(entries, { maxMessages: 2 }), [
    { role: 'user', text: 'q2' },
    { role: 'assistant', text: 'a2' },
  ]);
  assert.deepEqual(A.trimHistory(entries, { maxMessages: 3 }), [
    { role: 'user', text: 'q2' },
    { role: 'assistant', text: 'a2' },
  ]);
  assert.deepEqual(A.trimHistory(entries, { maxMessages: 4 }), [
    { role: 'user', text: 'q1' },
    { role: 'assistant', text: 'a1' },
    { role: 'user', text: 'q2' },
    { role: 'assistant', text: 'a2' },
  ]);
  assert.deepEqual(A.trimHistory(entries.slice(0, 1)), []);
  assert.deepEqual(A.trimHistory([{ role: 'assistant', text: 'only' }]), []);
});

test('trimHistory truncates oversized messages and stops at the char budget', () => {
  const long = { role: 'user', text: 'x'.repeat(50) };
  const trimmed = A.trimHistory([long], { maxMessageChars: 10 });
  assert.equal(trimmed.length, 1);
  assert.equal(trimmed[0].text.length, 10);
  assert.ok(trimmed[0].text.endsWith('\u2026'));
  const entries = [
    { role: 'user', text: 'a'.repeat(30) },
    { role: 'assistant', text: 'b'.repeat(30) },
    { role: 'user', text: 'c'.repeat(30) },
    { role: 'assistant', text: 'd'.repeat(30) },
  ];
  const limited = A.trimHistory(entries, { maxChars: 60 });
  assert.equal(limited.length, 2);
  assert.equal(limited[0].text, 'c'.repeat(30));
  assert.equal(limited[1].text, 'd'.repeat(30));
  assert.equal(limited[0].role, 'user');
  const tiny = A.trimHistory([{ role: 'user', text: 'c'.repeat(30) }], { maxChars: 12 });
  assert.equal(tiny.length, 1);
  assert.ok(tiny[0].text.length <= 12);
  assert.ok(tiny[0].text.endsWith('\u2026'));
  const malformed = A.trimHistory([null, { role: 'system', text: 'x' }, { role: 'user', text: '  ' }, { role: 'user', text: 'ok' }]);
  assert.deepEqual(malformed, [{ role: 'user', text: 'ok' }]);
  assert.deepEqual(A.trimHistory(null), []);
});

test('buildChatPayload sends plain text as a string content', () => {
  const payload = A.buildChatPayload({
    model: ' gpt-4o ',
    history: [{ role: 'user', text: 'hi' }, { role: 'assistant', text: 'hello' }],
    userText: '  next question  ',
    imageDataUrls: [],
  });
  assert.deepEqual(payload, {
    model: 'gpt-4o',
    stream: false,
    messages: [
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: 'hello' },
      { role: 'user', content: 'next question' },
    ],
  });
});

test('buildChatPayload sends multimodal content when a screenshot is attached', () => {
  const img = 'data:image/png;base64,AAAA';
  const payload = A.buildChatPayload({ model: 'm', history: [], userText: 'explain', imageDataUrls: [img] });
  assert.deepEqual(payload.messages, [{
    role: 'user',
    content: [
      { type: 'text', text: 'explain' },
      { type: 'image_url', image_url: { url: img } },
    ],
  }]);
  const imageOnly = A.buildChatPayload({ model: 'm', history: [], userText: '   ', imageDataUrls: [img] });
  assert.deepEqual(imageOnly.messages[0].content, [{ type: 'image_url', image_url: { url: img } }]);
});

test('buildChatPayload keeps only one valid raster data URL and rejects other schemes', () => {
  const png = 'data:image/png;base64,AAAA';
  const jpg = 'data:image/jpeg;base64,BBBB';
  const payload = A.buildChatPayload({ model: 'm', history: [], userText: 'x', imageDataUrls: [png, jpg] });
  const parts = payload.messages[0].content;
  assert.equal(parts.length, 2);
  assert.equal(parts[1].image_url.url, png);
  const bad = A.buildChatPayload({
    model: 'm',
    history: [],
    userText: 'x',
    imageDataUrls: ['https://evil.test/a.png', 'javascript:alert(1)', 'data:image/svg+xml;base64,AAAA', 'data:text/html;base64,AAAA'],
  });
  assert.equal(typeof bad.messages[0].content, 'string');
  assert.equal(A.isImageDataUrl('data:image/webp;base64,CCCC'), true);
  assert.equal(A.isImageDataUrl('data:image/svg+xml;base64,CCCC'), false);
  assert.equal(A.isImageDataUrl('https://example.com/x.png'), false);
});

test('buildChatPayload throws on empty input or missing model', () => {
  assert.throws(() => A.buildChatPayload({ model: 'm', history: [], userText: '   ', imageDataUrls: [] }), /请输入内容或添加截图/);
  assert.throws(() => A.buildChatPayload({ model: '  ', history: [], userText: 'hi' }), /缺少模型 ID/);
});

test('buildChatPayload does not duplicate history screenshots', () => {
  const oldImg = 'data:image/png;base64,OLDOLD';
  const history = [
    { role: 'user', text: 'old question', imageDataUrl: oldImg },
    { role: 'assistant', text: 'old answer', imageDataUrl: oldImg },
  ];
  const payload = A.buildChatPayload({ model: 'm', history, userText: 'new', imageDataUrls: ['data:image/png;base64,NEWNEW'] });
  const json = JSON.stringify(payload);
  assert.equal(json.includes('OLDOLD'), false);
  assert.equal((json.match(/"type":"image_url"/g) || []).length, 1);
  assert.ok(json.includes('NEWNEW'));
});

test('canSend reflects draft, attachment and sending state', () => {
  assert.deepEqual(A.canSend({ text: '', hasAttachment: false, isSending: false }), { ok: false, reason: 'empty' });
  assert.deepEqual(A.canSend({ text: '   ', hasAttachment: false }), { ok: false, reason: 'empty' });
  assert.deepEqual(A.canSend({ text: '', hasAttachment: true }), { ok: true, reason: '' });
  assert.deepEqual(A.canSend({ text: 'hello' }), { ok: true, reason: '' });
  assert.deepEqual(A.canSend({ text: 'hello', isSending: true }), { ok: false, reason: 'sending' });
  assert.deepEqual(A.canSend({ text: 'x'.repeat(A.MAX_INPUT_CHARS + 1) }), { ok: false, reason: 'too-long' });
  assert.equal(A.canSend({ text: 'x'.repeat(A.MAX_INPUT_CHARS) }).ok, true);
});

test('parseChatResponse extracts string and multimodal answers', () => {
  assert.deepEqual(A.parseChatResponse({ choices: [{ message: { role: 'assistant', content: 'Hello **world**' } }] }), { ok: true, text: 'Hello **world**' });
  assert.deepEqual(
    A.parseChatResponse({ choices: [{ message: { content: [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }, { type: 'image', url: 'x' }, 'c'] } }] }),
    { ok: true, text: 'abc' },
  );
  assert.deepEqual(A.parseChatResponse({ choices: [{ text: 'legacy' }] }), { ok: true, text: 'legacy' });
});

test('parseChatResponse reports provider and malformed errors with secrets redacted', () => {
  const secret = 'sk-secret-123456789';
  const err = A.parseChatResponse({ error: { message: `invalid key ${secret}` } }, [secret]);
  assert.equal(err.ok, false);
  assert.ok(err.error.includes('服务商返回错误'));
  assert.equal(err.error.includes(secret), false);
  assert.equal(A.parseChatResponse({ choices: [] }).ok, false);
  assert.equal(A.parseChatResponse({ choices: [{ message: { content: '   ' } }] }).ok, false);
  assert.equal(A.parseChatResponse(null).ok, false);
  assert.equal(A.parseChatResponse('text').ok, false);
  assert.equal(A.parseChatResponse({ error: 'bad' }).error.includes('bad'), true);
});

test('describeHttpError gives friendly status messages and redacts details', () => {
  const secret = 'sk-body-secret-123456';
  assert.match(A.describeHttpError(401, ''), /API Key/);
  assert.match(A.describeHttpError(403, ''), /权限/);
  assert.match(A.describeHttpError(404, ''), /Base URL/);
  assert.match(A.describeHttpError(429, ''), /429/);
  assert.match(A.describeHttpError(500, ''), /暂时不可用/);
  assert.match(A.describeHttpError(418, ''), /HTTP 418/);
  const body = JSON.stringify({ error: { message: `Incorrect API key provided: ${secret}` } });
  const msg = A.describeHttpError(401, body, [secret]);
  assert.equal(msg.includes(secret), false);
  assert.ok(msg.includes('Incorrect API key provided'));
  assert.ok(msg.includes('[已隐藏]'));
  const skBody = 'upstream said sk-anotherkey98765 failed';
  assert.equal(A.describeHttpError(400, skBody).includes('sk-anotherkey98765'), false);
  const long = A.describeHttpError(400, 'e'.repeat(600));
  assert.ok(long.length < 400);
  assert.ok(long.endsWith('…') || long.length <= 320);
  assert.match(A.describeHttpError(429, 'rate limited'), /rate limited/);
});

test('withTimeout resolves, rejects and fires onTimeout', async () => {
  assert.equal(await A.withTimeout(Promise.resolve(7), 100, 'timeout'), 7);
  await assert.rejects(() => A.withTimeout(new Promise(() => {}), 20, '请求超时了'), /请求超时了/);
  let fired = 0;
  await assert.rejects(
    () => A.withTimeout(new Promise((resolve) => setTimeout(() => resolve('late'), 60)), 10, 'slow', () => { fired += 1; }),
    /slow/,
  );
  assert.equal(fired, 1);
  await assert.rejects(() => A.withTimeout(Promise.reject(new Error('upstream down')), 50, 'slow'), /upstream down/);
  assert.equal(A.REQUEST_TIMEOUT_MS, 120000);
});

test('buildAuthHeaders trims the key and keeps headers minimal', () => {
  assert.deepEqual(A.buildAuthHeaders('  sk-abc12345  '), {
    Authorization: 'Bearer sk-abc12345',
    Accept: 'application/json',
  });
});

test('chat module constants stay within the agreed bounds', () => {
  assert.equal(A.MAX_HISTORY_MESSAGES, 10);
  assert.equal(A.MAX_HISTORY_CHARS, 8000);
  assert.equal(A.MAX_MESSAGE_CHARS, 4000);
  assert.equal(A.MAX_INPUT_CHARS, 8000);
  assert.equal(A.MAX_IMAGES_PER_REQUEST, 1);
});

/* ================= providers ================= */

test('provider presets expose exact ids, labels, base URLs and model ids', () => {
  assert.equal(P.CUSTOM_PROVIDER_ID, 'custom');
  assert.deepEqual(P.PROVIDERS.map((p) => p.id), ['openai', 'kimi', 'deepseek', 'custom']);
  const byId = Object.fromEntries(P.PROVIDERS.map((p) => [p.id, p]));
  assert.equal(byId.openai.label, 'OpenAI');
  assert.equal(byId.openai.baseUrl, 'https://api.openai.com/v1');
  assert.deepEqual(byId.openai.models.map((m) => m.id), ['gpt-5.4-mini', 'gpt-5.4', 'gpt-5.2']);
  assert.deepEqual(byId.openai.models.map((m) => m.vision), [true, true, true]);
  assert.equal(byId.kimi.label, 'Kimi（月之暗面）');
  assert.equal(byId.kimi.baseUrl, 'https://api.moonshot.cn/v1');
  assert.deepEqual(byId.kimi.models.map((m) => m.id), ['kimi-k3.1-pro', 'kimi-k3.1-pro-highspeed', 'kimi-k3']);
  assert.deepEqual(byId.kimi.models.map((m) => m.vision), [true, true, true]);
  assert.equal(byId.deepseek.label, 'DeepSeek（深度求索）');
  assert.equal(byId.deepseek.baseUrl, 'https://api.deepseek.com');
  assert.deepEqual(byId.deepseek.models.map((m) => m.id), ['deepseek-flash', 'deepseek-v4-pro']);
  assert.deepEqual(byId.deepseek.models.map((m) => m.vision), [true, false]);
  assert.equal(byId.custom.baseUrl, '');
  assert.deepEqual(byId.custom.models, []);
  for (const p of P.PROVIDERS) {
    for (const m of p.models) {
      assert.equal(typeof m.name, 'string');
      assert.ok(m.name.length > 0);
      assert.equal(typeof m.note, 'string');
    }
  }
});

test('each preset provider has a default model and custom has none', () => {
  assert.equal(P.getDefaultProviderId(), 'openai');
  assert.equal(P.getDefaultModel('openai'), 'gpt-5.4-mini');
  assert.equal(P.getDefaultModel('kimi'), 'kimi-k3.1-pro');
  assert.equal(P.getDefaultModel('deepseek'), 'deepseek-flash');
  assert.equal(P.getDefaultModel('custom'), '');
  assert.equal(P.getDefaultModel('nope'), '');
  assert.deepEqual(P.getModels('custom'), []);
  assert.deepEqual(P.getModels('nope'), []);
  assert.equal(P.getProvider('custom').id, 'custom');
  assert.equal(P.getProvider('nope'), null);
  assert.equal(P.isKnownProviderId('kimi'), true);
  assert.equal(P.isKnownProviderId('custom'), true);
  assert.equal(P.isKnownProviderId('nope'), false);
});

test('model option labels show a friendly name plus vision tag', () => {
  const mini = P.getModelInfo('openai', 'gpt-5.4-mini');
  const pro = P.getModelInfo('deepseek', 'deepseek-v4-pro');
  assert.equal(mini.name, 'GPT-5.4 Mini');
  assert.equal(P.modelOptionLabel(mini), 'GPT-5.4 Mini · 支持截图');
  assert.equal(pro.name, 'DeepSeek V4 Pro');
  assert.equal(P.modelOptionLabel(pro), 'DeepSeek V4 Pro · 仅文字');
  assert.equal(P.modelOptionLabel(null), '');
  assert.equal(P.modelOptionLabel('x'), '');
});

test('getModelInfo and vision helpers only trust preset tables', () => {
  assert.equal(P.getModelInfo('openai', 'gpt-5.4').id, 'gpt-5.4');
  assert.equal(P.getModelInfo('openai', ' gpt-5.2 ').id, 'gpt-5.2');
  assert.equal(P.getModelInfo('openai', 'unknown'), null);
  assert.equal(P.getModelInfo('custom', 'deepseek-v4-pro'), null);
  assert.equal(P.getModelInfo('openai', ''), null);
  assert.equal(P.getModelInfo('openai', null), null);
  assert.equal(P.modelSupportsVision('openai', 'gpt-5.4-mini'), true);
  assert.equal(P.modelSupportsVision('kimi', 'kimi-k3'), true);
  assert.equal(P.modelSupportsVision('deepseek', 'deepseek-flash'), true);
  assert.equal(P.modelSupportsVision('deepseek', 'deepseek-v4-pro'), false);
  assert.equal(P.modelSupportsVision('custom', 'deepseek-v4-pro'), null);
  assert.equal(P.modelSupportsVision('deepseek', 'deepseek-unknown'), null);
  assert.equal(P.modelSupportsVision('nope', 'gpt-5.4'), null);
  assert.equal(P.isTextOnlyModel('deepseek', 'deepseek-v4-pro'), true);
  assert.equal(P.isTextOnlyModel('deepseek', 'deepseek-flash'), false);
  assert.equal(P.isTextOnlyModel('openai', 'my-custom-model'), false);
  assert.equal(P.isTextOnlyModel('custom', 'deepseek-v4-pro'), false);
});

test('inferProviderId matches preset base URLs, aliases, case and paths', () => {
  assert.equal(P.inferProviderId('https://api.openai.com/v1'), 'openai');
  assert.equal(P.inferProviderId('https://api.openai.com/v1/'), 'openai');
  assert.equal(P.inferProviderId('  HTTPS://API.OPENAI.COM/v1/chat/completions  '), 'openai');
  assert.equal(P.inferProviderId('https://api.moonshot.cn/v1'), 'kimi');
  assert.equal(P.inferProviderId('https://api.moonshot.cn/v1/'), 'kimi');
  assert.equal(P.inferProviderId('https://api.moonshot.cn/v1/chat/completions'), 'kimi');
  assert.equal(P.inferProviderId('https://api.deepseek.com'), 'deepseek');
  assert.equal(P.inferProviderId('https://api.deepseek.com/'), 'deepseek');
  assert.equal(P.inferProviderId('https://api.deepseek.com/v1'), 'deepseek');
  assert.equal(P.inferProviderId('https://api.deepseek.com/v1/chat/completions'), 'deepseek');
  assert.equal(P.inferProviderId('https://example.com/v1'), 'custom');
  assert.equal(P.inferProviderId('https://api.openai.com/v2'), 'custom');
  assert.equal(P.inferProviderId(''), 'custom');
  assert.equal(P.inferProviderId('   '), 'custom');
  assert.equal(P.inferProviderId(null), 'custom');
  assert.equal(P.inferProviderId(42), 'custom');
});

test('config defaults derive from the openai preset', () => {
  assert.equal(C.DEFAULT_PROVIDER_ID, 'openai');
  assert.equal(C.DEFAULT_MODEL, 'gpt-5.4-mini');
  assert.equal(C.DEFAULT_BASE_URL, 'https://api.openai.com/v1');
  assert.equal(C.DEFAULT_BASE_URL, P.getProvider('openai').baseUrl);
  assert.equal(C.DEFAULT_SETTINGS.provider, 'openai');
  assert.equal(C.DEFAULT_SETTINGS.baseUrl, 'https://api.openai.com/v1');
  assert.equal(C.DEFAULT_SETTINGS.model, 'gpt-5.4-mini');
});

test('0.1.0 settings migrate by inferring provider from baseUrl and filling the default model', () => {
  const kimi = C.normalizeSettings({ baseUrl: 'https://api.moonshot.cn/v1', model: '' });
  assert.equal(kimi.provider, 'kimi');
  assert.equal(kimi.baseUrl, 'https://api.moonshot.cn/v1');
  assert.equal(kimi.model, 'kimi-k3.1-pro');
  const deepseek = C.normalizeSettings({ baseUrl: 'https://api.deepseek.com', model: 'deepseek-v4-pro' });
  assert.equal(deepseek.provider, 'deepseek');
  assert.equal(deepseek.baseUrl, 'https://api.deepseek.com');
  assert.equal(deepseek.model, 'deepseek-v4-pro');
  const slash = C.normalizeSettings({ baseUrl: 'https://api.deepseek.com/', model: '  ' });
  assert.equal(slash.provider, 'deepseek');
  assert.equal(slash.model, 'deepseek-flash');
  const explicit = C.normalizeSettings({ baseUrl: 'https://api.openai.com/v1', model: 'gpt-5.4' });
  assert.equal(explicit.provider, 'openai');
  assert.equal(explicit.model, 'gpt-5.4');
  const legacyEmpty = C.normalizeSettings({ showScreenshotButtons: false });
  assert.equal(legacyEmpty.provider, 'openai');
  assert.equal(legacyEmpty.model, 'gpt-5.4-mini');
  assert.equal(legacyEmpty.showFullscreenButton, false);
});

test('custom model on a preset provider is preserved across normalize and serialize', () => {
  const migrated = C.normalizeSettings({ baseUrl: 'https://api.openai.com/v1', model: 'my-custom-model' });
  assert.equal(migrated.provider, 'openai');
  assert.equal(migrated.model, 'my-custom-model');
  assert.equal(P.getModelInfo('openai', 'my-custom-model'), null);
  assert.equal(P.modelSupportsVision('openai', 'my-custom-model'), null);
  const roundTrip = C.normalizeSettings(C.serializeSettings(migrated));
  assert.equal(roundTrip.provider, 'openai');
  assert.equal(roundTrip.baseUrl, 'https://api.openai.com/v1');
  assert.equal(roundTrip.model, 'my-custom-model');
  assert.deepEqual(C.serializeSettings(migrated), {
    provider: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: 'my-custom-model',
    showFullscreenButton: true,
    showRegionButton: true,
    allowInsecureHttp: false,
    captureQuality: 'fast',
    orb: { side: 'right', ratio: 0.5 },
  });
});

test('unknown base URL migrates to custom and keeps the model as written', () => {
  const custom = C.normalizeSettings({ baseUrl: 'https://example.com/v1', model: 'm' });
  assert.equal(custom.provider, 'custom');
  assert.equal(custom.baseUrl, 'https://example.com/v1');
  assert.equal(custom.model, 'm');
  const emptyModel = C.normalizeSettings({ baseUrl: 'https://example.com/v1', model: '' });
  assert.equal(emptyModel.provider, 'custom');
  assert.equal(emptyModel.model, '');
});

test('selectProvider fills baseUrl and default model for presets without mutating input', () => {
  const base = { ...C.DEFAULT_SETTINGS };
  const toKimi = P.selectProvider(base, 'kimi');
  assert.equal(toKimi.provider, 'kimi');
  assert.equal(toKimi.baseUrl, 'https://api.moonshot.cn/v1');
  assert.equal(toKimi.model, 'kimi-k3.1-pro');
  assert.equal(base.provider, 'openai');
  assert.equal(base.baseUrl, 'https://api.openai.com/v1');
  assert.equal(base.model, 'gpt-5.4-mini');
  assert.equal(P.selectProvider(toKimi, 'deepseek').baseUrl, 'https://api.deepseek.com');
  assert.equal(P.selectProvider(toKimi, 'deepseek').model, 'deepseek-flash');
  assert.equal(P.selectProvider(toKimi, 'deepseek').provider, 'deepseek');
  const back = P.selectProvider(toKimi, 'openai');
  assert.equal(back.provider, 'openai');
  assert.equal(back.baseUrl, 'https://api.openai.com/v1');
  assert.equal(back.model, 'gpt-5.4-mini');
});

test('selectProvider keeps baseUrl and model when switching to custom or unknown ids', () => {
  const kimi = { ...C.DEFAULT_SETTINGS, provider: 'kimi', baseUrl: 'https://api.moonshot.cn/v1', model: 'kimi-k3' };
  const custom = P.selectProvider(kimi, 'custom');
  assert.equal(custom.provider, 'custom');
  assert.equal(custom.baseUrl, 'https://api.moonshot.cn/v1');
  assert.equal(custom.model, 'kimi-k3');
  const unknown = P.selectProvider(kimi, 'nope');
  assert.equal(unknown.provider, 'custom');
  assert.equal(unknown.baseUrl, 'https://api.moonshot.cn/v1');
  assert.equal(unknown.model, 'kimi-k3');
  assert.equal(kimi.provider, 'kimi');
});

test('selectModel updates only the model field', () => {
  const base = { ...C.DEFAULT_SETTINGS };
  const next = P.selectModel(base, ' gpt-5.4 ');
  assert.equal(next.model, 'gpt-5.4');
  assert.equal(next.provider, 'openai');
  assert.equal(next.baseUrl, 'https://api.openai.com/v1');
  assert.equal(base.model, 'gpt-5.4-mini');
  assert.equal(P.selectModel(base, 42).model, '');
});

test('applyAdvancedBaseUrl re-identifies preset providers and marks other URLs custom', () => {
  const base = { ...C.DEFAULT_SETTINGS };
  const kimi = P.applyAdvancedBaseUrl(base, 'https://api.moonshot.cn/v1/');
  assert.equal(kimi.provider, 'kimi');
  assert.equal(kimi.baseUrl, 'https://api.moonshot.cn/v1/');
  assert.equal(kimi.model, 'gpt-5.4-mini');
  const deepseekAlias = P.applyAdvancedBaseUrl(base, 'https://api.deepseek.com/v1');
  assert.equal(deepseekAlias.provider, 'deepseek');
  assert.equal(deepseekAlias.model, 'gpt-5.4-mini');
  const proxy = P.applyAdvancedBaseUrl(kimi, '  https://my-proxy.example.com/v1  ');
  assert.equal(proxy.provider, 'custom');
  assert.equal(proxy.baseUrl, 'https://my-proxy.example.com/v1');
  assert.equal(proxy.model, 'gpt-5.4-mini');
  assert.equal(base.provider, 'openai');
  const cleared = P.applyAdvancedBaseUrl(kimi, '   ');
  assert.equal(cleared.baseUrl, '');
  assert.equal(cleared.provider, 'kimi');
  assert.equal(cleared.model, 'gpt-5.4-mini');
  assert.equal(P.applyAdvancedBaseUrl(kimi, null).baseUrl, '');
});

test('advanced custom URL round-trips through save and normalize as custom', () => {
  let s = P.applyAdvancedBaseUrl({ ...C.DEFAULT_SETTINGS }, 'https://my-proxy.example.com/v1');
  s = C.normalizeSettings(C.serializeSettings(s));
  assert.equal(s.provider, 'custom');
  assert.equal(s.baseUrl, 'https://my-proxy.example.com/v1');
  assert.equal(s.model, 'gpt-5.4-mini');
});

test('text-only model blocks attachments before sending but allows text-only chat', () => {
  const blocked = P.checkModelAttachment({ provider: 'deepseek', model: 'deepseek-v4-pro', hasAttachment: true });
  assert.equal(blocked.ok, false);
  assert.ok(blocked.error.includes('仅支持文字'));
  assert.ok(blocked.error.includes('截图'));
  assert.ok(blocked.error.includes('DeepSeek V4 Pro'));
  assert.ok(blocked.error.includes('deepseek-v4-pro'));
  assert.ok(blocked.error.includes('纯文字'));
  for (const input of [
    { provider: 'deepseek', model: 'deepseek-v4-pro', hasAttachment: false },
    { provider: 'deepseek', model: 'deepseek-v4-pro' },
    { provider: 'deepseek', model: 'deepseek-flash', hasAttachment: true },
    { provider: 'openai', model: 'gpt-5.4-mini', hasAttachment: true },
    { provider: 'openai', model: 'gpt-5.4', hasAttachment: true },
    { provider: 'kimi', model: 'kimi-k3', hasAttachment: true },
    { provider: 'custom', model: 'deepseek-v4-pro', hasAttachment: true },
    { provider: 'custom', model: '', hasAttachment: true },
    { provider: 'deepseek', model: 'my-custom-model', hasAttachment: true },
    { provider: 'openai', model: 'deepseek-v4-pro', hasAttachment: true },
    { provider: 'deepseek', model: 'DEEPSEEK-V4-PRO', hasAttachment: true },
  ]) {
    const verdict = P.checkModelAttachment(input);
    assert.equal(verdict.ok, true, JSON.stringify(input));
    assert.equal(verdict.error, '');
  }
  assert.equal(P.checkModelAttachment().ok, true);
});

test('provider settings never serialize secrets', () => {
  const out = C.serializeSettings({
    provider: 'kimi',
    baseUrl: 'https://api.moonshot.cn/v1',
    model: 'kimi-k3.1-pro',
    apiKey: 'sk-kimi-secret-1234567890',
    secret: 'top-secret-value',
    token: 'tok-value',
    authorization: 'Bearer zzz',
    key: 'plain-key',
  });
  assert.equal(out.provider, 'kimi');
  assert.equal(out.baseUrl, 'https://api.moonshot.cn/v1');
  assert.equal(out.model, 'kimi-k3.1-pro');
  assert.equal(P.getModelInfo(out.provider, out.model).id, 'kimi-k3.1-pro');
  const json = JSON.stringify(out);
  for (const leak of ['sk-kimi-secret', 'Bearer', 'authorization', 'apiKey', 'token', 'secret', 'plain-key']) {
    assert.equal(json.includes(leak), false, `leaked ${leak}`);
  }
});

test('swipe zone sits on the inner edge of the panel and matches constants', () => {
  assert.equal(S.SWIPE_ZONE_WIDTH, 34);
  assert.equal(S.SWIPE_MIN_DISTANCE, 64);
  assert.equal(S.SWIPE_HORIZONTAL_RATIO, 1.5);
  assert.equal(S.getSwipeZoneSide('right'), 'left');
  assert.equal(S.getSwipeZoneSide('left'), 'right');
  assert.equal(S.getSwipeZoneSide('unknown'), 'left');
  assert.equal(S.normalizeSide('left'), 'left');
  assert.equal(S.normalizeSide('top'), 'right');
  assert.equal(S.isInSwipeZone('right', 0, 320), true);
  assert.equal(S.isInSwipeZone('right', 20, 320), true);
  assert.equal(S.isInSwipeZone('right', 34, 320), true);
  assert.equal(S.isInSwipeZone('right', 35, 320), false);
  assert.equal(S.isInSwipeZone('right', 200, 320), false);
  assert.equal(S.isInSwipeZone('right', -1, 320), false);
  assert.equal(S.isInSwipeZone('left', 319, 320), true);
  assert.equal(S.isInSwipeZone('left', 300, 320), true);
  assert.equal(S.isInSwipeZone('left', 286, 320), true);
  assert.equal(S.isInSwipeZone('left', 285, 320), false);
  assert.equal(S.isInSwipeZone('left', 20, 320), false);
  assert.equal(S.isInSwipeZone('left', 321, 320), false);
  assert.equal(S.isInSwipeZone('right', 10, 0), false);
  assert.equal(S.isInSwipeZone('right', 10, NaN), false);
  assert.equal(S.isInSwipeZone('right', NaN, 320), false);
  assert.equal(S.isInSwipeZone('right', 10, 20), true);
  assert.equal(S.isInSwipeZone('left', 5, 20), true);
});

test('collapse swipe direction points outward for each panel side', () => {
  assert.equal(S.getCollapseSwipeDirection('right'), 1);
  assert.equal(S.getCollapseSwipeDirection('left'), -1);
  assert.equal(S.getCollapseSwipeDirection(null), 1);
});

test('isCollapseSwipe accepts long outward horizontal swipes only', () => {
  const ok = (side, dx, dy) => S.isCollapseSwipe(side, dx, dy);
  assert.equal(ok('right', 80, 0), true);
  assert.equal(ok('right', 64, 0), true);
  assert.equal(ok('right', 63, 0), false);
  assert.equal(ok('right', -80, 0), false);
  assert.equal(ok('right', 0, 80), false);
  assert.equal(ok('right', 0, -80), false);
  assert.equal(ok('right', 70, 60), false);
  assert.equal(ok('right', 64, 50), false);
  assert.equal(ok('right', 64, 42), true);
  assert.equal(ok('right', 100, -40), true);
  assert.equal(ok('left', -80, 0), true);
  assert.equal(ok('left', -64, 0), true);
  assert.equal(ok('left', -63, 0), false);
  assert.equal(ok('left', 80, 0), false);
  assert.equal(ok('left', -70, -60), false);
  assert.equal(ok('left', -90, -30), true);
  assert.equal(ok('left', 0, 100), false);
  assert.equal(ok('left', 100, 0), false);
  assert.equal(S.isCollapseSwipe('right', NaN, 0), false);
  assert.equal(S.isCollapseSwipe('right', 80, NaN), false);
  assert.equal(S.isCollapseSwipe('right', '80', 0), false);
  assert.equal(S.isCollapseSwipe('right', 80, 0, { minDistance: 100 }), false);
  assert.equal(S.isCollapseSwipe('right', 100, 0, { minDistance: 100 }), true);
  assert.equal(S.isCollapseSwipe('right', 80, 30, { ratio: 3 }), false);
});

test('swipe intent helpers separate vertical scroll from outward horizontal drag', () => {
  assert.equal(S.isVerticalIntent(0, 20), true);
  assert.equal(S.isVerticalIntent(10, 20), true);
  assert.equal(S.isVerticalIntent(20, 30), true);
  assert.equal(S.isVerticalIntent(0, 5), false);
  assert.equal(S.isVerticalIntent(40, 20), false);
  assert.equal(S.isVerticalIntent(NaN, 20), false);
  assert.equal(S.hasOutwardIntent('right', 15, 0), true);
  assert.equal(S.hasOutwardIntent('right', 10, 0), false);
  assert.equal(S.hasOutwardIntent('right', -20, 0), false);
  assert.equal(S.hasOutwardIntent('right', 15, 20), false);
  assert.equal(S.hasOutwardIntent('left', -15, 0), true);
  assert.equal(S.hasOutwardIntent('left', 15, 0), false);
  assert.equal(S.hasOutwardIntent('left', -15, 20), false);
  assert.equal(S.hasOutwardIntent('right', 15, 0.5), true);
  assert.equal(S.clampSwipeShift('right', 200), 200);
  assert.equal(S.clampSwipeShift('right', 30), 30);
  assert.equal(S.clampSwipeShift('right', -50), 0);
  assert.equal(S.clampSwipeShift('left', -30), -30);
  assert.equal(S.clampSwipeShift('left', -200), -200);
  assert.equal(S.clampSwipeShift('left', 20), 0);
  assert.equal(S.clampSwipeShift('right', 5000), 5000);
  assert.equal(S.clampSwipeShift('left', -5000), -5000);
  assert.equal(S.clampSwipeShift('right', NaN), 0);
  assert.equal(S.clampSwipeShift('left', null), 0);
});

test('describeHttpError explains HTTP 402 balance exhaustion without leaking keys', () => {
  const empty = A.describeHttpError(402, '');
  assert.match(empty, /402/);
  assert.match(empty, /余额不足/);
  assert.match(empty, /^账户余额不足/);
  const secret = 'sk-ds-balance-secret-987654';
  const body = JSON.stringify({ error: { message: `Insufficient Balance: ${secret}` } });
  const msg = A.describeHttpError(402, body, [secret]);
  assert.equal(msg.includes(secret), false);
  assert.ok(msg.includes('[已隐藏]'));
  assert.ok(msg.includes('Insufficient Balance'));
  assert.match(msg, /余额不足/);
  assert.ok(msg.includes('402'));
  const raw = A.describeHttpError(402, 'balance exhausted for sk-raw-402-key-001');
  assert.equal(raw.includes('sk-raw-402-key-001'), false);
  assert.match(raw, /余额不足/);
  assert.ok(raw.includes('balance exhausted'));
  assert.match(A.describeHttpError(402, 'x'.repeat(600)), /余额不足/);
});

/* ================= 0.4.0: enter to send ================= */

test('shouldSendOnEnter sends on plain Enter on every platform and keeps newline modifiers', () => {
  assert.equal(A.shouldSendOnEnter({ key: 'Enter' }), true);
  assert.equal(A.shouldSendOnEnter({ key: 'Enter', ctrlKey: true }), true);
  assert.equal(A.shouldSendOnEnter({ key: 'Enter', metaKey: true }), true);
  assert.equal(A.shouldSendOnEnter({ key: 'Enter', shiftKey: true }), false);
  assert.equal(A.shouldSendOnEnter({ key: 'Enter', altKey: true }), false);
  assert.equal(A.shouldSendOnEnter({ key: 'Enter', shiftKey: true, ctrlKey: true }), false);
  assert.equal(A.shouldSendOnEnter({ key: 'Enter', isComposing: true }), false);
  assert.equal(A.shouldSendOnEnter({ key: 'Enter', keyCode: 229 }), false);
  assert.equal(A.shouldSendOnEnter({ key: 'Process', keyCode: 229 }), false);
  assert.equal(A.shouldSendOnEnter({ key: 'a' }), false);
  assert.equal(A.shouldSendOnEnter({}), false);
  assert.equal(A.shouldSendOnEnter(null), false);
  assert.equal(A.shouldSendOnEnter(undefined), false);
  assert.equal(A.shouldSendOnEnter('Enter'), false);
});

test('panel key handler sends through shouldSendOnEnter without a mobile exemption', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'panel.mjs'), 'utf8');
  const start = src.indexOf('  handleInputKeyDown(e) {');
  assert.ok(start >= 0);
  const end = src.indexOf('\n  }', start);
  const body = src.slice(start, end);
  assert.match(body, /shouldSendOnEnter\(e\)/);
  assert.match(body, /preventDefault\(\)/);
  assert.equal(/isMobile/.test(body), false);
  assert.equal(/isComposing/.test(body), false);
});

/* ================= 0.4.0: full swipe exit ================= */

test('computeCollapseShift moves the panel fully past its own edge for both sides', () => {
  assert.equal(S.computeCollapseShift('right', 360), 384);
  assert.equal(S.computeCollapseShift('left', 360), -384);
  assert.equal(S.computeCollapseShift('right', 360, 0), 360);
  assert.equal(S.computeCollapseShift('left', 360, 40), -400);
  assert.equal(S.computeCollapseShift('right', 0), 344);
  assert.equal(S.computeCollapseShift('right', -5), 344);
  assert.equal(S.computeCollapseShift('right', NaN), 344);
  assert.equal(S.computeCollapseShift(null, 300), 324);
  assert.equal(S.computeCollapseShift('right', 360, -10), 384);
  assert.equal(S.computeCollapseShift('right', 360, NaN), 384);
  assert.equal('SWIPE_MAX_SHIFT' in S, false);
  assert.ok(S.computeCollapseShift('right', 360) > 360);
  assert.ok(S.computeCollapseShift('left', 360) < -360);
});

test('buildCollapseKeyframes animates from the drag offset to the exit shift', () => {
  assert.deepEqual(S.buildCollapseKeyframes(48, 384), [
    { transform: 'translateX(48px)' },
    { transform: 'translateX(384px)' },
  ]);
  assert.deepEqual(S.buildCollapseKeyframes(-30, -384), [
    { transform: 'translateX(-30px)' },
    { transform: 'translateX(-384px)' },
  ]);
  assert.deepEqual(S.buildCollapseKeyframes(NaN, 300), [
    { transform: 'translateX(0px)' },
    { transform: 'translateX(300px)' },
  ]);
  assert.ok(S.SWIPE_CLOSE_DURATION_MS >= 180 && S.SWIPE_CLOSE_DURATION_MS <= 240);
});

test('panel swipe close uses WAAPI exit animation with timeout fallback', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'panel.mjs'), 'utf8');
  assert.match(src, /animateSwipeClose/);
  assert.match(src, /computeCollapseShift\(side, width\)/);
  assert.match(src, /\.animate\(buildCollapseKeyframes\(from, toShift\)/);
  assert.match(src, /fill: 'forwards'/);
  assert.match(src, /this\.later\(finish, SWIPE_CLOSE_TIMEOUT_MS\)/);
  const cancelBody = src.slice(src.indexOf('  cancelSwipe() {'), src.indexOf('  handleInputKeyDown(e) {'));
  assert.match(cancelBody, /stopSwipeAnimation\(\)/);
  assert.match(src, /isSwipeExitComplete\(side, from, width\)/);
  assert.match(src, /computeSwipeVelocity\(s\.samples/);
  assert.match(src, /shouldCollapseSwipe\(s\.side, dx, dy, velocity\)/);
  assert.match(src, /appendSwipeSample\(s, e\)/);
  assert.equal(/SWIPE_MAX_SHIFT/.test(src), false);
  const swipeSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'swipe.mjs'), 'utf8');
  assert.equal(/SWIPE_MAX_SHIFT/.test(swipeSrc), false);
});

/* ================= 0.5.0: swipe follow, velocity close and exit ================= */

test('swipe constants expose the unclamped follow and fast-close thresholds', () => {
  assert.equal(S.SWIPE_FAST_VELOCITY, 0.45);
  assert.ok(S.SWIPE_VELOCITY_WINDOW_MS >= 100 && S.SWIPE_VELOCITY_WINDOW_MS <= 150);
  assert.equal(S.SWIPE_VERTICAL_SLOP, 12);
  assert.ok(S.SWIPE_INTENT_DISTANCE > 0 && S.SWIPE_MIN_DISTANCE === 64);
  for (const key of Object.keys(S)) assert.notEqual(key, 'SWIPE_MAX_SHIFT');
});

test('clampSwipeShift tracks the outward drag without any upper limit', () => {
  assert.equal(S.clampSwipeShift('right', 0), 0);
  assert.equal(S.clampSwipeShift('left', 0), 0);
  for (const dx of [1, 30, 64, 96, 97, 200, 5000]) {
    assert.equal(S.clampSwipeShift('right', dx), dx);
    assert.equal(S.clampSwipeShift('left', -dx), -dx);
    assert.equal(S.clampSwipeShift('right', -dx), 0);
    assert.equal(S.clampSwipeShift('left', dx), 0);
  }
  assert.equal(S.clampSwipeShift('right', NaN), 0);
  assert.equal(S.clampSwipeShift('left', undefined), 0);
  assert.equal(S.clampSwipeShift('right', Infinity), 0);
});

test('computeSwipeVelocity estimates velocity from a recent window using interval medians', () => {
  const steady = S.computeSwipeVelocity([
    { t: 0, x: 0, y: 0 },
    { t: 20, x: 20, y: 0 },
    { t: 40, x: 40, y: 0 },
    { t: 60, x: 60, y: 0 },
  ]);
  close(steady.vx, 1);
  assert.equal(steady.vy, 0);
  assert.equal(steady.spanMs, 60);
  assert.equal(steady.sampleCount, 4);

  const leftward = S.computeSwipeVelocity([
    { t: 0, x: 400, y: 10 },
    { t: 50, x: 350, y: 0 },
  ]);
  close(leftward.vx, -1);
  close(leftward.vy, -0.2);

  const spike = S.computeSwipeVelocity([
    { t: 0, x: 0, y: 0 },
    { t: 16, x: 16, y: 0 },
    { t: 32, x: 100, y: 0 },
    { t: 48, x: 48, y: 0 },
    { t: 64, x: 64, y: 0 },
  ]);
  close(spike.vx, 1);
  assert.equal(spike.sampleCount, 5);

  const stale = S.computeSwipeVelocity([
    { t: 0, x: 0, y: 0 },
    { t: 10, x: 100, y: 0 },
    { t: 400, x: 100, y: 0 },
  ], { endTime: 400 });
  assert.equal(stale.vx, 0);
  assert.equal(stale.sampleCount, 1);

  const clamped = S.computeSwipeVelocity([
    { t: 0, x: 0, y: 0 },
    { t: 10, x: 100, y: 0 },
    { t: 400, x: 100, y: 0 },
  ], { endTime: 20, windowMs: 120 });
  close(clamped.vx, 10);
  assert.equal(clamped.sampleCount, 2);

  assert.deepEqual(S.computeSwipeVelocity([]), { vx: 0, vy: 0, spanMs: 0, sampleCount: 0 });
  assert.deepEqual(S.computeSwipeVelocity(null), { vx: 0, vy: 0, spanMs: 0, sampleCount: 0 });
  assert.deepEqual(S.computeSwipeVelocity([{ t: 0, x: 5, y: 5 }]), { vx: 0, vy: 0, spanMs: 0, sampleCount: 1 });

  const filtered = S.computeSwipeVelocity([
    { t: 0, x: 0, y: 0 },
    { t: NaN, x: 10, y: 0 },
    { t: 10, x: NaN, y: 0 },
    null,
    { t: 20, x: 20, y: 0 },
  ]);
  close(filtered.vx, 1);
  assert.equal(filtered.sampleCount, 2);

  const sameTime = S.computeSwipeVelocity([
    { t: 0, x: 0, y: 0 },
    { t: 0, x: 50, y: 0 },
  ]);
  assert.equal(sameTime.vx, 0);
  assert.equal(sameTime.spanMs, 0);

  const unsorted = S.computeSwipeVelocity([
    { t: 40, x: 40, y: 0 },
    { t: 0, x: 0, y: 0 },
    { t: 20, x: 20, y: 0 },
  ]);
  close(unsorted.vx, 1);
});

test('isFastCollapseSwipe accepts outward horizontal flicks and rejects reverse or vertical ones', () => {
  const v = (vx, vy = 0) => ({ vx, vy });
  assert.equal(S.isFastCollapseSwipe('right', 30, 0, v(0.6)), true);
  assert.equal(S.isFastCollapseSwipe('left', -30, 0, v(-0.6)), true);
  assert.equal(S.isFastCollapseSwipe('right', 20, 0, v(0.45)), true);
  assert.equal(S.isFastCollapseSwipe('right', 20, 0, v(0.44)), false);
  assert.equal(S.isFastCollapseSwipe('left', -20, 0, v(-0.45)), true);
  assert.equal(S.isFastCollapseSwipe('left', -20, 0, v(-0.44)), false);
  assert.equal(S.isFastCollapseSwipe('right', 30, 0, v(-0.8)), false);
  assert.equal(S.isFastCollapseSwipe('left', -30, 0, v(0.8)), false);
  assert.equal(S.isFastCollapseSwipe('right', 30, 10, v(0.8, 0.6)), false);
  assert.equal(S.isFastCollapseSwipe('right', 30, 10, v(0.8, 0.5)), true);
  assert.equal(S.isFastCollapseSwipe('right', 30, 0, v(0.6, -0.9)), false);
  assert.equal(S.isFastCollapseSwipe('left', -30, 0, v(-0.8, -0.6)), false);
  assert.equal(S.isFastCollapseSwipe('left', -30, 0, v(-0.8, 0.5)), true);
  assert.equal(S.isFastCollapseSwipe('right', -5, 0, v(0.8)), false);
  assert.equal(S.isFastCollapseSwipe('left', 5, 0, v(-0.8)), false);
  assert.equal(S.isFastCollapseSwipe('right', 0, 0, v(0.8)), true);
  assert.equal(S.isFastCollapseSwipe('right', 30, 0, null), false);
  assert.equal(S.isFastCollapseSwipe('right', 30, 0, { vx: NaN, vy: 0 }), false);
  assert.equal(S.isFastCollapseSwipe('right', NaN, 0, v(0.8)), false);
  assert.equal(S.isFastCollapseSwipe('right', 30, 0, v(0.6), { minVelocity: 0.7 }), false);
  assert.equal(S.isFastCollapseSwipe('right', 30, 0, v(0.6), { ratio: 1 }), true);
  assert.equal(S.isFastCollapseSwipe('right', 30, 0, v(0.8, 0.6), { ratio: 1 }), true);
});

test('shouldCollapseSwipe combines slow distance drags with fast flicks and ignores reverse or vertical ones', () => {
  const slow = { vx: 0.2, vy: 0 };
  assert.equal(S.shouldCollapseSwipe('right', 64, 0, slow), true);
  assert.equal(S.shouldCollapseSwipe('right', 63, 0, slow), false);
  assert.equal(S.shouldCollapseSwipe('left', -64, 0, slow), true);
  assert.equal(S.shouldCollapseSwipe('left', -63, 0, slow), false);
  const fast = { vx: 0.6, vy: 0 };
  assert.equal(S.shouldCollapseSwipe('right', 20, 0, fast), true);
  assert.equal(S.shouldCollapseSwipe('left', -20, 0, { vx: -0.6, vy: 0 }), true);
  assert.equal(S.shouldCollapseSwipe('right', -70, 0, { vx: -0.9, vy: 0 }), false);
  assert.equal(S.shouldCollapseSwipe('left', 70, 0, { vx: 0.9, vy: 0 }), false);
  assert.equal(S.shouldCollapseSwipe('right', 5, 40, { vx: 0.1, vy: 1.2 }), false);
  assert.equal(S.shouldCollapseSwipe('right', 40, 40, { vx: 0.6, vy: 1.2 }), false);
  assert.equal(S.shouldCollapseSwipe('right', 20, 0, undefined), false);
});

test('isSwipeExitComplete detects when the panel has already left the viewport', () => {
  assert.equal(S.isSwipeExitComplete('right', 384, 360), true);
  assert.equal(S.isSwipeExitComplete('right', 383.9, 360), false);
  assert.equal(S.isSwipeExitComplete('right', 400, 360), true);
  assert.equal(S.isSwipeExitComplete('right', 0, 360), false);
  assert.equal(S.isSwipeExitComplete('right', -400, 360), false);
  assert.equal(S.isSwipeExitComplete('left', -384, 360), true);
  assert.equal(S.isSwipeExitComplete('left', -383, 360), false);
  assert.equal(S.isSwipeExitComplete('left', 384, 360), false);
  assert.equal(S.isSwipeExitComplete('right', 344, 0), true);
  assert.equal(S.isSwipeExitComplete('right', 343, 0), false);
  assert.equal(S.isSwipeExitComplete('left', -344, NaN), true);
  assert.equal(S.isSwipeExitComplete('right', 380, 360, 40), false);
  assert.equal(S.isSwipeExitComplete('right', 400, 360, 40), true);
  assert.equal(S.isSwipeExitComplete('right', 384, 360, NaN), true);
  assert.equal(S.isSwipeExitComplete('right', NaN, 360), false);
});

/* ================= 0.5.0: SnapDOM capture ================= */

function fakeCaptureEnv() {
  const win = {
    devicePixelRatio: 1,
    scrollX: 0,
    scrollY: 0,
    innerWidth: 1000,
    innerHeight: 800,
    getComputedStyle: () => ({ backgroundColor: 'rgb(255, 255, 255)' }),
  };
  const doc = {
    body: { nodeName: 'BODY' },
    documentElement: { clientWidth: 1000, clientHeight: 800 },
    querySelectorAll: () => [],
  };
  return { win, doc, viewRect: { left: 0, top: 0, width: 1000, height: 800 } };
}

function fakeCanvas(encode) {
  const canvas = { width: 1000, height: 800, encodeCalls: 0 };
  canvas.toDataURL = () => {
    canvas.encodeCalls += 1;
    return encode ? encode() : 'data:image/png;base64,QUJD';
  };
  return canvas;
}

function fakeSnapdomResult(canvas, warnings = []) {
  const result = {
    warnings,
    toCanvasCalls: 0,
    toPngCalls: 0,
    toCanvas() {
      result.toCanvasCalls += 1;
      return Promise.resolve(canvas);
    },
    toPng() {
      result.toPngCalls += 1;
      return Promise.resolve('data:image/png;base64,UE5H');
    },
  };
  return result;
}

test('capture uses SnapDOM as its single renderer with no legacy fallback code', () => {
  assert.equal(K.CAPTURE_RENDERER, 'snapdom');
  assert.equal(K.CAPTURE_IGNORE_SELECTOR, '[data-saia-root]');
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'capture.mjs'), 'utf8');
  assert.match(src, /import \{ snapdom \} from '@zumer\/snapdom'/);
  assert.match(src, /result\.toCanvas\(\)/);
  assert.equal(/html2canvas|foreignObject|buildFallbackCaptureOptions|shouldFallbackToCanvasRenderer|CAPTURE_FALLBACK_LIMITATION|buildCaptureOptions/.test(src), false);
});

test('buildSnapdomOptions configures the viewport SnapDOM capture', () => {
  const ignoreRoot = { nodeName: 'DIV' };
  ignoreRoot.contains = (el) => !!(el && el.child === true);
  const opts = K.buildSnapdomOptions({
    scale: 2,
    backgroundColor: 'rgb(250, 250, 250)',
    ignoreRoot,
    clip: { left: 12, top: 34, width: 800, height: 600 },
  });
  assert.equal(opts.engine, 'svg');
  assert.deepEqual(opts.clip, { x: 12, y: 34, width: 800, height: 600 });
  assert.notEqual(opts.clip, 'viewport');
  assert.equal(opts.dpr, 2);
  assert.equal(opts.backgroundColor, 'rgb(250, 250, 250)');
  assert.equal(opts.excludeMode, 'remove');
  assert.equal(opts.fast, true);
  assert.equal(opts.compress, true);
  assert.equal(opts.embedFonts, 'auto');
  assert.equal(opts.cache, 'soft');
  assert.ok(Array.isArray(opts.exclude));
  assert.equal(opts.exclude.length, 2);
  assert.equal(opts.exclude[0], '[data-saia-root]');
  assert.equal(typeof opts.exclude[1], 'function');
  const predicate = opts.exclude[1];
  assert.equal(predicate(ignoreRoot), true);
  assert.equal(predicate({ child: true }), true);
  assert.equal(predicate({ child: false }), false);
  assert.equal(predicate(null), false);

  const bare = { nodeName: 'DIV' };
  const bareOpts = K.buildSnapdomOptions({ scale: NaN, backgroundColor: '', ignoreRoot: bare });
  assert.equal(bareOpts.dpr, 1);
  assert.equal(bareOpts.backgroundColor, '#ffffff');
  assert.equal(bareOpts.exclude[1](bare), true);
  assert.equal(bareOpts.exclude[1]({ nodeName: 'SPAN' }), false);

  const noRoot = K.buildSnapdomOptions(null);
  assert.equal(noRoot.dpr, 1);
  assert.equal(noRoot.backgroundColor, '#ffffff');
  assert.equal(noRoot.fast, true);
  assert.deepEqual(noRoot.clip, { x: 0, y: 0, width: 0, height: 0 });
  assert.deepEqual(noRoot.exclude, ['[data-saia-root]']);
  assert.equal(K.buildSnapdomOptions({ scale: -3 }).dpr, 1);
  assert.equal(K.buildSnapdomOptions({ scale: 0.75 }).dpr, 0.75);

  const xy = K.buildSnapdomOptions({ clip: { x: 5, y: 6, width: 700.9, height: 500.2 } });
  assert.deepEqual(xy.clip, { x: 5, y: 6, width: 700, height: 500 });
  const rect = K.buildSnapdomOptions({ clip: { left: 50, top: 30, width: 640, height: 480 } });
  assert.deepEqual(rect.clip, { x: 50, y: 30, width: 640, height: 480 });
});

test('0.7.1: capture module no longer maps SnapDOM warnings into user-facing text', () => {
  assert.equal(K.mapSnapdomWarnings, undefined);
  assert.equal(K.describeLimitations, undefined);
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'capture.mjs'), 'utf8');
  assert.equal(/mapSnapdomWarnings|describeLimitations|WARNING_DETAILS|WARNING_CODE_RE|limitations/.test(src), false);
  assert.equal(/result\.warnings/.test(src), false);
  assert.equal(src.includes('页面渲染截图与系统截屏'), false);
  assert.equal(src.includes('部分页面效果未能完全还原'), false);
  assert.equal(src.includes('首次栅格化为空'), false);
  assert.equal(src.includes('reconcile-risk'), false);
  assert.match(src, /BLANK_CAPTURE_MESSAGE = '截图失败：截图引擎返回空白图像，请重试'/);
});

test('sanitizeCaptureError redacts URLs, tokens and data URLs before truncating', () => {
  assert.equal(K.sanitizeCaptureError(''), '截图失败：未知错误');
  assert.equal(K.sanitizeCaptureError(null), '截图失败：未知错误');
  assert.equal(K.sanitizeCaptureError(new Error('')), '截图失败：未知错误');
  assert.equal(K.sanitizeCaptureError('render boom'), '截图失败：render boom');
  assert.equal(K.sanitizeCaptureError('截图失败：未生成有效的图像'), '截图失败：未生成有效的图像');
  const leak = K.sanitizeCaptureError(new Error('Failed loading https://secret.example/a?token=abc123 sk-secret-123456'));
  assert.match(leak, /^截图失败：/);
  assert.equal(leak.includes('https://'), false);
  assert.equal(leak.includes('secret.example'), false);
  assert.equal(leak.includes('abc123'), false);
  assert.equal(leak.includes('sk-secret-123456'), false);
  assert.ok(leak.includes('[链接已隐藏]'));
  const data = K.sanitizeCaptureError(new Error('bad data:image/png;base64,QUJDREVG'));
  assert.equal(data.includes('QUJDREVG'), false);
  assert.ok(data.includes('[资源已隐藏]'));
  const token = K.sanitizeCaptureError(new Error('fetch failed token=abc123secret api_key=sk-123456'));
  assert.equal(token.includes('abc123secret'), false);
  assert.equal(token.includes('sk-123456'), false);
  const long = K.sanitizeCaptureError('x'.repeat(500));
  assert.equal(long.length, '截图失败：'.length + 200 + 1);
  assert.ok(long.endsWith('…'));
});

test('captureViewport renders once through SnapDOM, excludes the assistant root and encodes once', async () => {
  const env = fakeCaptureEnv();
  const ignoreRoot = { nodeName: 'DIV' };
  ignoreRoot.contains = (el) => !!(el && el.child === true);
  const canvas = fakeCanvas();
  const fake = fakeSnapdomResult(canvas);
  const calls = [];
  const result = await K.captureViewport({
    ...env,
    ignoreRoot,
    snapdomImpl: (el, options) => {
      calls.push({ el, options });
      return Promise.resolve(fake);
    },
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].el, env.doc.body);
  const opts = calls[0].options;
  assert.equal(opts.engine, 'svg');
  assert.deepEqual(opts.clip, { x: 0, y: 0, width: 1000, height: 800 });
  assert.equal(opts.dpr, G.computeCaptureScale(1000, 800, 1));
  assert.equal(opts.dpr, 1);
  assert.equal(opts.backgroundColor, 'rgb(255, 255, 255)');
  assert.equal(opts.excludeMode, 'remove');
  assert.equal(opts.fast, true);
  assert.equal(opts.compress, true);
  assert.equal(opts.embedFonts, 'auto');
  assert.equal(opts.cache, 'soft');
  assert.equal(opts.exclude[0], '[data-saia-root]');
  const predicate = opts.exclude[1];
  assert.equal(predicate(ignoreRoot), true);
  assert.equal(predicate({ child: true }), true);
  assert.equal(predicate({ child: false }), false);
  assert.equal(predicate(null), false);
  assert.equal(fake.toCanvasCalls, 1);
  assert.equal(fake.toPngCalls, 0);
  assert.equal(canvas.encodeCalls, 1);
  assert.equal(result.canvas, canvas);
  assert.equal(result.dataUrl, 'data:image/png;base64,QUJD');
  assert.equal(result.renderer, 'snapdom');
  assert.equal('limitations' in result, false);
  assert.equal('warnings' in result, false);
  assert.equal(result.scale, 1);
  assert.deepEqual(result.viewRect, { left: 0, top: 0, width: 1000, height: 800 });
});

test('captureViewport derives dpr from computeCaptureScale and keeps capture limits', async () => {
  const env = fakeCaptureEnv();
  let seen = null;
  const run = (extra) => K.captureViewport({
    ...env,
    ...extra,
    snapdomImpl: (el, options) => {
      seen = options;
      return Promise.resolve(fakeSnapdomResult(fakeCanvas()));
    },
  });
  await run({ win: { ...env.win, devicePixelRatio: 2 } });
  assert.equal(seen.dpr, 2);
  assert.equal(G.CAPTURE_LIMITS.maxSide, 2560);
  assert.equal(G.CAPTURE_LIMITS.maxPixels, 4500000);
  await run({ win: { ...env.win, devicePixelRatio: 8 } });
  assert.equal(seen.dpr, G.computeCaptureScale(1000, 800, 8));
  assert.ok(seen.dpr < 4);
  await run({ win: { ...env.win, devicePixelRatio: 2 }, viewRect: { left: 0, top: 0, width: 2000, height: 1500 } });
  assert.equal(seen.dpr, G.computeCaptureScale(2000, 1500, 2));
  assert.ok(seen.dpr < 2);
  await run({ win: { ...env.win, devicePixelRatio: NaN } });
  assert.equal(seen.dpr, 1);
});

test('0.7.1: SnapDOM warnings (including reconcile-risk) never surface as user-facing text', async () => {
  const env = fakeCaptureEnv();
  const secretUrl = 'https://secret.example/path?token=sk-secret-123456';
  const warnings = [
    { code: 'image-fallback', message: `failed ${secretUrl}`, detail: { url: secretUrl, token: 'sk-secret-123456' } },
    { code: 'image-fallback', message: `again ${secretUrl}` },
    { code: 'canvas-tainted', message: secretUrl },
    { code: 'reconcile-risk', message: secretUrl },
    { code: 'weird-code', message: secretUrl },
  ];
  const canvas = fakeCanvas();
  const fake = fakeSnapdomResult(canvas, warnings);
  const result = await K.captureViewport({
    ...env,
    snapdomImpl: () => Promise.resolve(fake),
  });
  assert.equal(fake.toCanvasCalls, 1);
  assert.equal(fake.toPngCalls, 0);
  assert.equal(canvas.encodeCalls, 1);
  assert.equal(result.canvas, canvas);
  assert.equal(result.dataUrl, 'data:image/png;base64,QUJD');
  assert.equal(result.renderer, 'snapdom');
  assert.equal('limitations' in result, false);
  assert.equal('warnings' in result, false);
  const serialized = JSON.stringify(result);
  for (const bad of ['https', 'secret', 'token', 'sk-', 'reconcile-risk', 'image-fallback', 'canvas-tainted',
    '页面渲染截图与系统截屏', '部分页面效果未能完全还原', 'weird-code']) {
    assert.equal(serialized.includes(bad), false, `result leaked ${bad}`);
  }
});

test('captureViewport fails with a redacted error without a second render when SnapDOM rejects', async () => {
  const env = fakeCaptureEnv();
  let calls = 0;
  await assert.rejects(
    () => K.captureViewport({
      ...env,
      snapdomImpl: () => {
        calls += 1;
        return Promise.reject(new Error('Failed https://secret.example/a?token=abc123 sk-secret-123456'));
      },
    }),
    (err) => {
      assert.match(err.message, /^截图失败：/);
      assert.equal(err.message.includes('http'), false);
      assert.equal(err.message.includes('secret'), false);
      assert.equal(err.message.includes('abc123'), false);
      return true;
    },
  );
  assert.equal(calls, 1);
  let syncCalls = 0;
  await assert.rejects(
    () => K.captureViewport({
      ...env,
      snapdomImpl: () => {
        syncCalls += 1;
        throw new Error('sync boom https://secret.example/b');
      },
    }),
    (err) => /^截图失败：/.test(err.message) && !err.message.includes('secret.example'),
  );
  assert.equal(syncCalls, 1);
});

test('captureViewport rejects missing or empty SnapDOM results without encoding', async () => {
  const env = fakeCaptureEnv();
  for (const bad of [null, undefined, {}, { toCanvas: 'nope' }]) {
    let calls = 0;
    await assert.rejects(
      () => K.captureViewport({
        ...env,
        snapdomImpl: () => {
          calls += 1;
          return Promise.resolve(bad);
        },
      }),
      /截图失败：未生成有效的图像/,
    );
    assert.equal(calls, 1);
  }
  const empty = fakeCanvas();
  empty.width = 0;
  empty.height = 0;
  let canvasCalls = 0;
  const fakeEmpty = {
    warnings: [],
    toCanvas() {
      canvasCalls += 1;
      return Promise.resolve(empty);
    },
  };
  let snapCalls = 0;
  await assert.rejects(
    () => K.captureViewport({
      ...env,
      snapdomImpl: () => {
        snapCalls += 1;
        return Promise.resolve(fakeEmpty);
      },
    }),
    /截图失败：未生成有效的图像/,
  );
  assert.equal(snapCalls, 1);
  assert.equal(canvasCalls, 1);
  assert.equal(empty.encodeCalls, 0);
});

test('captureViewport redacts toCanvas and encode failures and still renders only once', async () => {
  const env = fakeCaptureEnv();
  let snapCalls = 0;
  const impl = (result) => () => {
    snapCalls += 1;
    return Promise.resolve(result);
  };

  let toCanvasCalls = 0;
  const toCanvasRej = {
    warnings: [],
    toCanvas() {
      toCanvasCalls += 1;
      return Promise.reject(new Error('toCanvas boom https://secret.example/c?token=abc123'));
    },
  };
  await assert.rejects(
    () => K.captureViewport({ ...env, snapdomImpl: impl(toCanvasRej) }),
    (err) => /^截图失败：/.test(err.message)
      && !err.message.includes('secret.example')
      && !err.message.includes('abc123')
      && !err.message.includes('http'),
  );
  assert.equal(snapCalls, 1);
  assert.equal(toCanvasCalls, 1);

  snapCalls = 0;
  const throwing = fakeCanvas(() => {
    throw new Error('Tainted canvas https://secret.example/d sk-secret-123456');
  });
  await assert.rejects(
    () => K.captureViewport({ ...env, snapdomImpl: impl(fakeSnapdomResult(throwing)) }),
    (err) => /^截图失败：/.test(err.message) && !err.message.includes('secret') && !err.message.includes('http'),
  );
  assert.equal(snapCalls, 1);
  assert.equal(throwing.encodeCalls, 1);

  snapCalls = 0;
  const blank = fakeCanvas(() => '');
  await assert.rejects(
    () => K.captureViewport({ ...env, snapdomImpl: impl(fakeSnapdomResult(blank)) }),
    /截图失败：未生成有效的图像/,
  );
  assert.equal(snapCalls, 1);
  assert.equal(blank.encodeCalls, 1);
});

test('captureViewport validates its context, viewport and renderer', async () => {
  const env = fakeCaptureEnv();
  await assert.rejects(() => K.captureViewport(), /截图失败：缺少页面上下文/);
  await assert.rejects(() => K.captureViewport({ win: env.win, doc: { body: {} }, viewRect: env.viewRect }), /截图失败：缺少页面上下文/);
  await assert.rejects(() => K.captureViewport({ ...env, viewRect: { left: 0, top: 0, width: 0, height: 800 } }), /截图失败：当前视口尺寸无效/);
  await assert.rejects(() => K.captureViewport({ ...env, viewRect: null }), /截图失败：当前视口尺寸无效/);
  await assert.rejects(() => K.captureViewport({ ...env, snapdomImpl: 'nope' }), /截图失败：截图引擎不可用/);
  await assert.rejects(() => K.captureViewport({ ...env, snapdomImpl: null }), /截图失败：截图引擎不可用/);
});

test('capture canvas helpers validate and crop captures', () => {
  assert.equal(K.isValidCaptureCanvas({ width: 800, height: 600 }), true);
  assert.equal(K.isValidCaptureCanvas({ width: 0, height: 600 }), false);
  assert.equal(K.isValidCaptureCanvas({ width: 800, height: 0.5 }), false);
  assert.equal(K.isValidCaptureCanvas(null), false);
  assert.equal(K.isValidCaptureDataUrl('data:image/png;base64,AAAA'), true);
  assert.equal(K.isValidCaptureDataUrl('data:image/jpeg;base64,AAAA'), true);
  assert.equal(K.isValidCaptureDataUrl(''), false);
  assert.equal(K.isValidCaptureDataUrl('https://example.com/a.png'), false);
  assert.equal(typeof K.cropCaptureCanvas, 'function');
  assert.equal(typeof K.canvasToPngDataUrl, 'function');
});

/* ================= 0.5.1: blank raster retry and explicit clip ================= */

function fakePixelCanvas(fill) {
  const canvas = { width: 100, height: 80, encodeCalls: 0 };
  const colorAt = typeof fill === 'function' ? fill : () => fill;
  canvas.getContext = (kind) => {
    if (kind !== '2d') return null;
    return {
      getImageData(sx, sy, sw, sh) {
        const w = Math.max(0, Math.round(sw));
        const h = Math.max(0, Math.round(sh));
        const data = new Uint8ClampedArray(w * h * 4);
        for (let y = 0; y < h; y += 1) {
          for (let x = 0; x < w; x += 1) {
            const px = colorAt(sx + x, sy + y);
            const i = (y * w + x) * 4;
            data[i] = px[0];
            data[i + 1] = px[1];
            data[i + 2] = px[2];
            data[i + 3] = px.length > 3 ? px[3] : 255;
          }
        }
        return { width: w, height: h, data };
      },
    };
  };
  canvas.toDataURL = () => {
    canvas.encodeCalls += 1;
    return 'data:image/png;base64,QUJD';
  };
  return canvas;
}

function fakeSequenceSnapdomResult(canvases, warnings = []) {
  const result = {
    warnings,
    toCanvasCalls: 0,
    toCanvas() {
      result.toCanvasCalls += 1;
      const idx = Math.min(result.toCanvasCalls - 1, canvases.length - 1);
      return Promise.resolve(canvases[idx]);
    },
  };
  return result;
}

function fakeContentDoc() {
  return {
    body: {
      nodeName: 'BODY',
      nodeType: 1,
      tagName: 'BODY',
      childNodes: [{ nodeType: 3, nodeValue: '笔记正文' }],
    },
    documentElement: { clientWidth: 1000, clientHeight: 800 },
    querySelectorAll: () => [],
  };
}

function fakeRafWin(base) {
  const state = { calls: 0 };
  const win = {
    ...base,
    requestAnimationFrame(cb) {
      state.calls += 1;
      cb(state.calls * 16);
      return state.calls;
    },
  };
  return { win, state };
}

test('captureViewport passes an explicit page-coordinate clip rect and fast:true even when scrolled', async () => {
  const env = fakeCaptureEnv();
  const viewRect = { left: 50, top: 30, width: 800, height: 600 };
  let seen = null;
  const canvas = fakeCanvas();
  const result = await K.captureViewport({
    win: { ...env.win, scrollX: 200, scrollY: 400 },
    doc: env.doc,
    viewRect,
    snapdomImpl: (el, options) => {
      seen = options;
      return Promise.resolve(fakeSnapdomResult(canvas));
    },
  });
  assert.deepEqual(seen.clip, { x: 50, y: 30, width: 800, height: 600 });
  assert.equal(seen.fast, true);
  assert.equal(seen.clip === 'viewport', false);
  assert.deepEqual(result.viewRect, { left: 50, top: 30, width: 800, height: 600 });
});

test('hasVisibleCaptureContent detects visible text, images and canvases and skips hidden or assistant nodes', () => {
  assert.equal(K.hasVisibleCaptureContent(null), false);
  assert.equal(K.hasVisibleCaptureContent({ body: null }), false);
  assert.equal(K.hasVisibleCaptureContent({ body: { nodeName: 'BODY' } }), false);
  assert.equal(K.hasVisibleCaptureContent({
    body: { nodeName: 'BODY', childNodes: [{ nodeType: 3, nodeValue: '   \n\t ' }] },
  }), false);
  assert.equal(K.hasVisibleCaptureContent(fakeContentDoc()), true);

  const imgDoc = (img) => ({ body: { nodeName: 'BODY', nodeType: 1, childNodes: [img] } });
  assert.equal(K.hasVisibleCaptureContent(imgDoc({ nodeType: 1, tagName: 'IMG', src: 'cover.png' })), true);
  assert.equal(K.hasVisibleCaptureContent(imgDoc({ nodeType: 1, tagName: 'IMG', naturalWidth: 10, naturalHeight: 10 })), true);
  assert.equal(K.hasVisibleCaptureContent(imgDoc({ nodeType: 1, tagName: 'IMG' })), false);
  assert.equal(K.hasVisibleCaptureContent(imgDoc({ nodeType: 1, tagName: 'CANVAS', width: 32, height: 32 })), true);
  assert.equal(K.hasVisibleCaptureContent(imgDoc({ nodeType: 1, tagName: 'CANVAS', width: 0, height: 0 })), false);

  const styleText = { nodeType: 1, tagName: 'STYLE', childNodes: [{ nodeType: 3, nodeValue: 'body{color:red}' }] };
  assert.equal(K.hasVisibleCaptureContent(imgDoc(styleText)), false);

  const assistantNode = {
    nodeType: 1,
    tagName: 'DIV',
    hasAttribute: (name) => name === 'data-saia-root',
    childNodes: [{ nodeType: 3, nodeValue: '助手面板文字' }],
  };
  assert.equal(K.hasVisibleCaptureContent(imgDoc(assistantNode)), false);

  const hiddenNode = {
    nodeType: 1,
    tagName: 'DIV',
    hasAttribute: (name) => name === 'hidden',
    childNodes: [{ nodeType: 3, nodeValue: '隐藏文字' }],
  };
  assert.equal(K.hasVisibleCaptureContent(imgDoc(hiddenNode)), false);

  const hiddenByStyle = {
    nodeType: 1,
    tagName: 'DIV',
    style: { display: 'none' },
    childNodes: [{ nodeType: 3, nodeValue: '隐藏文字' }],
  };
  assert.equal(K.hasVisibleCaptureContent(imgDoc(hiddenByStyle)), false);

  const hiddenByLayout = {
    nodeType: 1,
    tagName: 'DIV',
    getClientRects: () => [],
    ownerDocument: { defaultView: { getComputedStyle: () => ({ display: 'none', visibility: 'visible' }) } },
    childNodes: [{ nodeType: 3, nodeValue: '隐藏文字' }],
  };
  assert.equal(K.hasVisibleCaptureContent(imgDoc(hiddenByLayout)), false);
});

test('isLikelyBlankCanvas flags uniform or transparent images and accepts content or read failures', () => {
  assert.equal(K.isLikelyBlankCanvas(fakePixelCanvas([255, 255, 255, 255])), true);
  assert.equal(K.isLikelyBlankCanvas(fakePixelCanvas([0, 0, 0, 0])), true);
  assert.equal(K.isLikelyBlankCanvas(fakePixelCanvas((x, y) => (x + y) % 2 ? [252, 252, 252, 255] : [255, 255, 255, 255])), true);
  assert.equal(K.isLikelyBlankCanvas(fakePixelCanvas((x) => (x >= 50 ? [0, 0, 0, 255] : [255, 255, 255, 255]))), false);
  assert.equal(K.isLikelyBlankCanvas(fakePixelCanvas((x, y) => (x === 52 && y === 41 ? [0, 0, 0, 255] : [255, 255, 255, 255]))), false);

  assert.equal(K.isLikelyBlankCanvas(fakeCanvas()), false);
  assert.equal(K.isLikelyBlankCanvas({ width: 0, height: 0 }), false);
  assert.equal(K.isLikelyBlankCanvas(null), false);

  const noCtx = { width: 10, height: 10, getContext: () => null };
  assert.equal(K.isLikelyBlankCanvas(noCtx), false);

  const tainted = {
    width: 10,
    height: 10,
    getContext: () => ({
      getImageData() {
        throw new Error('SecurityError: The canvas is tainted');
      },
    }),
  };
  assert.equal(K.isLikelyBlankCanvas(tainted), false);

  const badData = {
    width: 10,
    height: 10,
    getContext: () => ({ getImageData: () => ({ width: 10, height: 10, data: null }) }),
  };
  assert.equal(K.isLikelyBlankCanvas(badData), false);
});

test('captureViewport retries once on the same SnapDOM result when the first raster is blank', async () => {
  const env = fakeCaptureEnv();
  const { win, state } = fakeRafWin(env.win);
  const doc = fakeContentDoc();
  const first = fakePixelCanvas([255, 255, 255, 255]);
  const second = fakePixelCanvas((x, y) => (x >= 50 && y >= 40 ? [0, 0, 0, 255] : [255, 255, 255, 255]));
  const fake = fakeSequenceSnapdomResult([first, second]);
  const calls = [];
  const result = await K.captureViewport({
    win,
    doc,
    viewRect: env.viewRect,
    snapdomImpl: (el, options) => {
      calls.push({ el, options });
      return Promise.resolve(fake);
    },
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].el, doc.body);
  assert.equal(fake.toCanvasCalls, 2);
  assert.equal(state.calls, 2);
  assert.equal(first.encodeCalls, 0);
  assert.equal(second.encodeCalls, 1);
  assert.equal(result.canvas, second);
  assert.equal(result.dataUrl, 'data:image/png;base64,QUJD');
  assert.equal('limitations' in result, false);
  assert.equal(JSON.stringify(result).includes('首次栅格化为空'), false);
});

test('captureViewport fails with a clear error when both raster attempts are blank', async () => {
  const env = fakeCaptureEnv();
  const { win, state } = fakeRafWin(env.win);
  const doc = fakeContentDoc();
  const first = fakePixelCanvas([255, 255, 255, 255]);
  const second = fakePixelCanvas([255, 255, 255, 255]);
  const fake = fakeSequenceSnapdomResult([first, second]);
  let snapCalls = 0;
  await assert.rejects(
    () => K.captureViewport({
      win,
      doc,
      viewRect: env.viewRect,
      snapdomImpl: () => {
        snapCalls += 1;
        return Promise.resolve(fake);
      },
    }),
    /截图失败：截图引擎返回空白图像，请重试/,
  );
  assert.equal(snapCalls, 1);
  assert.equal(fake.toCanvasCalls, 2);
  assert.equal(state.calls, 2);
  assert.equal(first.encodeCalls, 0);
  assert.equal(second.encodeCalls, 0);
});

test('captureViewport accepts a blank canvas when the page has no visible content', async () => {
  const env = fakeCaptureEnv();
  const { win, state } = fakeRafWin(env.win);
  const blank = fakePixelCanvas([255, 255, 255, 255]);
  const fake = fakeSequenceSnapdomResult([blank]);
  const result = await K.captureViewport({
    win,
    doc: env.doc,
    viewRect: env.viewRect,
    snapdomImpl: () => Promise.resolve(fake),
  });
  assert.equal(fake.toCanvasCalls, 1);
  assert.equal(state.calls, 0);
  assert.equal(blank.encodeCalls, 1);
  assert.equal(result.canvas, blank);
  assert.equal('limitations' in result, false);
});

test('captureViewport does not treat security-blocked pixel reads as blank', async () => {
  const env = fakeCaptureEnv();
  const { win, state } = fakeRafWin(env.win);
  const doc = fakeContentDoc();
  const blocked = {
    width: 100,
    height: 80,
    encodeCalls: 0,
    getContext: () => ({
      getImageData() {
        throw new Error('SecurityError: Tainted canvases may not be exported');
      },
    }),
    toDataURL() {
      this.encodeCalls += 1;
      return 'data:image/png;base64,QUJD';
    },
  };
  const fake = fakeSequenceSnapdomResult([blocked]);
  const result = await K.captureViewport({
    win,
    doc,
    viewRect: env.viewRect,
    snapdomImpl: () => Promise.resolve(fake),
  });
  assert.equal(fake.toCanvasCalls, 1);
  assert.equal(state.calls, 0);
  assert.equal(blocked.encodeCalls, 1);
  assert.equal(result.canvas, blocked);
  assert.equal('limitations' in result, false);
});

test('captureViewport reports an invalid retry canvas without encoding', async () => {
  const env = fakeCaptureEnv();
  const { win } = fakeRafWin(env.win);
  const doc = fakeContentDoc();
  const first = fakePixelCanvas([255, 255, 255, 255]);
  const empty = fakePixelCanvas([255, 255, 255, 255]);
  empty.width = 0;
  empty.height = 0;
  const fake = fakeSequenceSnapdomResult([first, empty]);
  await assert.rejects(
    () => K.captureViewport({
      win,
      doc,
      viewRect: env.viewRect,
      snapdomImpl: () => Promise.resolve(fake),
    }),
    /截图失败：未生成有效的图像/,
  );
  assert.equal(fake.toCanvasCalls, 2);
  assert.equal(first.encodeCalls, 0);
  assert.equal(empty.encodeCalls, 0);
});

/* ================= 0.6.0: capture target, clip intersection and image import ================= */

function fakeTargetDoc({ app = null, workspace = null, throwSelectors = [] } = {}) {
  const doc = {
    body: { nodeName: 'BODY' },
    documentElement: { clientWidth: 1000, clientHeight: 800 },
    querySelectorAll: () => [],
    querySelector(selector) {
      if (throwSelectors.includes(selector)) throw new Error('selector failed');
      if (selector === '.app-container') return app;
      if (selector === '.workspace') return workspace;
      return null;
    },
  };
  return doc;
}

function fakeRectTarget(rect) {
  return {
    getBoundingClientRect() {
      if (rect instanceof Error) throw rect;
      return rect;
    },
  };
}

test('selectCaptureTarget prefers .app-container then .workspace then body', () => {
  assert.equal(K.CAPTURE_TARGET_SELECTORS[0], '.app-container');
  assert.equal(K.CAPTURE_TARGET_SELECTORS[1], '.workspace');
  const app = { id: 'app' };
  const ws = { id: 'workspace' };
  assert.equal(K.selectCaptureTarget(fakeTargetDoc({ app, workspace: ws })), app);
  assert.equal(K.selectCaptureTarget(fakeTargetDoc({ app: null, workspace: ws })), ws);
  const plain = fakeTargetDoc();
  assert.equal(K.selectCaptureTarget(plain), plain.body);
});

test('selectCaptureTarget tolerates missing or throwing querySelector and null docs', () => {
  const bodyOnly = { body: { nodeName: 'BODY' } };
  assert.equal(K.selectCaptureTarget(bodyOnly), bodyOnly.body);
  assert.equal(K.selectCaptureTarget(null), null);
  assert.equal(K.selectCaptureTarget(undefined), null);
  const ws = { id: 'workspace' };
  const throwsFirst = fakeTargetDoc({ workspace: ws, throwSelectors: ['.app-container'] });
  assert.equal(K.selectCaptureTarget(throwsFirst), ws);
  const throwsAll = fakeTargetDoc({ throwSelectors: ['.app-container', '.workspace'] });
  assert.equal(K.selectCaptureTarget(throwsAll), throwsAll.body);
  const noBody = { querySelector: () => null };
  assert.equal(K.selectCaptureTarget(noBody), null);
});

test('computeCaptureClip falls back to the page-coordinate viewRect when target has no usable rect', () => {
  const viewRect = { left: 10.7, top: 20.2, width: 800.9, height: 600 };
  assert.deepEqual(K.computeCaptureClip({ target: null, viewRect }), { x: 10, y: 20, width: 800, height: 600 });
  assert.deepEqual(K.computeCaptureClip({ target: {}, viewRect }), { x: 10, y: 20, width: 800, height: 600 });
  assert.deepEqual(
    K.computeCaptureClip({ target: fakeRectTarget(new Error('rect failed')), viewRect }),
    { x: 10, y: 20, width: 800, height: 600 },
  );
  assert.deepEqual(
    K.computeCaptureClip({ target: fakeRectTarget({ left: NaN, top: 0, width: 100, height: 100 }), viewRect }),
    { x: 10, y: 20, width: 800, height: 600 },
  );
  assert.deepEqual(
    K.computeCaptureClip({ target: fakeRectTarget({ left: 0, top: 0, width: 0, height: 100 }), viewRect }),
    { x: 10, y: 20, width: 800, height: 600 },
  );
  assert.deepEqual(
    K.computeCaptureClip({ target: fakeRectTarget({ left: 5000, top: 5000, width: 100, height: 100 }), viewRect }),
    { x: 10, y: 20, width: 800, height: 600 },
  );
});

test('computeCaptureClip converts the target rect to page coordinates before intersecting with viewRect', () => {
  const target = fakeRectTarget({ left: 0, top: 60, width: 1000, height: 800 });
  const clip = K.computeCaptureClip({
    target,
    viewRect: { left: 220, top: 430, width: 800, height: 600 },
    win: { scrollX: 200, scrollY: 400 },
  });
  assert.deepEqual(clip, { x: 220, y: 460, width: 800, height: 570 });
});

test('computeCaptureClip handles sizes larger, smaller and offset relative to the view', () => {
  const big = fakeRectTarget({ left: 0, top: 0, width: 2000, height: 2000 });
  assert.deepEqual(
    K.computeCaptureClip({ target: big, viewRect: { left: 100, top: 100, width: 500, height: 400 }, win: {} }),
    { x: 100, y: 100, width: 500, height: 400 },
  );
  const small = fakeRectTarget({ left: 50, top: 60, width: 300, height: 200 });
  assert.deepEqual(
    K.computeCaptureClip({ target: small, viewRect: { left: 0, top: 0, width: 1000, height: 800 }, win: {} }),
    { x: 50, y: 60, width: 300, height: 200 },
  );
  const negative = fakeRectTarget({ left: -40, top: -30, width: 500, height: 400 });
  assert.deepEqual(
    K.computeCaptureClip({ target: negative, viewRect: { left: 100, top: 50, width: 800, height: 600 }, win: {} }),
    { x: 100, y: 50, width: 360, height: 320 },
  );
  const fractional = fakeRectTarget({ left: 10.7, top: 20.2, right: 811.6, bottom: 620.7 });
  assert.deepEqual(
    K.computeCaptureClip({ target: fractional, viewRect: { left: 0, top: 0, width: 5000, height: 5000 }, win: {} }),
    { x: 10, y: 20, width: 801, height: 600 },
  );
});

test('captureViewport clips to the .app-container target in page coordinates', async () => {
  const env = fakeCaptureEnv();
  const app = fakeRectTarget({ left: 0, top: 60, width: 1000, height: 800 });
  const doc = { ...fakeTargetDoc({ app }), querySelectorAll: () => [] };
  const canvas = fakeCanvas();
  const calls = [];
  await K.captureViewport({
    win: { ...env.win, scrollX: 200, scrollY: 400 },
    doc,
    viewRect: { left: 220, top: 430, width: 800, height: 600 },
    snapdomImpl: (el, options) => {
      calls.push({ el, options });
      return Promise.resolve(fakeSnapdomResult(canvas));
    },
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].el, app);
  assert.deepEqual(calls[0].options.clip, { x: 220, y: 460, width: 800, height: 570 });
});

test('captureViewport falls back to .workspace and to body when no Obsidian root exists', async () => {
  const env = fakeCaptureEnv();
  const ws = fakeRectTarget({ left: 100, top: 0, width: 900, height: 800 });
  const doc = { ...fakeTargetDoc({ workspace: ws }), querySelectorAll: () => [] };
  const seen = [];
  const snap = (el, options) => {
    seen.push({ el, options });
    return Promise.resolve(fakeSnapdomResult(fakeCanvas()));
  };
  await K.captureViewport({ win: env.win, doc, viewRect: { left: 0, top: 0, width: 1000, height: 800 }, snapdomImpl: snap });
  assert.equal(seen[0].el, ws);
  assert.deepEqual(seen[0].options.clip, { x: 100, y: 0, width: 900, height: 800 });

  const bodyOnly = { ...fakeTargetDoc(), querySelectorAll: () => [] };
  await K.captureViewport({ win: env.win, doc: bodyOnly, viewRect: { left: 0, top: 0, width: 1000, height: 800 }, snapdomImpl: snap });
  assert.equal(seen[1].el, bodyOnly.body);
  assert.deepEqual(seen[1].options.clip, { x: 0, y: 0, width: 1000, height: 800 });
});

test('import constants describe the supported image formats and size limit', () => {
  assert.equal(I.IMPORT_MAX_BYTES, 32 * 1024 * 1024);
  assert.deepEqual(I.IMPORT_ALLOWED_TYPES, ['image/png', 'image/jpeg', 'image/webp']);
  assert.equal(I.IMPORT_ACCEPT, 'image/png,image/jpeg,image/webp');
});

test('validateImportFile accepts PNG, JPEG and WebP within the size limit', () => {
  assert.deepEqual(I.validateImportFile({ type: 'image/png', size: 1 }), { ok: true, mime: 'image/png' });
  assert.deepEqual(I.validateImportFile({ type: 'image/jpeg', size: 2048 }), { ok: true, mime: 'image/jpeg' });
  assert.deepEqual(I.validateImportFile({ type: 'IMAGE/WEBP', size: 10 }), { ok: true, mime: 'image/webp' });
  assert.deepEqual(I.validateImportFile({ type: 'image/png', size: I.IMPORT_MAX_BYTES }), { ok: true, mime: 'image/png' });
});

test('validateImportFile rejects wrong types, empty files and oversized images with Chinese errors', () => {
  for (const bad of [null, undefined, 'x', {}]) {
    const res = I.validateImportFile(bad);
    assert.equal(res.ok, false);
    assert.ok(res.error.startsWith('导入失败：'));
  }
  for (const type of ['text/plain', 'image/gif', 'image/svg+xml', 'image/jpg', '', 'application/pdf']) {
    const res = I.validateImportFile({ type, size: 10 });
    assert.equal(res.ok, false);
    assert.match(res.error, /^导入失败：仅支持 PNG、JPEG 或 WebP 图片/);
  }
  for (const size of [0, -1, NaN, undefined]) {
    const res = I.validateImportFile({ type: 'image/png', size });
    assert.equal(res.ok, false);
    assert.match(res.error, /^导入失败：图片文件为空/);
  }
  const big = I.validateImportFile({ type: 'image/png', size: I.IMPORT_MAX_BYTES + 1 });
  assert.equal(big.ok, false);
  assert.match(big.error, /^导入失败：图片大小超过 32MB/);
});

test('computeImportedSize keeps small images and shrinks only when exceeding capture limits', () => {
  assert.deepEqual(I.computeImportedSize(800, 600), { width: 800, height: 600, scaled: false });
  assert.deepEqual(I.computeImportedSize(2560, 1000), { width: 2560, height: 1000, scaled: false });
  assert.deepEqual(I.computeImportedSize(4000, 3000), { width: 2449, height: 1837, scaled: true });
  assert.deepEqual(I.computeImportedSize(3000, 1000), { width: 2560, height: 853, scaled: true });
  assert.deepEqual(I.computeImportedSize(1000, 3000), { width: 853, height: 2560, scaled: true });
  assert.deepEqual(
    I.computeImportedSize(400, 200, { maxSide: 100, maxPixels: 1e9 }),
    { width: 100, height: 50, scaled: true },
  );
  assert.deepEqual(
    I.computeImportedSize(200, 200, { maxSide: 99999, maxPixels: 10000 }),
    { width: 100, height: 100, scaled: true },
  );
  assert.deepEqual(I.computeImportedSize(0, 100), { width: 0, height: 0, scaled: false });
  assert.deepEqual(I.computeImportedSize(-5, 100), { width: 0, height: 0, scaled: false });
  assert.deepEqual(I.computeImportedSize(NaN, 100), { width: 0, height: 0, scaled: false });
});

test('computeImportedSize preserves aspect ratio and never exceeds maxSide or maxPixels', () => {
  for (const [w, h] of [[4000, 3000], [3000, 1000], [1000, 3000], [9000, 100], [5000, 5000], [2561, 2560]]) {
    const out = I.computeImportedSize(w, h);
    assert.ok(out.width <= G.CAPTURE_LIMITS.maxSide, `${w}x${h} width ${out.width}`);
    assert.ok(out.height <= G.CAPTURE_LIMITS.maxSide, `${w}x${h} height ${out.height}`);
    assert.ok(out.width * out.height <= G.CAPTURE_LIMITS.maxPixels, `${w}x${h} pixels ${out.width * out.height}`);
    const expectedHeightFromWidth = (h * out.width) / w;
    const expectedWidthFromHeight = (w * out.height) / h;
    assert.ok(
      Math.abs(out.height - expectedHeightFromWidth) <= 2 || Math.abs(out.width - expectedWidthFromHeight) <= 2,
      `${w}x${h} -> ${out.width}x${out.height} drifts from aspect ratio`,
    );
  }
});

test('buildImportedAttachment returns the expected attachment shape', () => {
  assert.deepEqual(
    I.buildImportedAttachment({ dataUrl: 'data:image/png;base64,QUJD', width: 100, height: 80 }),
    { dataUrl: 'data:image/png;base64,QUJD', width: 100, height: 80, kind: 'import', label: '导入图片' },
  );
});

function fakeFileReader(result, opts = {}) {
  const state = { constructed: 0, reads: 0, mode: opts.mode || 'load' };
  class FR {
    constructor() {
      state.constructed += 1;
      this.result = null;
      this.onload = null;
      this.onerror = null;
      this.onabort = null;
    }

    readAsDataURL() {
      state.reads += 1;
      if (state.mode === 'throw') throw new Error('read failed');
      setTimeout(() => {
        if (state.mode === 'load') {
          this.result = typeof result === 'function' ? result() : result;
          if (this.onload) this.onload();
        } else if (state.mode === 'error') {
          if (this.onerror) this.onerror();
        } else if (state.mode === 'abort') {
          if (this.onabort) this.onabort();
        }
      }, 0);
    }
  }
  return { FR, state };
}

function fakeImage(opts = {}) {
  const state = { constructed: 0, sources: [] };
  class Img {
    constructor() {
      state.constructed += 1;
      this.onload = null;
      this.onerror = null;
      this.naturalWidth = 0;
      this.naturalHeight = 0;
      this.width = 0;
      this.height = 0;
    }

    set src(value) {
      state.sources.push(value);
      setTimeout(() => {
        if (opts.fail) {
          if (this.onerror) this.onerror();
          return;
        }
        const w = opts.width === undefined ? 100 : opts.width;
        const h = opts.height === undefined ? 80 : opts.height;
        this.naturalWidth = w;
        this.naturalHeight = h;
        this.width = w;
        this.height = h;
        if (this.onload) this.onload();
      }, 0);
    }

    get src() {
      return state.sources[state.sources.length - 1] || '';
    }
  }
  return { Img, state };
}

function fakeImportDoc() {
  const state = {
    canvases: 0,
    drawCalls: [],
    drawThrows: false,
    contextMissing: false,
    encodeArgs: [],
    encodeThrows: false,
    encodeResult: undefined,
  };
  const canvas = {
    width: 0,
    height: 0,
    getContext() {
      if (state.contextMissing) return null;
      return {
        drawImage(...args) {
          if (state.drawThrows) throw new Error('draw failed');
          state.drawCalls.push(args);
        },
      };
    },
    toDataURL(...args) {
      state.encodeArgs.push(args);
      if (state.encodeThrows) throw new Error('encode failed');
      if (typeof state.encodeResult === 'function') return state.encodeResult(...args);
      if (state.encodeResult !== undefined) return state.encodeResult;
      const mime = args[0] || 'image/png';
      return `data:${mime};base64,QUJD`;
    },
  };
  const doc = {
    createElement(tag) {
      if (tag !== 'canvas') throw new Error(`unexpected element ${tag}`);
      state.canvases += 1;
      return canvas;
    },
  };
  return { doc, state, canvas };
}

test('importImageFile imports a small PNG asynchronously and keeps its size', async () => {
  const file = { type: 'image/png', size: 1024 };
  const reader = fakeFileReader('data:image/png;base64,QUJD');
  const image = fakeImage({ width: 100, height: 80 });
  const env = fakeImportDoc();
  const attachment = await I.importImageFile(file, { FileReaderImpl: reader.FR, ImageImpl: image.Img, doc: env.doc });
  assert.deepEqual(attachment, {
    dataUrl: 'data:image/png;base64,QUJD',
    width: 100,
    height: 80,
    kind: 'import',
    label: '导入图片',
  });
  assert.equal(A.isImageDataUrl(attachment.dataUrl), true);
  assert.equal(reader.state.constructed, 1);
  assert.equal(reader.state.reads, 1);
  assert.equal(image.state.constructed, 1);
  assert.equal(image.state.sources[0], 'data:image/png;base64,QUJD');
  assert.equal(env.state.canvases, 1);
  assert.equal(env.canvas.width, 100);
  assert.equal(env.canvas.height, 80);
  assert.equal(env.state.drawCalls.length, 1);
  assert.deepEqual(env.state.drawCalls[0].slice(1), [0, 0, 100, 80]);
  assert.deepEqual(env.state.encodeArgs, [['image/png']]);
  assert.equal(env.state.encodeArgs[0].length, 1);
});

test('importImageFile shrinks a large JPEG in proportion and encodes it as JPEG', async () => {
  const file = { type: 'image/jpeg', size: 5 * 1024 * 1024 };
  const reader = fakeFileReader('data:image/jpeg;base64,QUJD');
  const image = fakeImage({ width: 4000, height: 3000 });
  const env = fakeImportDoc();
  const attachment = await I.importImageFile(file, { FileReaderImpl: reader.FR, ImageImpl: image.Img, doc: env.doc });
  assert.equal(attachment.width, 2449);
  assert.equal(attachment.height, 1837);
  assert.equal(attachment.kind, 'import');
  assert.equal(attachment.label, '导入图片');
  assert.equal(attachment.dataUrl, 'data:image/jpeg;base64,QUJD');
  assert.equal(env.canvas.width, 2449);
  assert.equal(env.canvas.height, 1837);
  assert.deepEqual(env.state.drawCalls[0].slice(1), [0, 0, 2449, 1837]);
  assert.deepEqual(env.state.encodeArgs, [['image/jpeg', 0.92]]);
});

test('importImageFile encodes WebP input as WebP with quality 0.92', async () => {
  const file = { type: 'image/webp', size: 2048 };
  const reader = fakeFileReader('data:image/webp;base64,QUJD');
  const image = fakeImage({ width: 200, height: 100 });
  const env = fakeImportDoc();
  const attachment = await I.importImageFile(file, { FileReaderImpl: reader.FR, ImageImpl: image.Img, doc: env.doc });
  assert.equal(attachment.dataUrl, 'data:image/webp;base64,QUJD');
  assert.equal(attachment.width, 200);
  assert.equal(attachment.height, 100);
  assert.deepEqual(env.state.encodeArgs, [['image/webp', 0.92]]);
});

test('importImageFile validates type and size before touching browser APIs', async () => {
  const reader = fakeFileReader('data:image/png;base64,QUJD');
  const image = fakeImage();
  const env = fakeImportDoc();
  const deps = { FileReaderImpl: reader.FR, ImageImpl: image.Img, doc: env.doc };
  await assert.rejects(() => I.importImageFile({ type: 'image/gif', size: 10 }, deps), /^Error: 导入失败：仅支持 PNG、JPEG 或 WebP 图片/);
  await assert.rejects(
    () => I.importImageFile({ type: 'image/png', size: I.IMPORT_MAX_BYTES + 1 }, deps),
    /导入失败：图片大小超过 32MB/,
  );
  await assert.rejects(() => I.importImageFile(null, deps), /导入失败：未选择图片/);
  await assert.rejects(() => I.importImageFile({ type: 'image/png', size: 0 }, deps), /导入失败：图片文件为空/);
  assert.equal(reader.state.constructed, 0);
  assert.equal(image.state.constructed, 0);
  assert.equal(env.state.canvases, 0);
});

test('importImageFile reports reader failures, aborts and empty results without decoding', async () => {
  const file = { type: 'image/png', size: 100 };
  const run = (readerOpts, result) => {
    const reader = fakeFileReader(result, readerOpts);
    const image = fakeImage();
    const env = fakeImportDoc();
    return I.importImageFile(file, { FileReaderImpl: reader.FR, ImageImpl: image.Img, doc: env.doc })
      .then(() => ({ ok: true }), (err) => ({ ok: false, err, image, env }));
  };

  const readError = await run({ mode: 'error' }, 'x');
  assert.equal(readError.ok, false);
  assert.match(readError.err.message, /^导入失败：读取图片失败，请重试/);
  assert.equal(readError.image.state.constructed, 0);
  assert.equal(readError.env.state.canvases, 0);

  const aborted = await run({ mode: 'abort' }, 'x');
  assert.equal(aborted.ok, false);
  assert.match(aborted.err.message, /^导入失败：读取图片已取消/);
  assert.equal(aborted.image.state.constructed, 0);
  assert.equal(aborted.env.state.canvases, 0);

  const thrown = await run({ mode: 'throw' }, 'x');
  assert.equal(thrown.ok, false);
  assert.match(thrown.err.message, /^导入失败：读取图片失败，请重试/);
  assert.equal(thrown.env.state.canvases, 0);

  const notString = await run({}, 123);
  assert.equal(notString.ok, false);
  assert.match(notString.err.message, /^导入失败：读取图片失败，请重试/);
  assert.equal(notString.env.state.canvases, 0);

  const empty = await run({}, '');
  assert.equal(empty.ok, false);
  assert.match(empty.err.message, /^导入失败：读取图片失败，请重试/);
  assert.equal(empty.env.state.canvases, 0);
});

test('importImageFile reports image decode failures and skips the canvas', async () => {
  const file = { type: 'image/png', size: 100 };
  const reader = fakeFileReader('data:image/png;base64,QUJD');

  const broken = fakeImage({ fail: true });
  const env1 = fakeImportDoc();
  await assert.rejects(
    () => I.importImageFile(file, { FileReaderImpl: reader.FR, ImageImpl: broken.Img, doc: env1.doc }),
    /^Error: 导入失败：图片无法解码/,
  );
  assert.equal(env1.state.canvases, 0);

  const empty = fakeImage({ width: 0, height: 0 });
  const env2 = fakeImportDoc();
  await assert.rejects(
    () => I.importImageFile(file, { FileReaderImpl: reader.FR, ImageImpl: empty.Img, doc: env2.doc }),
    /^Error: 导入失败：图片无法解码/,
  );
  assert.equal(env2.state.canvases, 0);
});

test('importImageFile reports canvas processing errors and invalid encoded data', async () => {
  const file = { type: 'image/png', size: 100 };
  const reader = fakeFileReader('data:image/png;base64,QUJD');

  const noContext = fakeImportDoc();
  noContext.state.contextMissing = true;
  await assert.rejects(
    () => I.importImageFile(file, { FileReaderImpl: reader.FR, ImageImpl: fakeImage().Img, doc: noContext.doc }),
    /^Error: 导入失败：图片处理失败，请重试/,
  );

  const encodeThrows = fakeImportDoc();
  encodeThrows.state.encodeThrows = true;
  await assert.rejects(
    () => I.importImageFile(file, { FileReaderImpl: reader.FR, ImageImpl: fakeImage().Img, doc: encodeThrows.doc }),
    /^Error: 导入失败：图片处理失败，请重试/,
  );

  const badUrl = fakeImportDoc();
  badUrl.state.encodeResult = 'data:text/plain;base64,QUJD';
  await assert.rejects(
    () => I.importImageFile(file, { FileReaderImpl: reader.FR, ImageImpl: fakeImage().Img, doc: badUrl.doc }),
    /^Error: 导入失败：无法生成有效的图片数据/,
  );

  const drawThrows = fakeImportDoc();
  drawThrows.state.drawThrows = true;
  await assert.rejects(
    () => I.importImageFile(file, { FileReaderImpl: reader.FR, ImageImpl: fakeImage().Img, doc: drawThrows.doc }),
    /^Error: 导入失败：图片无法解码/,
  );
  assert.equal(drawThrows.state.encodeArgs.length, 0);
});

test('importImageFile reports missing browser APIs with Chinese errors', async () => {
  const file = { type: 'image/png', size: 100 };
  await assert.rejects(
    () => I.importImageFile(file, { FileReaderImpl: null, ImageImpl: fakeImage().Img, doc: fakeImportDoc().doc }),
    /^Error: 导入失败：当前环境不支持读取图片/,
  );
  await assert.rejects(
    () => I.importImageFile(file, { FileReaderImpl: fakeFileReader('data:image/png;base64,QUJD').FR, ImageImpl: null, doc: fakeImportDoc().doc }),
    /^Error: 导入失败：当前环境不支持解码图片/,
  );
  await assert.rejects(
    () => I.importImageFile(file, {
      FileReaderImpl: fakeFileReader('data:image/png;base64,QUJD').FR,
      ImageImpl: fakeImage().Img,
      doc: null,
    }),
    /^Error: 导入失败：图片处理失败，请重试/,
  );
});

test('importImageFile never produces an attachment on failure', async () => {
  const file = { type: 'image/png', size: 100 };
  const reader = fakeFileReader('x', { mode: 'error' });
  let value = null;
  try {
    value = await I.importImageFile(file, { FileReaderImpl: reader.FR, ImageImpl: fakeImage().Img, doc: fakeImportDoc().doc });
  } catch {
    value = null;
  }
  assert.equal(value, null);
});

test('panel wires the import button and hidden image file input without changing send controls', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'panel.mjs'), 'utf8');
  assert.match(src, /import \{ IMPORT_ACCEPT \} from '\.\/import\.mjs'/);
  assert.match(src, /'aria-label': '导入图片'/);
  assert.match(src, /accept: IMPORT_ACCEPT/);
  assert.match(src, /type: 'file'/);
  assert.match(src, /saia-file-input/);
  assert.match(src, /importImageFromFile/);
  assert.match(src, /this\.importBtn\.disabled = busy;/);
  assert.match(src, /this\.fileInput\.click\(\)/);
  assert.match(src, /this\.fileInput\.value = ''/);
  assert.match(src, /this\.toolsEl\.hidden = false;/);
  assert.equal(/this\.toolsEl\.hidden = !showFull/.test(src), false);
  assert.match(src, /void this\.plugin\.sendCurrentDraft\(\);/);
  assert.match(src, /this\.sendBtn\.disabled = !state\.ok;/);
  assert.match(src, /this\.sendBtn\.textContent = busy \? '发送中…' : '发送';/);
});

test('plugin exposes importImageFromFile and guards stale imports', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'plugin.mjs'), 'utf8');
  assert.match(src, /import \{ importImageFile \} from '\.\/import\.mjs'/);
  assert.match(src, /async importImageFromFile\(file\)/);
  assert.match(src, /_importSeq/);
  assert.match(src, /attachment = await importImageFile\(file, \{ doc, limits \}\)/);
  assert.match(src, /this\.pendingAttachment = attachment;/);
  assert.match(src, /startsWith\('导入失败'\)/);
  const css = fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8');
  assert.match(css, /\.saia-file-input\s*\{\s*display:\s*none;\s*\}/);
});

test('request timeout constant stays unchanged at 120 seconds', () => {
  assert.equal(A.REQUEST_TIMEOUT_MS, 120000);
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'chat.mjs'), 'utf8');
  assert.match(src, /export const REQUEST_TIMEOUT_MS = 120000;/);
  const pluginSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'plugin.mjs'), 'utf8');
  assert.match(pluginSrc, /请求超时（120 秒）/);
});

/* ================= 0.7.0: capture quality, flicker fixes ================= */

test('capture quality defaults to fast and normalizes unknown values', () => {
  assert.equal(G.DEFAULT_CAPTURE_QUALITY, 'fast');
  assert.deepEqual([...G.CAPTURE_QUALITIES].sort(), ['fast', 'original']);
  assert.equal(G.normalizeCaptureQuality('fast'), 'fast');
  assert.equal(G.normalizeCaptureQuality('original'), 'original');
  for (const bad of ['high', 'ORIGINAL', 1, true, null, undefined, {}, []]) {
    assert.equal(G.normalizeCaptureQuality(bad), 'fast', `bad value ${String(bad)}`);
  }
});

test('settings captureQuality migrates to fast and round-trips original', () => {
  assert.equal(C.DEFAULT_SETTINGS.captureQuality, 'fast');
  assert.equal(C.normalizeSettings(null).captureQuality, 'fast');
  assert.equal(C.normalizeSettings({ showScreenshotButtons: false }).captureQuality, 'fast');
  const orig = C.normalizeSettings({ captureQuality: 'original' });
  assert.equal(orig.captureQuality, 'original');
  const serialized = C.serializeSettings(orig);
  assert.equal(serialized.captureQuality, 'original');
  assert.equal(C.normalizeSettings(serialized).captureQuality, 'original');
  for (const bad of ['high', 1, true, null, undefined, {}]) {
    assert.equal(C.normalizeSettings({ captureQuality: bad }).captureQuality, 'fast');
  }
  const whitelisted = C.serializeSettings({ ...C.DEFAULT_SETTINGS, captureQuality: 'original', apiKey: 'sk-secret-value' });
  assert.equal(whitelisted.captureQuality, 'original');
  assert.equal(JSON.stringify(whitelisted).includes('sk-secret-value'), false);
  assert.equal('apiKey' in whitelisted, false);
});

test('computeCaptureQualityScale keeps fast limits and uses the real device pixel ratio for original', () => {
  assert.equal(G.computeCaptureScale(2732, 2048, 2), 0.89);
  assert.equal(G.computeCaptureQualityScale(2732, 2048, 2, 'fast'), G.computeCaptureScale(2732, 2048, 2));
  assert.equal(G.computeCaptureQualityScale(2732, 2048, 2, 'original'), 2);
  assert.equal(G.computeCaptureQualityScale(2732, 2048, 3, 'original'), 3);
  assert.equal(G.computeCaptureQualityScale(2732, 2048, 2.5, 'original'), 2.5);
  assert.equal(G.computeCaptureQualityScale(2732, 2048, 2, 'bogus'), G.computeCaptureScale(2732, 2048, 2));
  assert.equal(G.computeCaptureQualityScale(2732, 2048, 2), G.computeCaptureScale(2732, 2048, 2));
  for (const bad of [NaN, Infinity, 0, -2, '2', null, undefined]) {
    assert.equal(G.computeCaptureQualityScale(2732, 2048, bad, 'original'), 1);
  }
  assert.equal(G.CAPTURE_LIMITS.maxSide, 2560);
  assert.equal(G.CAPTURE_LIMITS.maxPixels, 4500000);
});

test('captureViewport applies original quality dpr and leaves fast mode capped', async () => {
  const env = fakeCaptureEnv();
  const bigView = { left: 0, top: 0, width: 2732, height: 2048 };
  const run = async (extra) => {
    const calls = [];
    const canvas = fakeCanvas();
    const fake = fakeSnapdomResult(canvas);
    const result = await K.captureViewport({
      ...env,
      win: { ...env.win, devicePixelRatio: 2 },
      viewRect: bigView,
      ...extra,
      snapdomImpl: (el, options) => {
        calls.push({ el, options });
        return Promise.resolve(fake);
      },
    });
    return { calls, canvas, fake, result };
  };
  const fast = await run({ quality: 'fast' });
  assert.equal(fast.calls.length, 1);
  assert.equal(fast.calls[0].options.dpr, G.computeCaptureScale(2732, 2048, 2));
  assert.ok(fast.calls[0].options.dpr < 2);
  assert.equal(fast.result.scale, fast.calls[0].options.dpr);
  assert.equal(fast.result.quality, 'fast');
  assert.equal(fast.fake.toCanvasCalls, 1);
  assert.equal(fast.canvas.encodeCalls, 1);
  const dflt = await run({});
  assert.equal(dflt.calls[0].options.dpr, fast.calls[0].options.dpr);
  const bogus = await run({ quality: 'bogus' });
  assert.equal(bogus.calls[0].options.dpr, fast.calls[0].options.dpr);
  const orig = await run({ quality: 'original' });
  assert.equal(orig.calls[0].options.dpr, 2);
  assert.equal(orig.result.scale, 2);
  assert.equal(orig.result.quality, 'original');
  assert.equal(orig.calls.length, 1);
  assert.equal(orig.fake.toCanvasCalls, 1);
  assert.equal(orig.canvas.encodeCalls, 1);
});

test('captureVisibleRoot captures once without hiding the assistant root or waiting for frames', async () => {
  const env = fakeCaptureEnv();
  const classCalls = [];
  const rootEl = {
    nodeName: 'DIV',
    contains: () => false,
    classList: {
      add(...names) { classCalls.push(['add', ...names]); },
      remove(...names) { classCalls.push(['remove', ...names]); },
    },
  };
  let rafCalls = 0;
  let cafCalls = 0;
  const calls = [];
  const canvas = fakeCanvas();
  const fake = fakeSnapdomResult(canvas);
  const win = {
    ...env.win,
    devicePixelRatio: 2,
    scrollX: 10,
    scrollY: 20,
    visualViewport: { offsetLeft: 5, offsetTop: 7, width: 2732, height: 2048 },
    requestAnimationFrame: () => { rafCalls += 1; return 1; },
    cancelAnimationFrame: () => { cafCalls += 1; },
  };
  const result = await K.captureVisibleRoot({
    rootEl,
    win,
    doc: env.doc,
    quality: 'original',
    snapdomImpl: (el, options) => {
      calls.push({ el, options });
      return Promise.resolve(fake);
    },
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].el, env.doc.body);
  assert.equal(fake.toCanvasCalls, 1);
  assert.equal(canvas.encodeCalls, 1);
  assert.deepEqual(classCalls, []);
  assert.equal(rafCalls, 0);
  assert.equal(cafCalls, 0);
  assert.equal(calls[0].options.dpr, 2);
  assert.equal(calls[0].options.exclude[0], '[data-saia-root]');
  assert.equal(calls[0].options.exclude[1](rootEl), true);
  assert.equal(result.scale, 2);
  assert.equal(result.quality, 'original');
  assert.deepEqual(result.viewRect, { left: 15, top: 27, width: 2732, height: 2048 });

  const fastCanvas = fakeCanvas();
  const fastFake = fakeSnapdomResult(fastCanvas);
  let fastDpr = null;
  await K.captureVisibleRoot({
    rootEl: { ...rootEl, classList: { add() {}, remove() {} } },
    win: { ...win, innerWidth: 2732, innerHeight: 2048, visualViewport: undefined },
    doc: env.doc,
    quality: 'fast',
    snapdomImpl: (el, options) => {
      fastDpr = options.dpr;
      return Promise.resolve(fastFake);
    },
  });
  assert.equal(fastDpr, G.computeCaptureScale(2732, 2048, 2));
  assert.ok(fastDpr < 2);
  assert.equal(fastCanvas.encodeCalls, 1);
});

test('computeImportedSize keeps full pixels when limits is false', () => {
  assert.deepEqual(I.computeImportedSize(4000, 3000, false), { width: 4000, height: 3000, scaled: false });
  assert.deepEqual(I.computeImportedSize(800, 600, false), { width: 800, height: 600, scaled: false });
  assert.deepEqual(I.computeImportedSize(3000, 1000, false), { width: 3000, height: 1000, scaled: false });
  assert.deepEqual(I.computeImportedSize(0, 100, false), { width: 0, height: 0, scaled: false });
  assert.deepEqual(I.computeImportedSize(-5, 100, false), { width: 0, height: 0, scaled: false });
  assert.deepEqual(I.computeImportedSize(NaN, 100, false), { width: 0, height: 0, scaled: false });
  assert.deepEqual(I.computeImportedSize(4000, 3000), { width: 2449, height: 1837, scaled: true });
});

test('importImageFile keeps original dimensions when limits is false', async () => {
  const file = { type: 'image/jpeg', size: 6 * 1024 * 1024 };
  const reader = fakeFileReader('data:image/jpeg;base64,QUJD');
  const image = fakeImage({ width: 4000, height: 3000 });
  const env = fakeImportDoc();
  const attachment = await I.importImageFile(file, {
    FileReaderImpl: reader.FR,
    ImageImpl: image.Img,
    doc: env.doc,
    limits: false,
  });
  assert.deepEqual(attachment, {
    dataUrl: 'data:image/jpeg;base64,QUJD',
    width: 4000,
    height: 3000,
    kind: 'import',
    label: '导入图片',
  });
  assert.equal(env.canvas.width, 4000);
  assert.equal(env.canvas.height, 3000);
  assert.deepEqual(env.state.drawCalls[0].slice(1), [0, 0, 4000, 3000]);
  assert.deepEqual(env.state.encodeArgs, [['image/jpeg', 0.92]]);
});

test('importImageFile still shrinks with default limits', async () => {
  const file = { type: 'image/png', size: 5 * 1024 * 1024 };
  const reader = fakeFileReader('data:image/png;base64,QUJD');
  const image = fakeImage({ width: 4000, height: 3000 });
  const env = fakeImportDoc();
  const attachment = await I.importImageFile(file, { FileReaderImpl: reader.FR, ImageImpl: image.Img, doc: env.doc });
  assert.equal(attachment.width, 2449);
  assert.equal(attachment.height, 1837);
  assert.equal(env.canvas.width, 2449);
  assert.equal(env.canvas.height, 1837);
  assert.deepEqual(env.state.drawCalls[0].slice(1), [0, 0, 2449, 1837]);
});

function fakeBackdropImage(opts = {}) {
  const state = {
    constructed: 0,
    sources: [],
    instances: [],
    decodeCalls: 0,
    autoLoad: opts.autoLoad !== false,
    withDecode: !!opts.withDecode,
    decodeOutcome: opts.decodeOutcome || 'hold',
    width: opts.width === undefined ? 100 : opts.width,
    height: opts.height === undefined ? 80 : opts.height,
    settleDecode: null,
  };
  class Img {
    constructor() {
      state.constructed += 1;
      state.instances.push(this);
      this.onload = null;
      this.onerror = null;
      this.complete = false;
      this.naturalWidth = 0;
      this.naturalHeight = 0;
      this.width = 0;
      this.height = 0;
      if (state.withDecode) {
        this.decode = () => {
          state.decodeCalls += 1;
          return new Promise((resolve, reject) => {
            state.settleDecode = (ok = true) => {
              if (ok) {
                this.naturalWidth = state.width;
                this.naturalHeight = state.height;
                resolve();
              } else {
                reject(new Error('decode failed'));
              }
            };
            if (state.decodeOutcome === 'resolve') queueMicrotask(() => state.settleDecode(true));
            else if (state.decodeOutcome === 'reject') queueMicrotask(() => state.settleDecode(false));
          });
        };
      }
    }

    set src(value) {
      state.sources.push(value);
      if (!state.autoLoad) return;
      setTimeout(() => {
        this.naturalWidth = state.width;
        this.naturalHeight = state.height;
        this.width = state.width;
        this.height = state.height;
        this.complete = true;
        if (this.onload) this.onload();
      }, 0);
    }

    get src() {
      return state.sources[state.sources.length - 1] || '';
    }
  }
  const fireLoad = () => {
    const inst = state.instances[0];
    if (!inst) return;
    inst.naturalWidth = state.width;
    inst.naturalHeight = state.height;
    inst.width = state.width;
    inst.height = state.height;
    inst.complete = true;
    if (inst.onload) inst.onload();
  };
  const fireError = () => {
    const inst = state.instances[0];
    if (inst && inst.onerror) inst.onerror();
  };
  return { Img, state, fireLoad, fireError };
}

test('loadBackdropImage resolves only after decode completes and reuses the same image', async () => {
  assert.equal(D.BACKDROP_DECODE_TIMEOUT_MS, 5000);
  const fake = fakeBackdropImage({ withDecode: true, autoLoad: false, decodeOutcome: 'hold', width: 300, height: 200 });
  const src = 'data:image/png;base64,QUJD';
  const pending = D.loadBackdropImage(src, { ImageImpl: fake.Img });
  let settled = false;
  pending.then(() => { settled = true; }, () => { settled = true; });
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(settled, false);
  assert.equal(fake.state.constructed, 1);
  assert.equal(fake.state.sources.length, 1);
  assert.equal(fake.state.sources[0], src);
  assert.equal(fake.state.decodeCalls, 1);
  fake.state.settleDecode(true);
  const out = await pending;
  assert.equal(out.img, fake.state.instances[0]);
  assert.equal(out.width, 300);
  assert.equal(out.height, 200);
});

test('loadBackdropImage falls back to onload when decode is unavailable', async () => {
  const fake = fakeBackdropImage({ autoLoad: true, width: 120, height: 90 });
  const out = await D.loadBackdropImage('data:image/png;base64,QUJD', { ImageImpl: fake.Img });
  assert.equal(out.img, fake.state.instances[0]);
  assert.equal(out.width, 120);
  assert.equal(out.height, 90);
  assert.equal(fake.state.constructed, 1);
  assert.equal(fake.state.sources.length, 1);
});

test('loadBackdropImage rejects on error, decode rejection, invalid size, timeout and missing input', async () => {
  const errorFake = fakeBackdropImage({ autoLoad: false });
  const errorPromise = D.loadBackdropImage('data:image/png;base64,QUJD', { ImageImpl: errorFake.Img });
  errorFake.fireError();
  await assert.rejects(() => errorPromise, /^Error: 截图失败：/);

  const rejectFake = fakeBackdropImage({ withDecode: true, autoLoad: false, decodeOutcome: 'reject' });
  await assert.rejects(
    () => D.loadBackdropImage('data:image/png;base64,QUJD', { ImageImpl: rejectFake.Img }),
    /^Error: 截图失败：/
  );

  const zeroFake = fakeBackdropImage({ autoLoad: true, width: 0, height: 0 });
  await assert.rejects(
    () => D.loadBackdropImage('data:image/png;base64,QUJD', { ImageImpl: zeroFake.Img }),
    /^Error: 截图失败：/
  );

  const manualFake = fakeBackdropImage({ autoLoad: false });
  await assert.rejects(
    () => D.loadBackdropImage('data:image/png;base64,QUJD', { ImageImpl: manualFake.Img, timeoutMs: 10 }),
    /^Error: 截图失败：/
  );

  const emptyFake = fakeBackdropImage({ autoLoad: false });
  await assert.rejects(() => D.loadBackdropImage('', { ImageImpl: emptyFake.Img }), /^Error: 截图失败：/);
  assert.equal(emptyFake.state.constructed, 0);

  await assert.rejects(() => D.loadBackdropImage('data:image/png;base64,QUJD', { ImageImpl: null }), /^Error: 截图失败：/);
});

test('prepareBackdropElement reuses the decoded image without creating or reloading it', () => {
  const classAdds = [];
  const attrs = {};
  const preloaded = {
    nodeType: 1,
    src: 'data:image/png;base64,QUJD',
    classList: { add: (...names) => classAdds.push(...names) },
    setAttribute: (key, value) => { attrs[key] = value; },
  };
  let created = 0;
  const doc = {
    createElement: () => {
      created += 1;
      return { classList: { add() {} }, setAttribute() {} };
    },
  };
  const reused = D.prepareBackdropElement(doc, preloaded, 'data:image/png;base64,QUJD');
  assert.equal(reused, preloaded);
  assert.equal(created, 0);
  assert.deepEqual(classAdds, ['saia-sel-backdrop']);
  assert.equal(attrs.alt, '');
  assert.equal(attrs.draggable, 'false');
  assert.equal(attrs['aria-hidden'], 'true');
  assert.equal('src' in attrs, false);
});

test('prepareBackdropElement falls back to creating an image with the dataUrl', () => {
  const calls = [];
  const created = {
    className: '',
    classList: { add() {} },
    setAttribute: (key, value) => calls.push(['attr', key, value]),
  };
  const doc = {
    createElement: (tag) => {
      calls.push(['create', tag]);
      return created;
    },
  };
  const el = D.prepareBackdropElement(doc, null, 'data:image/png;base64,QUJD');
  assert.equal(el, created);
  assert.deepEqual(calls[0], ['create', 'img']);
  assert.equal(created.className, 'saia-sel-backdrop');
  assert.ok(calls.some((c) => c[1] === 'src' && c[2] === 'data:image/png;base64,QUJD'));
  assert.ok(calls.some((c) => c[1] === 'aria-hidden' && c[2] === 'true'));
});

test('flicker fixes: no hidden-root capture, pre-decoded backdrop and no black overlay', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8');
  assert.equal(/\.saia-root\.is-capturing/.test(css), false);
  const overlayBlock = /\.saia-sel-overlay\s*\{([^}]*)\}/.exec(css);
  assert.ok(overlayBlock);
  assert.equal(/background/.test(overlayBlock[1]), false);
  assert.equal(/#000/.test(overlayBlock[1]), false);
  const boxBlock = /\.saia-sel-box\s*\{([^}]*)\}/.exec(css);
  assert.ok(boxBlock);
  assert.match(boxBlock[1], /box-shadow:\s*0 0 0 9999px rgba\(0,\s*0,\s*0,\s*0\.45\)/);

  const pluginSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'plugin.mjs'), 'utf8');
  assert.equal(pluginSrc.includes('is-capturing'), false);
  assert.equal(pluginSrc.includes('waitPaint'), false);
  assert.equal(pluginSrc.includes('captureViewport'), false);
  assert.match(pluginSrc, /captureVisibleRoot\(\{/);
  assert.match(pluginSrc, /quality: normalizeCaptureQuality\(this\.settings\.captureQuality\)/);
  const decodeIndex = pluginSrc.indexOf('await loadBackdropImage(');
  const overlayIndex = pluginSrc.indexOf('new SelectionOverlay(');
  assert.ok(decodeIndex > 0);
  assert.ok(overlayIndex > decodeIndex);
  assert.equal(pluginSrc.split('new SelectionOverlay(').length - 1, 1);
  assert.match(pluginSrc, /backdropImage: backdrop\.img/);
  assert.match(pluginSrc, /const limits = quality === 'original' \? false : CAPTURE_LIMITS;/);
  assert.match(pluginSrc, /importImageFile\(file, \{ doc, limits \}\)/);

  const selectionSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'selection.mjs'), 'utf8');
  assert.match(selectionSrc, /prepareBackdropElement\(doc, this\.backdropImage, this\.dataUrl\)/);
  assert.equal(selectionSrc.includes('src: this.dataUrl'), false);

  const formSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'settings-form.mjs'), 'utf8');
  assert.match(formSrc, /截图清晰度/);
  assert.match(formSrc, /快速（当前上限，响应快）/);
  assert.match(formSrc, /原分辨率（使用设备真实像素倍率，更清晰，可能更占内存）/);
  assert.match(formSrc, /dd\.addOption\('fast'/);
  assert.match(formSrc, /dd\.addOption\('original'/);
  assert.match(formSrc, /normalizeCaptureQuality/);
});


/* ================= 0.7.1: no render-vs-system warning UI, real errors kept ================= */

function readProjectFile(...parts) {
  return fs.readFileSync(path.join(__dirname, '..', ...parts), 'utf8');
}

function methodBody(src, signature) {
  const start = src.indexOf(signature);
  assert.ok(start >= 0, `missing ${signature}`);
  const end = src.indexOf('\n  }', start);
  assert.ok(end > start, `unterminated ${signature}`);
  return src.slice(start, end);
}

test('0.7.1: panel no longer creates or renders a warning bar, error box stays intact', () => {
  const src = readProjectFile('src', 'panel.mjs');
  assert.equal(/saia-warning|warningEl|warningTextEl|plugin\.warning|setWarning/.test(src), false);
  assert.match(src, /createEl\(doc, 'div', 'saia-error', \{ role: 'alert' \}\)/);
  assert.match(src, /this\.errorTextEl = createEl\(doc, 'span', 'saia-error-text'\)/);
  assert.match(src, /this\.retryBtn = createEl\(doc, 'button', 'saia-retry-btn'/);
  assert.match(src, /this\.panelEl\.appendChild\(this\.attachEl\);\n    this\.panelEl\.appendChild\(this\.errorEl\);/);
  const body = methodBody(src, '  renderStatus() {');
  assert.match(body, /const err = this\.plugin\.error;/);
  assert.match(body, /this\.errorEl\.hidden = !text;/);
  assert.match(body, /this\.errorTextEl\.textContent = text;/);
  assert.match(body, /this\.retryBtn\.hidden = !\(text && retry\);/);
  assert.equal(/warning/i.test(body), false);
});

test('0.7.1: plugin drops warning state and warning Notices while keeping real error Notices', () => {
  const src = readProjectFile('src', 'plugin.mjs');
  assert.equal(
    /describeLimitations|result\.limitations|details\.limitations|this\.warning|Notice\(this\.warning|limitations:/.test(src),
    false,
  );
  assert.equal(src.includes('warning'), false);

  const errorBody = methodBody(src, '  _handleCaptureError(err) {');
  assert.match(errorBody, /this\.error = \{ text, retry: false \};/);
  assert.match(errorBody, /new Notice\(text, 6000\);/);
  assert.match(errorBody, /if \(this\.panel && this\.panel\.isOpen\) this\.panel\.render\(\);/);

  const importBody = methodBody(src, '  async importImageFromFile(file) {');
  assert.match(importBody, /导入失败/);
  assert.match(importBody, /this\.error = \{ text, retry: false \};/);
  assert.match(importBody, /new Notice\(text, 6000\);/);

  const finishBody = methodBody(src, '  finishSelectionCapture(info) {');
  assert.match(finishBody, /new Notice\('截图失败：无法导出所选区域'\);/);
  const finishRest = finishBody.replace("new Notice('截图失败：无法导出所选区域');", '');
  assert.equal(/Notice|warning|limitations/.test(finishRest), false);

  const fullscreenBody = methodBody(src, '  async captureFullscreenAndAttach() {');
  assert.match(fullscreenBody, /new Notice\('请等待当前回复完成'\);/);
  assert.match(fullscreenBody, /new Notice\('正在截图中，请稍候'\);/);
  assert.match(fullscreenBody, /this\.openPanel\(\);/);
  const fullscreenRest = fullscreenBody
    .replace("new Notice('请等待当前回复完成');", '')
    .replace("new Notice('正在截图中，请稍候');", '');
  assert.equal(/Notice|warning|limitations/.test(fullscreenRest), false);

  const sendBody = methodBody(src, '  async sendCurrentDraft() {');
  assert.match(sendBody, /this\.error = \{ text: failedText, retry: true \};/);
  assert.match(sendBody, /new Notice\(failedText, 8000\);/);
  assert.match(src, /new Notice\('请等待当前回复完成'\)/);
  assert.match(src, /new Notice\('正在截图中，请稍候'\)/);
});

test('0.7.1: selection overlay hint and result no longer mention render-vs-system differences', () => {
  const src = readProjectFile('src', 'selection.mjs');
  assert.equal(src.includes('系统截屏'), false);
  assert.equal(src.includes('页面渲染截图'), false);
  assert.equal(src.includes('limitations'), false);
  assert.match(src, /text: '拖动框选区域，调整边角后点「截取」。'/);
  const confirmBody = methodBody(src, '  confirm() {');
  assert.equal(/limitations/.test(confirmBody), false);
  assert.match(confirmBody, /new Notice\('裁剪截图失败，请重试'\);/);
});

test('0.7.1: styles drop warning bar rules and keep the high-contrast error box visible', () => {
  const css = readProjectFile('styles.css');
  assert.equal(/\.saia-warning|saia-warning-text|--background-modifier-warning/.test(css), false);
  const errorBlock = /\.saia-error\s*\{([^}]*)\}/.exec(css);
  assert.ok(errorBlock);
  assert.match(errorBlock[1], /display:\s*flex;/);
  assert.equal(/display:\s*none/.test(errorBlock[1]), false);
  assert.match(errorBlock[1], /background:\s*#fdecea;/);
  assert.match(errorBlock[1], /color:\s*#7a1c1c;/);
  assert.ok(/\.theme-dark \.saia-error\s*\{/.test(css));
  assert.match(css, /--text-warning/);
});

test('0.7.1: version bump is consistent across manifest, package, lock and versions.json', () => {
  const manifest = JSON.parse(readProjectFile('manifest.json'));
  const pkg = JSON.parse(readProjectFile('package.json'));
  const lock = JSON.parse(readProjectFile('package-lock.json'));
  const versions = JSON.parse(readProjectFile('versions.json'));
  assert.equal(manifest.version, '0.7.1');
  assert.equal(pkg.version, '0.7.1');
  assert.equal(lock.version, '0.7.1');
  assert.equal(lock.packages[''].version, '0.7.1');
  assert.equal(manifest.minAppVersion, '1.11.4');
  for (const v of ['0.1.0', '0.2.0', '0.3.0', '0.4.0', '0.5.0', '0.5.1', '0.6.0', '0.7.0', '0.7.1']) {
    assert.equal(versions[v], '1.11.4', `versions.json missing ${v}`);
  }
});

test('0.7.1: README and CHANGELOG document warning removal and resolution facts', () => {
  const readme = readProjectFile('README.md');
  const changelog = readProjectFile('CHANGELOG.md');
  assert.match(changelog, /^# Changelog\n\n## 0\.7\.1\n/);
  assert.equal(readme.includes('页面渲染截图与系统截屏可能不同'), false);
  assert.equal(readme.includes('首次栅格化为空，已重试'), false);
  assert.equal(readme.includes('转换为简短的中文提示'), false);
  assert.match(readme, /2732×2048/);
  assert.match(readme, /api-docs\.deepseek\.com\/guides\/vision\//);
  assert.match(readme, /1300×1300/);
  assert.match(readme, /1024 tokens/);
  assert.match(readme, /reconcile-risk/);
  assert.match(changelog, /2732×2048/);
  assert.match(changelog, /api-docs\.deepseek\.com\/guides\/vision\//);
});
