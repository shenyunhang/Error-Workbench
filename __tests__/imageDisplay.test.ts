import {
  FALLBACK_IMAGE_DISPLAY_HEIGHT,
  MAXIMUM_IMAGE_DISPLAY_HEIGHT,
  MINIMUM_IMAGE_DISPLAY_HEIGHT,
  computeImageDisplayHeight,
} from '../src/feature/capture/imageDisplay';

describe('题界容器的显示高度', () => {
  it('按原图宽高比计算，图片与画框容器完全重合', () => {
    expect(computeImageDisplayHeight(300, 1600, 1200)).toBe(225);
    expect(computeImageDisplayHeight(300, 1200, 1600)).toBe(400);
  });

  it('缺少尺寸时退回固定高度，不出现 0 高容器', () => {
    expect(computeImageDisplayHeight(300, null, null)).toBe(
      FALLBACK_IMAGE_DISPLAY_HEIGHT,
    );
    expect(computeImageDisplayHeight(0, 1600, 1200)).toBe(
      FALLBACK_IMAGE_DISPLAY_HEIGHT,
    );
    expect(computeImageDisplayHeight(300, 0, 1200)).toBe(
      FALLBACK_IMAGE_DISPLAY_HEIGHT,
    );
  });

  it('极端宽高比被限制在可滚动范围内', () => {
    expect(computeImageDisplayHeight(300, 1000, 100)).toBe(
      MINIMUM_IMAGE_DISPLAY_HEIGHT,
    );
    expect(computeImageDisplayHeight(300, 100, 1000)).toBe(
      MAXIMUM_IMAGE_DISPLAY_HEIGHT,
    );
  });
});
