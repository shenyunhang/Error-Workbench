/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  FALLBACK_IMAGE_DISPLAY_HEIGHT,
  MAXIMUM_IMAGE_DISPLAY_HEIGHT,
  MINIMUM_IMAGE_DISPLAY_HEIGHT,
  computeImageDisplayHeight,
  computeImageDisplayLayout,
  resolveAttachmentImageSize,
} from '../src/feature/capture/imageDisplay';

function readSource(relativePath: string): string {
  return readFileSync(join(__dirname, '..', relativePath), 'utf8');
}

describe('照片与题界共用的等比布局', () => {
  it('常规比例下容器就是可用宽度按原图比例算出的高度', () => {
    expect(computeImageDisplayLayout(300, 1600, 1200)).toEqual({
      width: 300,
      height: 225,
    });
    expect(computeImageDisplayLayout(300, 1200, 1600)).toEqual({
      width: 300,
      height: 400,
    });
  });

  it('超过高度上限时宽度一起缩小，照片不被非等比拉伸', () => {
    const layout = computeImageDisplayLayout(300, 100, 1000);
    expect(layout.height).toBe(MAXIMUM_IMAGE_DISPLAY_HEIGHT);
    expect(layout.width).toBe(60);
    expect(layout.width / layout.height).toBeCloseTo(0.1, 5);
  });

  it('极扁照片宁可保留较小高度也不越出可用宽度', () => {
    const layout = computeImageDisplayLayout(300, 1000, 100);
    expect(layout).toEqual({ width: 300, height: 30 });
    expect(layout.width / layout.height).toBeCloseTo(10, 5);
  });

  it('缺少尺寸时给可点按的固定高度，不出现 0 高容器', () => {
    expect(computeImageDisplayLayout(300, null, null)).toEqual({
      width: 300,
      height: FALLBACK_IMAGE_DISPLAY_HEIGHT,
    });
    expect(computeImageDisplayLayout(0, 1600, 1200).height).toBe(
      FALLBACK_IMAGE_DISPLAY_HEIGHT,
    );
  });

  it('无题界卡片仍沿用只夹高度的旧口径', () => {
    expect(computeImageDisplayHeight(300, 1000, 100)).toBe(
      MINIMUM_IMAGE_DISPLAY_HEIGHT,
    );
    expect(computeImageDisplayHeight(300, 100, 1000)).toBe(
      MAXIMUM_IMAGE_DISPLAY_HEIGHT,
    );
  });
});

describe('入库尺寸优先于从文件读到的尺寸', () => {
  const measured = { width: 1600, height: 1200 };

  it('有入库尺寸时不被 EXIF 方向不同的 measured 覆盖', () => {
    expect(
      resolveAttachmentImageSize({ width: 1200, height: 1600 }, measured),
    ).toEqual({ width: 1200, height: 1600 });
  });

  it('旧附件或脏值回退到从文件读到的尺寸', () => {
    expect(resolveAttachmentImageSize(null, measured)).toEqual(measured);
    expect(
      resolveAttachmentImageSize({ width: 0, height: 1600 }, measured),
    ).toEqual(measured);
    expect(
      resolveAttachmentImageSize({ width: 1200, height: NaN }, null),
    ).toBeNull();
  });
});

describe('两屏坐标系接线', () => {
  const reviewSource = readSource('src/app/screens/CaptureReviewScreen.tsx');
  const detailSource = readSource('src/app/screens/ProblemDetailScreen.tsx');
  const pipelineSource = readSource('src/feature/capture/capturePipeline.ts');
  const repositorySource = readSource('src/data/database/repository.ts');
  const stylesSource = readSource('src/app/styles.ts');

  test('校对页与详情页都用同一套等比布局，容器同时给宽和高', () => {
    for (const source of [reviewSource, detailSource]) {
      expect(source).toContain("from '../../feature/capture/imageDisplay'");
      expect(source).toContain('computeImageDisplayLayout(');
      expect(source).toContain('applicationStyles.imageSurfaceFrame');
      expect(source).toContain('resizeMode="stretch"');
    }
    expect(reviewSource).toContain('width: displayLayout.width');
    expect(reviewSource).toContain('height: displayLayout.height');
    // 详情页默认用本题裁切布局，「查看整页」才回落到 imageDisplayLayout。
    expect(detailSource).toContain('width: surfaceLayout.width');
    expect(detailSource).toContain('height: surfaceLayout.height');
    expect(detailSource).toContain(': imageDisplayLayout');
    expect(reviewSource).toContain('computeImageDisplayLayout(');
    expect(reviewSource).toContain('onLayout={handleSurfaceLayout}');
    expect(reviewSource).toContain('surfaceSizeRef.current');
  });

  test('详情页优先用入库尺寸，读不到才回退 Image.getSize', () => {
    expect(detailSource).toContain('resolveAttachmentImageSize(');
    expect(detailSource).toContain('attachment.width');
    expect(detailSource).toContain('attachment.height');
    expect(detailSource).toContain('attachmentDimensions');
    expect(detailSource).toContain('Image.getSize(');
  });

  test('入库把 image picker 的尺寸写进附件表，重复录入时补齐旧行', () => {
    expect(pipelineSource).toContain('width: batch.asset.width');
    expect(pipelineSource).toContain('height: batch.asset.height');
    expect(repositorySource).toContain('attachment.width ?? null');
    expect(repositorySource).toContain('attachment.height ?? null');
    expect(repositorySource).toContain(
      'WHERE sha256 = ? AND width IS NULL AND height IS NULL',
    );
  });

  test('详情查询带出附件尺寸并写进附件记录', () => {
    expect(repositorySource).toContain('a.width, a.height');
    expect(repositorySource).toContain('width: row.width === null');
    expect(repositorySource).toContain('row.height === null');
    expect(repositorySource).toContain('width: number | null');
  });

  test('局域网同步与备份沿用同一份附件尺寸', () => {
    const transferSource = readSource(
      'src/feature/synchronization/attachmentTransfer.ts',
    );
    const protocolSource = readSource('src/feature/synchronization/protocol.ts');
    expect(transferSource).toContain('byte_length, width, height');
    expect(transferSource).toContain('descriptor.width ?? null');
    expect(transferSource).toContain('width: payload.width ?? null');
    expect(protocolSource).toContain('width?: number | null');
  });

  test('外层测量区只负责可用宽度，等比容器居中', () => {
    expect(stylesSource).toContain('imageSurfaceFrame:');
    expect(stylesSource).toContain("width: '100%', alignItems: 'center'");
  });
});
