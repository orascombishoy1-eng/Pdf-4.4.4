export interface CanvasBudgetResult {
  widthPx: number;
  heightPx: number;
  effectiveDpi: number;
}

const MODERN_MAX_CANVAS_DIM = 16384;
const LEGACY_MAX_CANVAS_DIM = 4096;
const LEGACY_MAX_CANVAS_PIXELS = 8 * 1024 * 1024; // ~8 MP safe cap for 512MB-1GB RAM KitKat tablets
const LEGACY_VIEWPORT_MAX_DIM = 2048;

/**
 * Detects Android 4.x KitKat (API 19-20) or older system WebViews (Chrome < 49).
 */
export function isLegacyKitKatUserAgent(userAgent: string): boolean {
  if (!userAgent) return false;
  if (/Android\s+4\./i.test(userAgent)) return true;
  const chromeMatch = userAgent.match(/Chrome\/(\d+)\./i);
  if (chromeMatch) {
    const major = parseInt(chromeMatch[1], 10);
    if (!isNaN(major) && major > 0 && major < 49) {
      return true;
    }
  }
  return false;
}

export function isLegacyKitKatEnvironment(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const bridge = (window as any).AndroidNativeBridge;
    if (bridge && typeof bridge.getAndroidSdkInt === 'function') {
      const sdk = Number(bridge.getAndroidSdkInt());
      if (sdk > 0 && sdk <= 20) return true;
    }
  } catch {
    // ignore bridge access errors
  }
  try {
    if (typeof navigator !== 'undefined' && navigator.userAgent) {
      return isLegacyKitKatUserAgent(navigator.userAgent);
    }
  } catch {
    // ignore navigator errors
  }
  return false;
}

export function getSafeViewportRenderDpr(devicePixelRatio: number, scale: number, isLegacy: boolean): number {
  if (isLegacy) return 1;
  const base = Math.min(devicePixelRatio || 1, 2);
  return scale > 2 ? Math.min(base, 1.5) : base;
}

export function computeSafeViewportDimensions(
  targetW: number,
  targetH: number,
  isLegacy: boolean
): { width: number; height: number; scaleFactor: number } {
  const safeW = Math.max(1, Math.floor(targetW));
  const safeH = Math.max(1, Math.floor(targetH));
  if (!isLegacy) {
    return { width: safeW, height: safeH, scaleFactor: 1 };
  }
  if (safeW <= LEGACY_VIEWPORT_MAX_DIM && safeH <= LEGACY_VIEWPORT_MAX_DIM) {
    return { width: safeW, height: safeH, scaleFactor: 1 };
  }
  const scaleFactor = Math.min(LEGACY_VIEWPORT_MAX_DIM / safeW, LEGACY_VIEWPORT_MAX_DIM / safeH);
  return {
    width: Math.max(1, Math.floor(safeW * scaleFactor)),
    height: Math.max(1, Math.floor(safeH * scaleFactor)),
    scaleFactor,
  };
}

export function computeSafeCanvasBudget(
  widthPx: number,
  heightPx: number,
  requestedDpi: number,
  isLegacy: boolean
): CanvasBudgetResult {
  const maxDim = isLegacy ? LEGACY_MAX_CANVAS_DIM : MODERN_MAX_CANVAS_DIM;
  let outW = Math.max(1, Math.floor(widthPx));
  let outH = Math.max(1, Math.floor(heightPx));
  let effectiveDpi = requestedDpi;

  if (outW > maxDim || outH > maxDim) {
    const factor = Math.min(maxDim / outW, maxDim / outH);
    outW = Math.max(1, Math.floor(outW * factor));
    outH = Math.max(1, Math.floor(outH * factor));
    effectiveDpi = Math.max(72, Math.round(requestedDpi * factor));
  }

  if (isLegacy && outW * outH > LEGACY_MAX_CANVAS_PIXELS) {
    const factor = Math.sqrt(LEGACY_MAX_CANVAS_PIXELS / (outW * outH));
    outW = Math.max(1, Math.floor(outW * factor));
    outH = Math.max(1, Math.floor(outH * factor));
    effectiveDpi = Math.max(72, Math.round(effectiveDpi * factor));
  }

  return { widthPx: outW, heightPx: outH, effectiveDpi };
}

/**
 * Formats a PDF open error while preserving short diagnostic details on legacy KitKat
 * tablets or for unexpected runtime errors so device-specific failures are never masked.
 */
export function formatPdfOpenError(
  baseMessage: string,
  err: unknown,
  includeDetail: boolean
): string {
  if (!err || !includeDetail) return baseMessage;
  const errObj = err as { name?: unknown; message?: unknown };
  const name = typeof errObj.name === 'string' && errObj.name ? errObj.name : '';
  const msg =
    typeof errObj.message === 'string' && errObj.message
      ? errObj.message
      : typeof err === 'string'
        ? err
        : '';
  const detail = [name, msg].filter(Boolean).join(': ').trim();
  if (!detail) return baseMessage;
  const clipped = detail.length > 220 ? `${detail.slice(0, 217)}...` : detail;
  return `${baseMessage} [${clipped}]`;
}

