import {
  BOUNDING_BOX_NUDGE_STEP,
  formatBoundingBox,
  normalizeBoundingBox,
  nudgeBoundingBox,
  parseBoundingBoxFields,
} from '../src/feature/capture/boundingBox';

describe('normalizeBoundingBox', () => {
  it('把越界坐标夹回 0..1 并收缩越界宽高', () => {
    expect(
      normalizeBoundingBox({ x: -0.2, y: 0.9, width: 2, height: 0.5 }),
    ).toEqual({ x: 0, y: 0.9, width: 1, height: 0.1 });
  });

  it('NaN 与负宽高不会产出非法框', () => {
    const box = normalizeBoundingBox({
      x: Number.NaN,
      y: 1,
      width: -3,
      height: Number.POSITIVE_INFINITY,
    });
    expect(box.x).toBe(0);
    expect(box.y).toBe(0.99);
    expect(box.width).toBeGreaterThan(0);
    expect(box.height).toBeGreaterThan(0);
    expect(box.x + box.width).toBeLessThanOrEqual(1);
    expect(box.y + box.height).toBeLessThanOrEqual(1);
  });
});

describe('nudgeBoundingBox', () => {
  const base = { x: 0.1, y: 0.2, width: 0.4, height: 0.3 };

  it('右移 x 保持宽高不变', () => {
    const next = nudgeBoundingBox(base, 'x', BOUNDING_BOX_NUDGE_STEP);
    expect(next.x).toBeCloseTo(0.11);
    expect(next.width).toBeCloseTo(0.4);
  });

  it('移动到右边界时夹住位置而不是越界', () => {
    const next = nudgeBoundingBox(base, 'x', 10);
    expect(next.x).toBeCloseTo(0.6);
    expect(next.x + next.width).toBeCloseTo(1);
  });

  it('加宽时保持左上角并夹住剩余空间', () => {
    const next = nudgeBoundingBox(base, 'width', 10);
    expect(next.x).toBeCloseTo(0.1);
    expect(next.width).toBeCloseTo(0.9);
  });

  it('缩小到最小尺寸后不再变小', () => {
    const next = nudgeBoundingBox(base, 'height', -10);
    expect(next.height).toBe(0.01);
  });

  it('连续微调始终可渲染', () => {
    let box = base;
    for (let index = 0; index < 200; index += 1) {
      box = nudgeBoundingBox(box, index % 2 === 0 ? 'y' : 'height', 0.02);
      expect(box.y + box.height).toBeLessThanOrEqual(1.0000001);
    }
  });
});

describe('formatBoundingBox / parseBoundingBoxFields', () => {
  it('格式化保留两位小数', () => {
    expect(formatBoundingBox({ x: 0.1, y: 0.2, width: 0.4, height: 0.3 })).toBe(
      'x=0.10 · y=0.20 · width=0.40 · height=0.30',
    );
  });

  it('四个字段都可解析时返回归一化框', () => {
    expect(
      parseBoundingBoxFields({ x: '0.1', y: '0.2', width: '0.4', height: '0.3' })?.width,
    ).toBeCloseTo(0.4);
  });

  it('任一字段非法或宽高非正都拒绝', () => {
    expect(
      parseBoundingBoxFields({ x: '', y: '0.2', width: '0.4', height: '0.3' }),
    ).toBeNull();
    expect(
      parseBoundingBoxFields({ x: '0.1', y: '0.2', width: '0', height: '0.3' }),
    ).toBeNull();
  });
});
