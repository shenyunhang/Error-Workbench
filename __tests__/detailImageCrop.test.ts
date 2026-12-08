/// <reference types="node" />
/* 详情页题图按题界裁切放大、全屏查看器按原图像素解码的回归。 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DETAIL_IMAGE_HORIZONTAL_CONTEXT_RATIO,
  DETAIL_IMAGE_MAXIMUM_FRAME_HEIGHT,
  DETAIL_IMAGE_MINIMUM_FRAME_HEIGHT,
  DETAIL_IMAGE_VERTICAL_CONTEXT_RATIO,
  computeDetailImageCropLayout,
  type DetailImageCropLayout,
} from '../src/feature/image_viewer/detailImageCrop';
import { computeThumbnailLayout } from '../src/feature/image_viewer/thumbnailCrop';
import {
  computeContainedScale,
  computeContainedSize,
  focusOnBoundingBox,
} from '../src/feature/image_viewer/zoomGeometry';
import { normalizeBoundingBox } from '../src/feature/capture/boundingBox';
import type { NormalizedBoundingBox } from '../src/feature/artificial_intelligence/types';

function readSource(relativePath: string): string {
  return readFileSync(join(__dirname, '..', relativePath), 'utf8').replace(
    /\r\n/g,
    '\n',
  );
}

// 用户截图里的扁题界：整页下部一条编号行，约占整页宽 55%、高 5%。
const page = { width: 1200, height: 1600 };
const flatBox: NormalizedBoundingBox = {
  x: 0.2,
  y: 0.85,
  width: 0.55,
  height: 0.05,
};
const availableWidth = 430;

function crop(
  overrides: {
    naturalSize?: { width: number; height: number } | null;
    boundingBox?: NormalizedBoundingBox | null;
    availableWidth?: number;
  } = {},
): DetailImageCropLayout | null {
  return computeDetailImageCropLayout({
    naturalSize:
      'naturalSize' in overrides ? overrides.naturalSize ?? null : page,
    boundingBox: overrides.boundingBox === undefined ? flatBox : overrides.boundingBox,
    availableWidth: overrides.availableWidth ?? availableWidth,
  });
}

/** 橙框的百分比位置必须与图片渲染位置算出的像素位置一致，否则框会偏。 */
function expectBoxPositionMatchesImage(
  layout: DetailImageCropLayout,
  naturalSize: { width: number; height: number },
  box: NormalizedBoundingBox,
): void {
  const normalized = normalizeBoundingBox(box);
  expect(layout.image.left + normalized.x * layout.image.width).toBeCloseTo(
    (layout.boundingBoxPosition.left / 100) * layout.frame.width,
    6,
  );
  expect(layout.image.top + normalized.y * layout.image.height).toBeCloseTo(
    (layout.boundingBoxPosition.top / 100) * layout.frame.height,
    6,
  );
  expect(normalized.width * layout.image.width).toBeCloseTo(
    (layout.boundingBoxPosition.width / 100) * layout.frame.width,
    6,
  );
  expect(normalized.height * layout.image.height).toBeCloseTo(
    (layout.boundingBoxPosition.height / 100) * layout.frame.height,
    6,
  );
}

