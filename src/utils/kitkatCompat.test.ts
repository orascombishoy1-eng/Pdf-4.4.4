import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeSafeCanvasBudget,
  computeSafeViewportDimensions,
  getSafeViewportRenderDpr,
  isLegacyKitKatUserAgent,
} from './kitkatCompat';
import {
  cleanBoxShadow,
  cleanTransform,
  expandInsetShorthand,
  normalizeColorsForChrome30,
  resolveCssVars,
} from '../../scripts/kitkatCssFlatten.js';

test('detects Android 4.4.2 KitKat and old Chrome WebView user agents', () => {
  assert.equal(
    isLegacyKitKatUserAgent(
      'Mozilla/5.0 (Linux; Android 4.4.2; Note8 Build/ALPS.KK1.MP1.V2.36_01) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/30.0.0.0 Safari/537.36'
    ),
    true
  );
  assert.equal(
    isLegacyKitKatUserAgent(
      'Mozilla/5.0 (Linux; Android 8.0; Note8) AppleWebKit/537.36 Chrome/33.0.0.0 Safari/537.36'
    ),
    true
  );
  assert.equal(
    isLegacyKitKatUserAgent(
      'Mozilla/5.0 (Linux; Android 8.0.0; SM-T825) AppleWebKit/537.36 Chrome/61.0.3163.98 Safari/537.36'
    ),
    false
  );
  assert.equal(
    isLegacyKitKatUserAgent(
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36'
    ),
    false
  );
});

test('caps viewport DPR and dimensions on KitKat low-RAM tablets', () => {
  assert.equal(getSafeViewportRenderDpr(2, 1.5, true), 1);
  assert.equal(getSafeViewportRenderDpr(2, 1.5, false), 2);
  assert.equal(getSafeViewportRenderDpr(2, 3, false), 1.5);

  const vp = computeSafeViewportDimensions(4096, 2048, true);
  assert.equal(vp.width, 2048);
  assert.equal(vp.height, 1024);
  assert.equal(vp.scaleFactor, 0.5);

  const modernVp = computeSafeViewportDimensions(4096, 2048, false);
  assert.equal(modernVp.width, 4096);
  assert.equal(modernVp.scaleFactor, 1);
});

test('caps extracted crop canvas pixel budget on KitKat while preserving aspect ratio', () => {
  const budget = computeSafeCanvasBudget(6000, 3000, 600, true);
  assert.ok(budget.widthPx <= 4096);
  assert.ok(budget.heightPx <= 4096);
  assert.ok(budget.widthPx * budget.heightPx <= 8 * 1024 * 1024);
  assert.ok(Math.abs(budget.widthPx / budget.heightPx - 2) < 0.05);
  assert.ok(budget.effectiveDpi < 600 && budget.effectiveDpi >= 72);

  const modern = computeSafeCanvasBudget(6000, 3000, 600, false);
  assert.equal(modern.widthPx, 6000);
  assert.equal(modern.heightPx, 3000);
  assert.equal(modern.effectiveDpi, 600);
});

test('resolves CSS custom properties and normalizes Level 4 colors for Chrome 30', () => {
  assert.equal(
    resolveCssVars('rgb(15 23 42 / var(--tw-bg-opacity, 1))', { '--tw-bg-opacity': '0.8' }),
    'rgb(15 23 42 / 0.8)'
  );
  assert.equal(
    normalizeColorsForChrome30('rgb(15 23 42 / 0.8)'),
    'rgba(15, 23, 42, 0.8)'
  );
  assert.equal(
    normalizeColorsForChrome30('rgb(15 23 42 / 50%)'),
    'rgba(15, 23, 42, 0.5)'
  );
  assert.equal(
    normalizeColorsForChrome30('rgb(255 255 255)'),
    'rgb(255, 255, 255)'
  );
  assert.equal(
    normalizeColorsForChrome30('#2563eb80'),
    'rgba(37, 99, 235, 0.502)'
  );
  assert.deepEqual(expandInsetShorthand('0px'), {
    top: '0px',
    right: '0px',
    bottom: '0px',
    left: '0px',
  });
  assert.equal(
    cleanBoxShadow('0 0 rgba(0, 0, 0, 0), 0 0 rgba(0, 0, 0, 0), 0 4px 6px rgba(0, 0, 0, 0.1)'),
    '0 4px 6px rgba(0, 0, 0, 0.1)'
  );
  assert.equal(
    cleanTransform('translate(0, 0) rotate(0) skewX() skewY() scaleX() scaleY()'),
    'translate(0, 0) rotate(0)'
  );
});

test('formats PDF open errors with diagnostic detail only when requested', async () => {
  const { formatPdfOpenError } = await import('./kitkatCompat');
  const base = 'تعذر فتح ملف PDF';
  const err = new Error('The browser/environment lacks native support for ReadableStream');
  assert.equal(formatPdfOpenError(base, err, false), base);
  assert.equal(
    formatPdfOpenError(base, err, true),
    `${base} [Error: The browser/environment lacks native support for ReadableStream]`
  );
  assert.equal(formatPdfOpenError(base, null, true), base);
});

