import type { NormalizedBoundingBox } from './types';

/**
 * 把云端模型返回的题界统一换算成 0 到 1 的归一化坐标。
 *
 * 系统提示词要求 0 到 1，但不同视觉模型实际会返回百分比、0 到 1000 的
 * 网格坐标或像素坐标。旧实现只做 clamp，遇到非归一化坐标会把所有值截到 1，
 * 框就跑到图片右下角或铺满整页。这一层按数量级判断坐标制式，判断不了就丢弃
 * 这个框（null），让校对页提示用户手动重框，而不是画一个错误的框。
 *
 * 纯 TypeScript，不依赖 React Native、SQLite 或网络。
 */
export interface ImageDimensions {
  width: number | null;
  height: number | null;
}

/** 归一化坐标允许轻微越界，越界部分仍然 clamp 到图片边缘。 */
const NORMALIZED_TOLERANCE = 2;
const PERCENT_SCALE = 100;
const GRID_SCALE = 1000;

export interface CoordinateScale {
  x: number;
  y: number;
}

function clampUnitInterval(value: number): number {
  // 保留 6 位小数，避免 1 - 0.9 这类浮点误差出现在 UI 与归档里。
  return Number(Math.max(0, Math.min(1, value)).toFixed(6));
}

function detectCoordinateScale(
  values: readonly number[],
  image: ImageDimensions,
): CoordinateScale | null {
  const peak = Math.max(...values.map(value => Math.abs(value)));
  if (peak <= NORMALIZED_TOLERANCE) {
    return { x: 1, y: 1 };
  }
  if (peak <= PERCENT_SCALE + 0.5) {
    return { x: PERCENT_SCALE, y: PERCENT_SCALE };
  }
  if (peak <= GRID_SCALE + 0.5) {
    return { x: GRID_SCALE, y: GRID_SCALE };
  }
  // 明显超过 1000 的只能是像素坐标；有原图尺寸才能换算，否则宁可丢弃。
  if (
    image.width !== null &&
    image.height !== null &&
    image.width > 0 &&
    image.height > 0
  ) {
    return { x: image.width, y: image.height };
  }
  return null;
}

export function normalizeCloudBoundingBox(
  value: unknown,
  image: ImageDimensions = { width: null, height: null },
): NormalizedBoundingBox | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const source = value as Record<string, unknown>;
  const raw = (['x', 'y', 'width', 'height'] as const).map(key => source[key]);
  if (
    raw.some(
      number => typeof number !== 'number' || !Number.isFinite(number),
    )
  ) {
    return null;
  }
  const [rawX, rawY, rawWidth, rawHeight] = raw as number[];
  const scale = detectCoordinateScale(
    [rawX, rawY, rawWidth, rawHeight],
    image,
  );
  if (scale === null) {
    return null;
  }

  const x = clampUnitInterval(rawX / scale.x);
  const y = clampUnitInterval(rawY / scale.y);
  const width = clampUnitInterval(rawWidth / scale.x);
  const height = clampUnitInterval(rawHeight / scale.y);
  if (width <= 0 || height <= 0) {
    return null;
  }
  // 框不能越过右边界和下边界；旧实现会把 width=1.8 直接留在 x=0.9。
  return {
    x,
    y,
    width: clampUnitInterval(Math.min(width, 1 - x)),
    height: clampUnitInterval(Math.min(height, 1 - y)),
  };
}
