/**
 * 题界是相对整张图片的归一化坐标，必须让「图片显示区域」和「画框的坐标容器」
 * 完全重合，且保持原图宽高比，否则框会系统性偏移。
 *
 * 旧实现里图片固定高 240、容器固定高 260，还用 stretch / contain 强行铺满，
 * 于是同一个 y=0.8 在图片上是一个位置、在容器里又是另一个位置。
 */
export const MINIMUM_IMAGE_DISPLAY_HEIGHT = 200;
export const MAXIMUM_IMAGE_DISPLAY_HEIGHT = 600;
export const FALLBACK_IMAGE_DISPLAY_HEIGHT = 260;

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