describe('详情页题图裁切布局', () => {
  test('没有题界、原图尺寸或可用宽度时回退到整页显示', () => {
    expect(crop({ boundingBox: null })).toBeNull();
    expect(crop({ naturalSize: null })).toBeNull();
    expect(crop({ naturalSize: { width: 0, height: 100 } })).toBeNull();
    expect(crop({ availableWidth: 0 })).toBeNull();
  });

  test('横向留白是题界宽度的 12%，窗口以题界为中心', () => {
    const layout = crop();
    expect(layout).not.toBeNull();
    const current = layout as DetailImageCropLayout;
    expect(current.cropBox.width).toBeCloseTo(
      flatBox.width * (1 + 2 * DETAIL_IMAGE_HORIZONTAL_CONTEXT_RATIO),
      6,
    );
    expect(current.cropBox.x + current.cropBox.width / 2).toBeCloseTo(
      flatBox.x + flatBox.width / 2,
      6,
    );
    expect(current.frame.width).toBe(availableWidth);
  });

  test('扁题界给上下留出上下文，容器高度夹在最小与最大之间', () => {
    const layout = crop() as DetailImageCropLayout;
    expect(layout.frame.height).toBe(DETAIL_IMAGE_MINIMUM_FRAME_HEIGHT);
    const boxDisplayHeight =
      (layout.boundingBoxPosition.height / 100) * layout.frame.height;
    expect(boxDisplayHeight).toBeGreaterThan(0);
    expect(layout.frame.height / boxDisplayHeight).toBeGreaterThan(
      1 + DETAIL_IMAGE_VERTICAL_CONTEXT_RATIO,
    );
    expect(layout.boundingBoxPosition.height).toBeLessThan(100);
    expect(layout.boundingBoxPosition.top).toBeGreaterThan(0);
  });

  test('题界比整页下采样显示得更大，且橙框像素位置与图片渲染一致', () => {
    const layout = crop() as DetailImageCropLayout;
    // 整页等比显示的比例：约 0.36 倍；裁切后图片渲染比例约 0.53 倍。
    const entirePageScale = availableWidth / page.width;
    expect(layout.image.width / page.width).toBeGreaterThan(
      entirePageScale * 1.3,
    );
    expectBoxPositionMatchesImage(layout, page, flatBox);
    // 裁切窗口正好等比铺满容器，不留空白带。
    expect(
      computeThumbnailLayout(page, layout.cropBox, layout.frame.width, layout.frame.height),
    ).toEqual(layout.image);
    expect(layout.image.width * layout.cropBox.width).toBeCloseTo(
      layout.frame.width,
      6,
    );
    expect(layout.image.height * layout.cropBox.height).toBeCloseTo(
      layout.frame.height,
      6,
    );
  });

  test('题界贴边时窗口不越界，橙框仍落在正确像素位置', () => {
    for (const box of [
      { x: 0, y: 0, width: 0.3, height: 0.04 },
      { x: 0.75, y: 0.95, width: 0.25, height: 0.05 },
    ]) {
      const layout = crop({ boundingBox: box }) as DetailImageCropLayout;
      expect(layout.cropBox.x).toBeGreaterThanOrEqual(0);
      expect(layout.cropBox.y).toBeGreaterThanOrEqual(0);
      expect(layout.cropBox.x + layout.cropBox.width).toBeLessThanOrEqual(1.000001);
      expect(layout.cropBox.y + layout.cropBox.height).toBeLessThanOrEqual(1.000001);
      expectBoxPositionMatchesImage(layout, page, box);
    }
  });

  test('题界几乎占满整页时窗口覆盖整页，容器仍与窗口等比', () => {
    const layout = crop({
      boundingBox: { x: 0.02, y: 0.02, width: 0.96, height: 0.96 },
    }) as DetailImageCropLayout;
    expect(layout.cropBox.width).toBe(1);
    expect(layout.cropBox.height).toBe(1);
    expect(layout.frame.height).toBeLessThanOrEqual(
      DETAIL_IMAGE_MAXIMUM_FRAME_HEIGHT,
    );
    expect(layout.image.width * layout.cropBox.width).toBeCloseTo(
      layout.frame.width,
      6,
    );
    expect(layout.image.height * layout.cropBox.height).toBeCloseTo(
      layout.frame.height,
      6,
    );
  });

  test('竖向很长的题界不会让容器超过高度上限', () => {
    const layout = crop({
      boundingBox: { x: 0.45, y: 0.05, width: 0.08, height: 0.9 },
    }) as DetailImageCropLayout;
    expect(layout.frame.height).toBeLessThanOrEqual(
      DETAIL_IMAGE_MAXIMUM_FRAME_HEIGHT,
    );
    expect(layout.frame.width).toBeLessThanOrEqual(availableWidth);
    expect(layout.image.width * layout.cropBox.width).toBeCloseTo(
      layout.frame.width,
      6,
    );
    expect(layout.image.height * layout.cropBox.height).toBeCloseTo(
      layout.frame.height,
      6,
    );
  });

  test('不改写传入的题界与原图尺寸', () => {
    const box = { ...flatBox };
    const naturalSize = { ...page };
    computeDetailImageCropLayout({ naturalSize, boundingBox: box, availableWidth });
    expect(box).toEqual(flatBox);
    expect(naturalSize).toEqual(page);
  });
});

