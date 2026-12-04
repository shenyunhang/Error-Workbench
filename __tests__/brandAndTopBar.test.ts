/// <reference types="node" />
/* 品牌资源与顶栏的回归：生成物与源码做静态断言。 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const REPOSITORY_ROOT = join(__dirname, '..');

function readSource(relativePath: string): string {
  return readFileSync(join(REPOSITORY_ROOT, relativePath), 'utf8');
}

const RING_COLOR = '#FF5A4A';
const SLIP_COLOR = '#FFF6E6';
const RETIRED_BADGE_COLOR = '#10B981';
const RETIRED_STAR_COLOR = '#FFD36E';

describe('品牌标记「圈中的小纸片」', () => {
  const svg = readSource('assets/brand/logo.svg');
  const launcherForeground = readSource(
    'android/app/src/main/res/drawable/ic_launcher_foreground.xml',
  );
  const notificationIcon = readSource(
    'android/app/src/main/res/drawable/ic_notification_review.xml',
  );

  test('SVG 与自适应图标前景用同一套颜色：纸片 + 红笔圈，不再有对勾徽章和星芒', () => {
    for (const source of [svg, launcherForeground]) {
      expect(source).toContain(RING_COLOR);
      expect(source).toContain(SLIP_COLOR);
      expect(source).not.toContain(RETIRED_BADGE_COLOR);
      expect(source).not.toContain(RETIRED_STAR_COLOR);
    }
  });

  test('红笔圈前后两半分开绘制：后半圈在纸片之前、前半圈在纸片之后', () => {
    const order = [...svg.matchAll(/fill="(#[0-9A-F]{6})"/g)].map(match => match[1]);
    const slipIndex = order.indexOf(SLIP_COLOR);
    expect(slipIndex).toBeGreaterThan(0);
    expect(order.slice(0, slipIndex)).toContain(RING_COLOR);
    expect(order.slice(slipIndex + 1)).toContain(RING_COLOR);
  });

  test('生成物都标明来源脚本，矢量路径都闭合', () => {
    for (const source of [svg, launcherForeground, notificationIcon]) {
      expect(source).toContain('scripts/generate_brand_assets.py');
    }
    const pathData = [...launcherForeground.matchAll(/android:pathData="([^"]+)"/g)].map(
      match => match[1],
    );
    expect(pathData.length).toBeGreaterThanOrEqual(6);
    expect(pathData.every(data => data.startsWith('M') && data.endsWith('Z'))).toBe(true);
  });

  test('通知栏小图标是单色剪影，脸用 evenOdd 镂空', () => {
    expect(notificationIcon).toContain('android:fillType="evenOdd"');
    const colors = new Set(
      [...notificationIcon.matchAll(/android:fillColor="([^"]+)"/g)].map(match => match[1]),
    );
    expect([...colors]).toEqual(['#FFFFFFFF']);
  });

  test('App 内 Logo 直接用生成的位图，与启动器图标同源', () => {
    expect(existsSync(join(REPOSITORY_ROOT, 'assets/brand/logo-192.png'))).toBe(true);
    const components = readSource('src/app/components.tsx');
    expect(components).toContain("require('../../assets/brand/logo-192.png')");
    expect(components).not.toContain('backgroundColor: BRAND_COLORS.mint');
  });
});

describe('顶栏：圆形菜单按钮 + 当前学生与学科', () => {
  const summaryBar = readSource('src/app/DimensionSummaryBar.tsx');
  const application = readSource('src/app/App.tsx');

  test('菜单按钮是圆形，图标是上长下短的两道横线，不再用卡片包裹', () => {
    expect(summaryBar).toContain('borderRadius: MENU_BUTTON_SIZE / 2');
    expect(summaryBar).toMatch(/width: 18, height: 2\.5/);
    expect(summaryBar).toMatch(/width: 11, height: 2\.5/);
    expect(summaryBar).not.toContain('<Card');
    expect(summaryBar).not.toContain('☰');
    expect(summaryBar).not.toContain('当前划分');
  });

  test('副标题显示学科与同步状态，同步状态与抽屉底部用同一个函数', () => {
    expect(summaryBar).toContain('describeDrawerSynchronization(hasPairedPeers, lastSyncedAt)');
    expect(application).toMatch(
      /<DimensionSummaryBar[\s\S]*?hasPairedPeers=\{realtimeSynchronization\.pairedPeers\.length > 0\}[\s\S]*?lastSyncedAt=\{realtimeSynchronization\.lastSyncedAt\}/,
    );
  });
});
