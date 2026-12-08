import type { NormalizedBoundingBox } from '../artificial_intelligence/types';
import { normalizeBoundingBox } from '../capture/boundingBox';
import {
  computeThumbnailLayout,
  type ThumbnailImageLayout,
} from './thumbnailCrop';

/**
 * 详情页题图裁切：整页照片等比缩到一屏时，题界内那一行字只剩几十像素高，
 * 看起来就是「插图模糊」。这一层按题界算出带一圈上下文的裁切窗口，让图片
 * 以更大的比例渲染，容器用 overflow: hidden 裁掉窗口外的部分；橙框再按窗口
 * 内的百分比重新定位。纯 TypeScript，不依赖 React Native。
 *
 * 与错题库缩略图 computeThumbnailLayout() 的区别：缩略图是固定 72×72 方框，
 * 详情页的容器高度要随题界的扁/方自适应，并给上下留出相邻题目的上下文。
 */

/** 左右各留多少倍题界宽度，避免题干左右被贴边裁掉。 */
export const DETAIL_IMAGE_HORIZONTAL_CONTEXT_RATIO = 0.12;

/** 上下各留多少倍题界显示高度，让扁题界也能看到相邻一行。 */
export const DETAIL_IMAGE_VERTICAL_CONTEXT_RATIO = 1.2;

export const DETAIL_IMAGE_MINIMUM_FRAME_HEIGHT = 160;
export const DETAIL_IMAGE_MAXIMUM_FRAME_HEIGHT = 600;

export interface ImagePixelSize {
  width: number;
  height: number;
}

/** 题界在裁切容器内的百分比位置，直接用于 RN 的 left/top/width/height。 */
export interface DetailImageBoundingBoxPosition {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface DetailImageCropLayout {
  /** 含上下文的归一化裁切窗口，已夹在 0..1。 */
  cropBox: NormalizedBoundingBox;
  /** 裁切容器尺寸；窗口正好等比铺满它。 */
  frame: ImagePixelSize;
  /** 整张图片在容器内的渲染尺寸与偏移。 */
  image: ThumbnailImageLayout;
  boundingBoxPosition: DetailImageBoundingBoxPosition;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

/**
 * 按题界、原图像素尺寸与可用宽度算裁切布局。没有题界、没有原图尺寸或
 * 可用宽度无效时返回 null，由调用方回退到整页等比显示。
 */
export function computeDetailImageCropLayout(options: {
  naturalSize: ImagePixelSize | null;
  boundingBox: NormalizedBoundingBox | null;
  availableWidth: number;
}): DetailImageCropLayout | null {
  const { naturalSize, boundingBox, availableWidth } = options;
  if (
    naturalSize === null ||
    naturalSize.width <= 0 ||
    naturalSize.height <= 0 ||
    boundingBox === null ||
    availableWidth <= 0
  ) {
    return null;
  }
  const box = normalizeBoundingBox(boundingBox);
  const boxPixelWidth = box.width * naturalSize.width;
  const boxPixelHeight = box.height * naturalSize.height;
  if (boxPixelWidth <= 0 || boxPixelHeight <= 0) {
    return null;
  }

  const cropWidth = Math.min(
    1,
    box.width * (1 + 2 * DETAIL_IMAGE_HORIZONTAL_CONTEXT_RATIO),
  );
  const cropX = clamp(box.x + box.width / 2 - cropWidth / 2, 0, 1 - cropWidth);

  // 图片渲染比例由裁切窗口的宽度决定：窗口正好铺满容器宽度。
  let frameWidth = availableWidth;
  const imageScale = frameWidth / (cropWidth * naturalSize.width);
  const boxDisplayHeight = boxPixelHeight * imageScale;
  let frameHeight = clamp(
    boxDisplayHeight * (1 + 2 * DETAIL_IMAGE_VERTICAL_CONTEXT_RATIO),
    DETAIL_IMAGE_MINIMUM_FRAME_HEIGHT,
    DETAIL_IMAGE_MAXIMUM_FRAME_HEIGHT,
  );
  let cropHeight = Math.min(
    1,
    frameHeight / (naturalSize.height * imageScale),
  );
  // cropHeight 夹到 1 后窗口已覆盖整页，容器高度按等比反推，否则会留下空白带。
  if (cropHeight >= 1) {
    cropHeight = 1;
    frameHeight = naturalSize.height * imageScale;
  }
  // 极端的竖向题界可能让等比高度超出上限，此时同比缩小容器宽度。
  if (frameHeight > DETAIL_IMAGE_MAXIMUM_FRAME_HEIGHT) {
    const shrink = DETAIL_IMAGE_MAXIMUM_FRAME_HEIGHT / frameHeight;
    frameWidth *= shrink;
    frameHeight = DETAIL_IMAGE_MAXIMUM_FRAME_HEIGHT;
  }
  const cropY = clamp(box.y + box.height / 2 - cropHeight / 2, 0, 1 - cropHeight);
  const cropBox: NormalizedBoundingBox = {
    x: cropX,
    y: cropY,
    width: cropWidth,
    height: cropHeight,
  };

  return {
    cropBox,
    frame: { width: frameWidth, height: frameHeight },
    image: computeThumbnailLayout(
      naturalSize,
      cropBox,
      frameWidth,
      frameHeight,
    ),
    boundingBoxPosition: {
      left: ((box.x - cropX) / cropWidth) * 100,
      top: ((box.y - cropY) / cropHeight) * 100,
      width: (box.width / cropWidth) * 100,
      height: (box.height / cropHeight) * 100,
    },
  };
}
