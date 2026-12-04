import type { NormalizedBoundingBox } from '../artificial_intelligence/types';

export interface ThumbnailImageLayout {
  width: number;
  height: number;
  left: number;
  top: number;
}

/**
 * 把整张照片放进一个 frameWidth × frameHeight 的窗口，让题界框完整居中可见。
 * 返回照片本身的渲染尺寸与偏移；窗口用 overflow: hidden 裁掉题界外的部分。
 * 题界缺失时按整张图居中铺满（cover）。
 */
export function computeThumbnailLayout(
  naturalSize: { width: number; height: number },
  boundingBox: NormalizedBoundingBox | null,
  frameWidth: number,
  frameHeight: number,
): ThumbnailImageLayout {
  const imageWidth = Math.max(1, naturalSize.width);
  const imageHeight = Math.max(1, naturalSize.height);
  const box = boundingBox ?? { x: 0, y: 0, width: 1, height: 1 };
  const boxPixelWidth = Math.max(1, box.width * imageWidth);
  const boxPixelHeight = Math.max(1, box.height * imageHeight);
  const scale =
    boundingBox === null
      ? Math.max(frameWidth / imageWidth, frameHeight / imageHeight)
      : Math.min(frameWidth / boxPixelWidth, frameHeight / boxPixelHeight);
  const renderedWidth = imageWidth * scale;
  const renderedHeight = imageHeight * scale;
  const boxCenterX = (box.x + box.width / 2) * renderedWidth;
  const boxCenterY = (box.y + box.height / 2) * renderedHeight;
  return {
    width: renderedWidth,
    height: renderedHeight,
    left: frameWidth / 2 - boxCenterX,
    top: frameHeight / 2 - boxCenterY,
  };
}
