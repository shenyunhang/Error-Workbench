/// <reference types="node" />
/* 界面结构的回归：常量直接 import，JSX/样式接线用 Node fs 读源码做静态断言。 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DIMENSION_SUMMARY_TABS,
  TAB_DEFINITIONS,
} from '../src/app/navigationStructure';
import { applicationStyles } from '../src/app/styles';
import {
  buildDashboard,
  type DashboardAttemptRow,
} from '../src/feature/statistics/dashboard';
import { describeDashboardOverview } from '../src/feature/statistics/dashboardOverview';

const REPOSITORY_ROOT = join(__dirname, '..');

function readSource(relativePath: string): string {
  return readFileSync(join(REPOSITORY_ROOT, relativePath), 'utf8');
}

const applicationSource = readSource('src/app/App.tsx');
const homeSource = readSource('src/app/screens/HomeScreen.tsx');
const statisticsSectionsSource = readSource(
  'src/app/screens/HomeStatisticsSections.tsx',
);

const NOW = new Date('2026-12-04T12:00:00').getTime();

function buildRow(
  overrides: Partial<DashboardAttemptRow> = {},
): DashboardAttemptRow {
  return {
    problemIdentifier: 'problem-1',
    isCorrect: true,
    answeredAt: NOW,
    knowledgePoints: ['方程'],
    difficulty: 2,
    ...overrides,
  };
}

describe('统计并入首页后的导航结构', () => {
  test('底部导航固定四项，顺序与文案不含独立统计 tab', () => {
    expect(TAB_DEFINITIONS.map(definition => definition.key)).toEqual([
      'home',
      'library',
      'review',
      'settings',
    ]);
    expect(TAB_DEFINITIONS.map(definition => definition.label)).toEqual([
      '首页',
      '错题库',
      '复习',
      '设置',
    ]);
    expect(TAB_DEFINITIONS.some(definition => definition.label === '统计')).toBe(
      false,
    );
  });

  test('只读「当前划分」摘要只挂在三个主 tab，且都是底部导航项', () => {
    expect(DIMENSION_SUMMARY_TABS).toEqual(['home', 'library', 'review']);
    const navigationKeys = TAB_DEFINITIONS.map(definition => definition.key);
    expect(
      DIMENSION_SUMMARY_TABS.every(key => navigationKeys.includes(key)),
    ).toBe(true);
  });

  test('App 不再渲染独立统计页，独立页面文件已删除', () => {
    expect(applicationSource).not.toContain('StatisticsScreen');
    expect(applicationSource).not.toContain("case 'statistics':");
    expect(
      existsSync(join(REPOSITORY_ROOT, 'src/app/screens/StatisticsScreen.tsx')),
    ).toBe(false);
  });
});

describe('首页录入入口', () => {
  test('只有一个「录入错题」按钮，直接打开录入页', () => {
    expect(homeSource).toContain('label="录入错题"');
    expect(homeSource).toContain('onPress={onOpenCapture}');
    expect(homeSource.match(/<ActionButton/g)).toHaveLength(1);
    expect(homeSource).toContain('onOpenCapture: () => void;');
  });

  test('拍照 / 选照片 / 手动录入三个分开的入口与 2:1 主行都已合并删除', () => {
    for (const fragment of [
      '拍照录入',
      '选照片',
      '手动录入',
      'trailingAccessory',
      'captureActionRow',
      "onOpenCapture('",
    ]) {
      expect(homeSource).not.toContain(fragment);
    }
    const styleKeys = Object.keys(applicationStyles);
    for (const removed of [
      'captureActionRow',
      'captureActionPrimary',
      'captureActionSecondary',
      'capturePhotoAccessory',
      'buttonTrailingAccessory',
    ]) {
      expect(styleKeys).not.toContain(removed);
    }
    expect(readSource('src/app/components.tsx')).not.toContain('trailingAccessory');
  });

  test('识别范围与识别进度已搬到录入页，首页不再出现', () => {
    for (const fragment of [
      '识别范围',
      'captureScope',
      '<ProgressBar',
      'isCapturing',
      'capturePhase',
      '取消识别',
      'readCaptureTimeoutSeconds',
    ]) {
      expect(homeSource).not.toContain(fragment);
    }
  });

  test('整个快捷录入区与快速入库都已移除，不留 UI 入口与编排分支', () => {
    expect(homeSource).not.toContain('QuickAction');
    expect(homeSource).not.toContain('快捷录入');
    expect(homeSource).not.toContain('快速入库');
    expect(homeSource).not.toContain('其它录入方式');
    expect(homeSource).not.toContain('skipReview');
    expect(applicationSource).not.toContain('captureAndStoreAllProblems');
    expect(applicationSource).not.toContain("'quick'");
  });
});

describe('首页统计区的紧凑总览', () => {
  test('数据未加载时给读取中提示', () => {
    expect(describeDashboardOverview(null)).toBe('正在读取本机复习记录…');
  });

  test('空复习记录给零值文字而不是第二套四格卡', () => {
    const summary = buildDashboard([], NOW);
    expect(describeDashboardOverview(summary)).toBe(
      '累计作答 0 次 · 答对 0 次 · 正确率 0% · 涉及 0 道题',
    );
    expect(statisticsSectionsSource).not.toContain('<StatCard');
  });

  test('有复习记录时把四项数字压进一行', () => {
    const summary = buildDashboard(
      [
        buildRow(),
        buildRow({ problemIdentifier: 'problem-2', isCorrect: false }),
        buildRow({ problemIdentifier: 'problem-2' }),
        buildRow({ problemIdentifier: 'problem-3', isCorrect: false }),
      ],
      NOW,
    );
    expect(describeDashboardOverview(summary)).toBe(
      '累计作答 4 次 · 答对 2 次 · 正确率 50% · 涉及 3 道题',
    );
  });

  test('统计与导出全部平铺进首页，并沿用首页的当前划分', () => {
    expect(homeSource).toContain('<HomeStatisticsSections');
    expect(statisticsSectionsSource).toContain('matchesDimensionSelection(');
    expect(statisticsSectionsSource).toContain('exportProblemsAsMarkdown({');
    expect(statisticsSectionsSource).toContain('cloudClient.summarizeWeakPoints');
    expect(statisticsSectionsSource).not.toContain('<ScrollView');
  });
});
