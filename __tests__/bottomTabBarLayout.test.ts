/// <reference types="node" />
/* 基础 tsconfig 只放开 jest 类型；本用例用 Node 的 fs/path 读源码做静态回归。 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const REPOSITORY_ROOT = join(__dirname, '..');

function readSource(relativePath: string): string {
  return readFileSync(join(REPOSITORY_ROOT, relativePath), 'utf8');
}

const themeSource = readSource('src/app/theme.ts');
const stylesSource = readSource('src/app/styles.ts');
const applicationSource = readSource('src/app/App.tsx');

/**
 * 底部导航栏是 flex 撑高的，系统字体放大后实测可到 183px；
 * 如果滚动页的底部内边距写死成小常数，滚到底时最后一块内容会永远压在
 * 导航栏下面（实测「设置 → AI 设置」的「保存模型配置」「复制配置到剪贴板」
 * 「从剪贴板导入配置」三个按钮完全点不到）。这里锁住「导航栏定高 + 内边距不小于它」。
 */
describe('底部导航栏与滚动内容的下沿间距', () => {
  test('导航栏高度以常量形式集中定义，供内边距复用', () => {
    expect(themeSource).toMatch(/export const BOTTOM_TAB_BAR_HEIGHT {0,4}=\s*\d+/);
  });

  test('导航栏按常量定高，不再被子项与字体缩放撑开', () => {
    const tabBarBlock = stylesSource.match(/tabBar: {1,4}\{[\s\S]*?\n {2}\},/);
    expect(tabBarBlock).not.toBeNull();
    expect(tabBarBlock?.[0]).toContain('height: BOTTOM_TAB_BAR_HEIGHT');
  });

  test('滚动内容底部内边距不小于导航栏高度，滚到底能露出最后一块', () => {
    const contentBlock = stylesSource.match(/content: {1,4}\{[\s\S]*?\n {2}\},/);
    expect(contentBlock).not.toBeNull();
    const paddingBottom = contentBlock?.[0].match(/paddingBottom:\s*([^,\n]+)/);
    expect(paddingBottom?.[1]).toBeDefined();
    expect(paddingBottom?.[1]).toBe('BOTTOM_TAB_BAR_HEIGHT + SPACING.large');
  });

  test('导航栏文字不参与字体缩放，避免定高后文字被裁切', () => {
    expect(applicationSource).toContain('allowFontScaling={false}');
  });
});
