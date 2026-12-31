export const DEFAULT_PAGE_MARGIN = 65;
export const ORIGINAL_PAGE_MARGIN = 50;
export const MIN_PAGE_MARGIN = 0;
export const MAX_PAGE_MARGIN = 100;
export const PAGE_MARGIN_STEP = 5;

const MAX_BASE_MAX_WIDTH = 1472;
const MIN_BASE_MAX_WIDTH = 832;
const ORIGINAL_BASE_MAX_WIDTH = 1152;
const ORIGINAL_STREAM_MAX_WIDTH = 1024;
const ORIGINAL_NARROW_MAX_WIDTH = 896;

const STREAM_WIDTH_RATIO = ORIGINAL_STREAM_MAX_WIDTH / ORIGINAL_BASE_MAX_WIDTH;
const NARROW_WIDTH_RATIO = ORIGINAL_NARROW_MAX_WIDTH / ORIGINAL_BASE_MAX_WIDTH;

export interface ResolvedPageWidths {
  basePx: number;
  streamPx: number;
  narrowPx: number;
}

export function clampPageMargin(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_PAGE_MARGIN;
  const clamped = Math.min(MAX_PAGE_MARGIN, Math.max(MIN_PAGE_MARGIN, value));
  return Math.round(clamped / PAGE_MARGIN_STEP) * PAGE_MARGIN_STEP;
}

export function resolvePageWidths(margin: number): ResolvedPageWidths {
  const safe = clampPageMargin(margin);
  const ratio = safe / MAX_PAGE_MARGIN;
  const basePx = Math.round(MAX_BASE_MAX_WIDTH - ratio * (MAX_BASE_MAX_WIDTH - MIN_BASE_MAX_WIDTH));
  return {
    basePx,
    streamPx: Math.round(basePx * STREAM_WIDTH_RATIO),
    narrowPx: Math.round(basePx * NARROW_WIDTH_RATIO),
  };
}

export function getPageMarginLabel(margin: number): string {
  const safe = clampPageMargin(margin);
  if (safe <= 15) return '极窄';
  if (safe <= 35) return '宽敞';
  if (safe <= 55) return '标准';
  if (safe <= 80) return '宽松';
  return '专注';
}
