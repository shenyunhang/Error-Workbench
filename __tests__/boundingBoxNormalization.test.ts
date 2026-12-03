import { normalizeCloudBoundingBox } from '../src/feature/artificial_intelligence/boundingBoxNormalization';

describe('云端题界坐标归一化', () => {
  it('0 到 1 的归一化坐标原样保留，轻微越界 clamp 到边缘', () => {
    expect(
      normalizeCloudBoundingBox({ x: 0.12, y: 0.3, width: 0.4, height: 0.1 }),
    ).toEqual({ x: 0.12, y: 0.3, width: 0.4, height: 0.1 });
    expect(
      normalizeCloudBoundingBox({ x: -0.2, y: 0.1, width: 1.8, height: 0.3 }),
    ).toEqual({ x: 0, y: 0.1, width: 1, height: 0.3 });
    expect(
      normalizeCloudBoundingBox({ x: 0.9, y: 0.9, width: 0.5, height: 0.5 }),
    ).toEqual({ x: 0.9, y: 0.9, width: 0.1, height: 0.1 });
  });

  it('百分比坐标按 100 换算', () => {
    expect(
      normalizeCloudBoundingBox({ x: 62, y: 57, width: 26, height: 15 }),
    ).toEqual({ x: 0.62, y: 0.57, width: 0.26, height: 0.15 });
  });

  it('0 到 1000 的整数网格按 1000 换算', () => {
    expect(
      normalizeCloudBoundingBox({ x: 620, y: 570, width: 260, height: 150 }),
    ).toEqual({ x: 0.62, y: 0.57, width: 0.26, height: 0.15 });
  });

  it('超过 1000 且有原图尺寸时按像素换算', () => {
    expect(
      normalizeCloudBoundingBox(
        { x: 1984, y: 1368, width: 832, height: 360 },
        { width: 3200, height: 2400 },
      ),
    ).toEqual({ x: 0.62, y: 0.57, width: 0.26, height: 0.15 });
  });

  it('超过 1000 但没有原图尺寸时丢弃框，而不是画到右下角', () => {
    expect(
      normalizeCloudBoundingBox({
        x: 1984,
        y: 1368,
        width: 832,
        height: 360,
      }),
    ).toBeNull();
  });

  it('字段缺失、非数值、零宽高都返回 null', () => {
    expect(normalizeCloudBoundingBox(null)).toBeNull();
    expect(normalizeCloudBoundingBox([0.1, 0.2, 0.3, 0.4])).toBeNull();
    expect(
      normalizeCloudBoundingBox({ x: 0.1, y: 0.2, width: '0.3', height: 0.4 }),
    ).toBeNull();
    expect(
      normalizeCloudBoundingBox({ x: 0.1, y: 0.2, width: 0, height: 0.4 }),
    ).toBeNull();
    expect(
      normalizeCloudBoundingBox({ x: 0.1, y: 0.2, width: Number.NaN, height: 0.4 }),
    ).toBeNull();
  });
});
