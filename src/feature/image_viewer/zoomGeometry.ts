/**
 * 原图查看器的缩放与平移计算。纯函数，不依赖 React Native，便于单测。
 *
 * 坐标约定：图片以 contain 方式居中铺在视口里，变换顺序为「先缩放再平移」，
 * translateX / translateY 是缩放后图片中心相对视口中心的偏移（单位：视口像素）。
 */
export const MINIMUM_ZOOM_SCALE = 1;
export const MAXIMUM_ZOOM_SCALE = 5;
export const DOUBLE_TAP_ZOOM_SCALE = 2.5;
export const DOUBLE_TAP_WINDOW_MS = 280;

export interface ZoomTransform {
  scale: number;
  translateX: number;
  translateY: number;
}

export const IDENTITY_TRANSFORM: ZoomTransform = {
  scale: 1,
  translateX: 0,
  translateY: 0,
};

export interface Size {
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export function clampScale(scale: number): number {
  if (!Number.isFinite(scale)) {
    return MINIMUM_ZOOM_SCALE;
  }
  return Math.min(MAXIMUM_ZOOM_SCALE, Math.max(MINIMUM_ZOOM_SCALE, scale));
}

/**
 * contain 比例：原图像素到视口里显示尺寸的比值。
 * 全屏查看器按原图像素尺寸解码、再用这个比例绘制，避免 Android 图片组件
 * 按显示尺寸降采样后，「只看本题」把一张小位图放大 5 倍而糊成一片。
 */
export function computeContainedScale(viewport: Size, image: Size | null): number {
  if (
    image === null ||
    image.width <= 0 ||
    image.height <= 0 ||
    viewport.width <= 0 ||
    viewport.height <= 0
  ) {
    return 1;
  }
  return Math.min(viewport.width / image.width, viewport.height / image.height);
}

/** contain 模式下图片在视口里实际占用的尺寸（缩放前）。 */
export function computeContainedSize(viewport: Size, image: Size | null): Size {
  if (
    image === null ||
    image.width <= 0 ||
    image.height <= 0 ||
    viewport.width <= 0 ||
    viewport.height <= 0
  ) {
    return { width: Math.max(0, viewport.width), height: Math.max(0, viewport.height) };
  }
  const ratio = computeContainedScale(viewport, image);
  return { width: image.width * ratio, height: image.height * ratio };
}

/**
 * 平移上限：缩放后图片比视口大的那一边，最多移到图片边缘贴住视口边缘；
 * 比视口小的那一边固定居中，不允许拖出去。
 */
export function clampTranslation(
  transform: ZoomTransform,
  viewport: Size,
  contained: Size,
): ZoomTransform {
  const scale = clampScale(transform.scale);
  const limitX = Math.max(0, (contained.width * scale - viewport.width) / 2);
  const limitY = Math.max(0, (contained.height * scale - viewport.height) / 2);
  return {
    scale,
    translateX: Math.min(limitX, Math.max(-limitX, transform.translateX)),
    translateY: Math.min(limitY, Math.max(-limitY, transform.translateY)),
  };
}

export function distanceBetween(first: Point, second: Point): number {
  return Math.hypot(first.x - second.x, first.y - second.y);
}

export function midpointBetween(first: Point, second: Point): Point {
  return { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
}

/**
 * 以 focal（视口坐标）为不动点缩放：手指捏合的中点下面那块内容保持不动。
 * 推导：视口点 p 对应的内容点在变换前后都应映射到 p，
 *   p - c = t0 + s0·q = t1 + s1·q  ⇒  t1 = (p - c) - (s1/s0)·((p - c) - t0)
 * 其中 c 为视口中心。
 */
export function zoomAroundFocalPoint(
  start: ZoomTransform,
  nextScale: number,
  focal: Point,
  viewport: Size,
): ZoomTransform {
  const scale = clampScale(nextScale);
  const ratio = scale / start.scale;
  const offsetX = focal.x - viewport.width / 2;
  const offsetY = focal.y - viewport.height / 2;
  return {
    scale,
    translateX: offsetX - ratio * (offsetX - start.translateX),
    translateY: offsetY - ratio * (offsetY - start.translateY),
  };
}

/** 双击：未放大时以点击处为中心放大到 2.5 倍，已放大时复位。 */
export function toggleDoubleTapZoom(
  current: ZoomTransform,
  tapPoint: Point,
  viewport: Size,
  contained: Size,
): ZoomTransform {
  if (current.scale > MINIMUM_ZOOM_SCALE + 0.01) {
    return IDENTITY_TRANSFORM;
  }
  return clampTranslation(
    zoomAroundFocalPoint(current, DOUBLE_TAP_ZOOM_SCALE, tapPoint, viewport),
    viewport,
    contained,
  );
}

/**
 * 「只看本题」：把题界框放大到占满视口的 90%，并让框中心落在视口中心。
 * boundingBox 是相对原图的 0..1 归一化坐标。
 */
export function focusOnBoundingBox(
  box: { x: number; y: number; width: number; height: number },
  viewport: Size,
  contained: Size,
): ZoomTransform {
  if (box.width <= 0 || box.height <= 0 || contained.width <= 0 || contained.height <= 0) {
    return IDENTITY_TRANSFORM;
  }
  const scale = clampScale(
    Math.min(
      (viewport.width * 0.9) / (box.width * contained.width),
      (viewport.height * 0.9) / (box.height * contained.height),
    ),
  );
  const centerX = (box.x + box.width / 2 - 0.5) * contained.width;
  const centerY = (box.y + box.height / 2 - 0.5) * contained.height;
  return clampTranslation(
    { scale, translateX: -centerX * scale, translateY: -centerY * scale },
    viewport,
    contained,
  );
}
