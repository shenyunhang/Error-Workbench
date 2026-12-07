/**
 * 题界是相对整张图片的归一化坐标，必须让「图片显示区域」和「画框的坐标容器」
 * 完全重合，且保持原图宽高比，否则框会系统性偏移。
 *
 * 旧实现里图片固定高 240、容器固定高 260，还用 stretch / contain 强行铺满，
 * 于是同一个 y=0.8 在图片上是一个位置、在容器里又是另一个位置。
 *
 * 校对页用 image picker 报告的 asset 宽高，详情页曾经改用 Image.getSize(file://)
 * 读回的宽高；两者对带 EXIF 方向的照片可能不一致，高度再被夹到 600 后图片被
 * 非等比拉伸，同一道题的框在两屏就落到了不同位置。现在两屏共用
 * computeImageDisplayLayout()，并且尺寸优先取入库时持久化的 asset 宽高。
 */
export const MINIMUM_IMAGE_DISPLAY_HEIGHT = 200;
export const MAXIMUM_IMAGE_DISPLAY_HEIGHT = 600;
export const FALLBACK_IMAGE_DISPLAY_HEIGHT = 260;

export interface ImageDimensions {
  width: number;
  height: number;
}

export interface ImageDisplayLayout extends ImageDimensions {}

/**
 * 入库时记下的尺寸（与校对页 asset 同源）优先；旧附件没有尺寸时
 * 才回退到从附件文件读到的尺寸。
 */
export function resolveAttachmentImageSize(
  recorded: { width: number | null; height: number | null } | null | undefined,
  measured: ImageDimensions | null,
): ImageDimensions | null {
  if (
    recorded !== null &&
    recorded !== undefined &&
    typeof recorded.width === 'number' &&
    typeof recorded.height === 'number' &&
    recorded.width > 0 &&
    recorded.height > 0
  ) {
    return { width: recorded.width, height: recorded.height };
  }
  return measured;
}

/**
 * 等比布局：容器和图片用同一个宽高，宽度也随高度上下限一起缩放。
 * 只夹高度而把宽度留在 100% 会让 resizeMode="stretch" 非等比拉伸照片，
 * 框虽按容器百分比定位，两屏的拉伸比例不同就会看成「框偏了」。
 */
export function computeImageDisplayLayout(
  surfaceWidth: number,
  imageWidth: number | null,
  imageHeight: number | null,
): ImageDisplayLayout {
  if (
    imageWidth === null ||
    imageHeight === null ||
    imageWidth <= 0 ||
    imageHeight <= 0 ||
    surfaceWidth <= 0
  ) {
    return {
      width: Math.max(surfaceWidth, 0),
      height: FALLBACK_IMAGE_DISPLAY_HEIGHT,
    };
  }
  const proportionalHeight = surfaceWidth * (imageHeight / imageWidth);
  const clampedHeight = Math.min(
    MAXIMUM_IMAGE_DISPLAY_HEIGHT,
    Math.max(MINIMUM_IMAGE_DISPLAY_HEIGHT, proportionalHeight),
  );
  const scale = clampedHeight / proportionalHeight;
  const layout = {
    width: Math.round(surfaceWidth * scale),
    height: Math.round(clampedHeight),
  };
  // 极扁的照片若强行拉到 200 会超出可用宽度，此时宁可保留较小高度也不越界。
  if (layout.width > surfaceWidth) {
    return { width: Math.round(surfaceWidth), height: Math.round(proportionalHeight) };
  }
  return layout;
}

/**
 * 没有题界的图片卡片（例如空白题图）沿用旧的只夹高度口径：它没有框要对齐，
 * 保持一个可点按的最小高度更重要。有题界的校对页与详情页一律用
 * computeImageDisplayLayout() 的等比布局。
 */
export function computeImageDisplayHeight(
  surfaceWidth: number,
  imageWidth: number | null,
  imageHeight: number | null,
): number {
  if (
    imageWidth === null ||
    imageHeight === null ||
    imageWidth <= 0 ||
    imageHeight <= 0 ||
    surfaceWidth <= 0
  ) {
    return FALLBACK_IMAGE_DISPLAY_HEIGHT;
  }
  const proportionalHeight = surfaceWidth * (imageHeight / imageWidth);
  return Math.round(
    Math.min(
      MAXIMUM_IMAGE_DISPLAY_HEIGHT,
      Math.max(MINIMUM_IMAGE_DISPLAY_HEIGHT, proportionalHeight),
    ),
  );
}
