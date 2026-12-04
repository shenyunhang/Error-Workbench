import type { NormalizedBoundingBox } from '../artificial_intelligence/types';

/** 题界精度调优的纯逻辑：所有坐标都限制在 0..1，并保证范围不越出图片。 */

export type BoundingBoxDimension = 'x' | 'y' | 'width' | 'height';

export const BOUNDING_BOX_NUDGE_STEP = 0.01;
export const MINIMUM_BOUNDING_BOX_EXTENT = 0.01;

/** 保留四位小数，避免连续微调后浮点误差累积成 0.09999999999999998。 */
function roundCoordinate(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

export function clampToUnitInterval(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(1, value));
}

/** 把任意输入（含模型返回的越界值、NaN、负宽高）整理成可渲染、可入库的框。 */
export function normalizeBoundingBox(
  box: NormalizedBoundingBox,
): NormalizedBoundingBox {
  // 左上角最多到 1 - 最小边长，保证最小尺寸的框也不会越出图片。
  const maximumPosition = 1 - MINIMUM_BOUNDING_BOX_EXTENT;
  const x = roundCoordinate(
    Math.min(clampToUnitInterval(box.x), maximumPosition),
  );
  const y = roundCoordinate(
    Math.min(clampToUnitInterval(box.y), maximumPosition),
  );
  const requestedWidth = clampToUnitInterval(box.width);
  const requestedHeight = clampToUnitInterval(box.height);
  const width = roundCoordinate(
    Math.max(
      MINIMUM_BOUNDING_BOX_EXTENT,
      Math.min(requestedWidth, 1 - x),
    ),
  );
  const height = roundCoordinate(
    Math.max(
      MINIMUM_BOUNDING_BOX_EXTENT,
      Math.min(requestedHeight, 1 - y),
    ),
  );
  return { x, y, width, height };
}

/**
 * 沿某个维度微调。移动 x/y 时保持宽高不变并夹住位置；调整 width/height
 * 时保持左上角不变并夹住剩余空间，避免框跑到图片外面。
 */
export function nudgeBoundingBox(
  box: NormalizedBoundingBox,
  dimension: BoundingBoxDimension,
  delta: number,
): NormalizedBoundingBox {
  const current = normalizeBoundingBox(box);
  if (dimension === 'x' || dimension === 'y') {
    const extent = dimension === 'x' ? current.width : current.height;
    const position = clampToUnitInterval(
      Math.min(current[dimension] + delta, 1 - extent),
    );
    return normalizeBoundingBox({ ...current, [dimension]: position });
  }
  const available =
    dimension === 'width' ? 1 - current.x : 1 - current.y;
  const extent = Math.max(
    MINIMUM_BOUNDING_BOX_EXTENT,
    Math.min(current[dimension] + delta, available),
  );
  return normalizeBoundingBox({ ...current, [dimension]: extent });
}

export function formatBoundingBox(box: NormalizedBoundingBox): string {
  const normalized = normalizeBoundingBox(box);
  return ['x', 'y', 'width', 'height']
    .map(key => `${key}=${normalized[key as BoundingBoxDimension].toFixed(2)}`)
    .join(' · ');
}

/** 供界面直接编辑四个数值，任一字段非法都返回 null，不会写入脏数据。 */
export function parseBoundingBoxFields(fields: {
  x: string;
  y: string;
  width: string;
  height: string;
}): NormalizedBoundingBox | null {
  const values = ['x', 'y', 'width', 'height'].map(key => {
    const raw = fields[key as keyof typeof fields].trim();
    const parsed = Number(raw);
    return raw.length > 0 && Number.isFinite(parsed) ? parsed : null;
  });
  if (values.some(value => value === null)) {
    return null;
  }
  const [x, y, width, height] = values as number[];
  return width <= 0 || height <= 0
    ? null
    : normalizeBoundingBox({ x, y, width, height });
}

/**
 * 解析 problem_attachment.bounding_box 的 JSON 原文。详情页、复习卡片、缩略图、
 * 原图查看器与组卷打印共用；格式不合法或宽高非正时返回 null（按整图处理）。
 */
export function parseNormalizedBoundingBox(
  value: string | null | undefined,
): NormalizedBoundingBox | null {
  if (value === null || value === undefined || value.length === 0) {
    return null;
  }
  try {
    const parsed = JSON.parse(value) as Partial<NormalizedBoundingBox>;
    if (
      typeof parsed.x === 'number' &&
      typeof parsed.y === 'number' &&
      typeof parsed.width === 'number' &&
      typeof parsed.height === 'number' &&
      parsed.width > 0 &&
      parsed.height > 0
    ) {
      return normalizeBoundingBox(parsed as NormalizedBoundingBox);
    }
  } catch {
    return null;
  }
  return null;
}