describe('全屏查看器按原图像素解码', () => {
  const viewport = { width: 400, height: 800 };

  test('contain 比例与 contain 尺寸一致', () => {
    const scale = computeContainedScale(viewport, { width: 1200, height: 1600 });
    expect(scale).toBeCloseTo(1 / 3, 6);
    const contained = computeContainedSize(viewport, {
      width: 1200,
      height: 1600,
    });
    expect(contained.width).toBeCloseTo(400, 6);
    expect(contained.height).toBeCloseTo(1600 / 3, 6);
    expect(computeContainedScale(viewport, null)).toBe(1);
    expect(computeContainedScale(viewport, { width: 0, height: 10 })).toBe(1);
  });

  test('只看本题把扁题界放大到视口中央，倍率由题界宽度决定', () => {
    const contained = computeContainedSize(viewport, page);
    const focused = focusOnBoundingBox(flatBox, viewport, contained);
    // 扁框宽 55% 整页宽，横向先到 90% 视口，纵向还有余量。
    expect(focused.scale).toBeCloseTo((viewport.width * 0.9) / (flatBox.width * contained.width), 6);
    expect(focused.scale).toBeGreaterThan(1);
    expect(focused.scale).toBeLessThan(5);
    // 位图按原图像素解码，聚焦后本题已接近源像素 1:1 显示，不再放大低分辨率位图。
    const decodeScale = computeContainedScale(viewport, page);
    expect(
      flatBox.height * page.height * decodeScale * focused.scale,
    ).toBeCloseTo(flatBox.height * page.height * 0.55, 0);
  });
});

describe('静态接线与口径', () => {
  const detail = readSource('src/app/screens/ProblemDetailScreen.tsx');
  const viewer = readSource('src/app/screens/ImageViewerScreen.tsx');

  test('详情页默认裁切、可切整页，放大时带聚焦标记', () => {
    expect(detail).toContain("from '../../feature/image_viewer/detailImageCrop'");
    expect(detail).toContain('computeDetailImageCropLayout(');
    expect(detail).toContain('isShowingCroppedImage');
    expect(detail).toContain(': imageDisplayLayout');
    expect(detail).toContain('width: surfaceLayout.width');
    expect(detail).toContain('applicationStyles.detailCropImage');
    expect(detail).toContain('boxPosition.left');
    expect(detail).toContain('▣ 查看整页');
    expect(detail).toContain('◎ 只看本题');
    expect(detail).toContain('focusProblemOnOpen: true');
    expect(detail).toContain('applicationStyles.imageSurfaceFrame');
    // 换题时回到默认裁切视图，不把「查看整页」带到下一题。
    expect(detail).toContain('setShowEntireImage(false)');
    expect(detail).toContain('[problemIdentifier]');
  });

  test('查看器打开即聚焦本题，并按原图像素尺寸解码', () => {
    expect(readSource('src/app/navigationStack.ts')).toContain(
      'focusProblemOnOpen?: boolean',
    );
    expect(viewer).toContain('computeContainedScale(');
    expect(viewer).toContain('applicationStyles.imageViewerDecodedImage');
    expect(viewer).toContain('transform: [{ scale: decodeScale }]');
    expect(viewer).toContain('autoFocusedRef');
    expect(viewer).toContain('target.focusProblemOnOpen');
    expect(viewer).toContain('applyTransform(focusOnBoundingBox(');
    expect(viewer).toContain('复位可看整页');
    expect(readSource('src/app/styles.ts')).toContain('detailCropImage:');
    expect(readSource('src/app/styles.ts')).toContain('imageViewerDecodedImage:');
  });

  test('文档、预览与需求表写明裁切与解码口径', () => {
    const readme = readSource('README.md');
    const architecture = readSource('docs/architecture-design.md');
    expect(readme).toContain('detailImageCrop.ts');
    expect(readme).toContain('查看整页');
    expect(architecture).toContain('detailImageCrop.ts');
    expect(architecture).toContain('题图裁切');
    expect(architecture).toContain('详情页题图清晰度');
    expect(readSource('docs/ui-preview.html')).toContain('查看整页');
  });
});
