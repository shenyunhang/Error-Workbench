import { computeThumbnailLayout } from '../src/feature/image_viewer/thumbnailCrop';
import {
  DOUBLE_TAP_ZOOM_SCALE,
  IDENTITY_TRANSFORM,
  MAXIMUM_ZOOM_SCALE,
  clampScale,
  clampTranslation,
  computeContainedSize,
  focusOnBoundingBox,
  toggleDoubleTapZoom,
  zoomAroundFocalPoint,
} from '../src/feature/image_viewer/zoomGeometry';

const viewport = { width: 400, height: 800 };

describe('原图查看器缩放几何', () => {
  it('缩放倍数夹在 1–5 倍之间，非法值回到 1 倍', () => {
    expect(clampScale(0.3)).toBe(1);
    expect(clampScale(9)).toBe(MAXIMUM_ZOOM_SCALE);
    expect(clampScale(Number.NaN)).toBe(1);
  });

  it('contain 模式按较短边适配视口', () => {
    expect(
      computeContainedSize(viewport, { width: 2000, height: 1000 }),
    ).toEqual({
      width: 400,
      height: 200,
    });
    expect(computeContainedSize(viewport, null)).toEqual(viewport);
  });

  it('以焦点为不动点缩放：焦点下的内容缩放前后落在同一视口位置', () => {
    const start = { scale: 1.5, translateX: 20, translateY: -10 };
    const focal = { x: 300, y: 200 };
    const next = zoomAroundFocalPoint(start, 3, focal, viewport);
    const center = { x: viewport.width / 2, y: viewport.height / 2 };
    // 视口点 p 对应的内容坐标 q = (p - c - t) / s，前后应一致。
    const before = (focal.x - center.x - start.translateX) / start.scale;
    const after = (focal.x - center.x - next.translateX) / next.scale;
    expect(after).toBeCloseTo(before);
    const beforeY = (focal.y - center.y - start.translateY) / start.scale;
    const afterY = (focal.y - center.y - next.translateY) / next.scale;
    expect(afterY).toBeCloseTo(beforeY);
  });

  it('平移不能把图片边缘拖进视口，比视口小的方向固定居中', () => {
    const contained = { width: 400, height: 200 };
    const clamped = clampTranslation(
      { scale: 2, translateX: 999, translateY: 999 },
      viewport,
      contained,
    );
    expect(clamped.translateX).toBe(200);
    expect(clamped.translateY).toBe(0);
  });

  it('双击未放大时放大到 2.5 倍，已放大时复位', () => {
    const contained = { width: 400, height: 800 };
    const zoomed = toggleDoubleTapZoom(
      IDENTITY_TRANSFORM,
      { x: 200, y: 400 },
      viewport,
      contained,
    );
    expect(zoomed.scale).toBe(DOUBLE_TAP_ZOOM_SCALE);
    expect(
      toggleDoubleTapZoom(zoomed, { x: 0, y: 0 }, viewport, contained),
    ).toEqual(IDENTITY_TRANSFORM);
  });

  it('「只看本题」让题界中心落在视口中心并占满约 90%', () => {
    const contained = { width: 400, height: 800 };
    const result = focusOnBoundingBox(
      { x: 0.25, y: 0.25, width: 0.5, height: 0.25 },
      viewport,
      contained,
    );
    expect(result.scale).toBeCloseTo(1.8);
    // 框中心 (0.5, 0.375) 相对图中心偏上 0.125 × 800 = 100px，放大后要往下移 180px。
    expect(result.translateX).toBeCloseTo(0);
    expect(result.translateY).toBeCloseTo(180);
  });

  it('题界无效时「只看本题」退回原始视图', () => {
    expect(
      focusOnBoundingBox(
        { x: 0, y: 0, width: 0, height: 0 },
        viewport,
        viewport,
      ),
    ).toEqual(IDENTITY_TRANSFORM);
  });
});

describe('列表缩略图题界裁切', () => {
  it('题界框完整放进窗口并居中', () => {
    const layout = computeThumbnailLayout(
      { width: 1000, height: 2000 },
      { x: 0.1, y: 0.5, width: 0.4, height: 0.1 },
      80,
      80,
    );
    // 题界 400×200 像素，按宽适配窗口 80 → 缩放 0.2。
    expect(layout.width).toBeCloseTo(200);
    expect(layout.height).toBeCloseTo(400);
    const boxCenterX = layout.left + (0.1 + 0.2) * layout.width;
    const boxCenterY = layout.top + (0.5 + 0.05) * layout.height;
    expect(boxCenterX).toBeCloseTo(40);
    expect(boxCenterY).toBeCloseTo(40);
  });

  it('没有题界时整张图按 cover 铺满窗口', () => {
    const layout = computeThumbnailLayout(
      { width: 1000, height: 500 },
      null,
      80,
      80,
    );
    expect(layout.height).toBeCloseTo(80);
    expect(layout.width).toBeCloseTo(160);
    expect(layout.left).toBeCloseTo(-40);
  });
});
