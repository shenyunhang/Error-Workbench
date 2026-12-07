/// <reference types="node" />
/* 设置分类入口的完整性 + 静态接线：主页只列入口，每类内容都在自己的二级页里。 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  SETTINGS_ENTRIES,
  describeSettingsEntryTitle,
  isSettingsCategoryKey,
} from '../src/app/settingsCategories';
import {
  describeBackTargetLabel,
  hasVisibleOverlay,
  openRoute,
  resolveHighlightedTab,
  type NavigationState,
  type NavigationRoute,
} from '../src/app/navigationStack';

const REPOSITORY_ROOT = join(__dirname, '..');
function readSource(relativePath: string): string {
  return readFileSync(join(REPOSITORY_ROOT, relativePath), 'utf8');
}

const atSettingsTab: NavigationState = { tab: 'settings', stack: [] };
const CATEGORY_KEYS = SETTINGS_ENTRIES.map(entry => entry.key).filter(
  isSettingsCategoryKey,
);

describe('设置分类定义', () => {
  test('入口键不重复，每项都有标题、说明与图标', () => {
    expect(new Set(SETTINGS_ENTRIES.map(entry => entry.key)).size).toBe(
      SETTINGS_ENTRIES.length,
    );
    for (const entry of SETTINGS_ENTRIES) {
      expect(entry.title.length).toBeGreaterThan(0);
      expect(entry.description.length).toBeGreaterThan(0);
      expect(entry.icon.length).toBeGreaterThan(0);
    }
  });

  test('五个分类进二级页，学科与学生、局域网同步走已有页面', () => {
    expect(CATEGORY_KEYS).toHaveLength(5);
    expect(isSettingsCategoryKey('dimensions')).toBe(false);
    expect(isSettingsCategoryKey('synchronization')).toBe(false);
    for (const key of CATEGORY_KEYS) {
      expect(isSettingsCategoryKey(key)).toBe(true);
      expect(describeSettingsEntryTitle(key)).toBe(
        SETTINGS_ENTRIES.find(entry => entry.key === key)?.title,
      );
    }
  });
});

describe('每个分类都有自己的二级页', () => {
  const shellSource = readSource(
    'src/app/screens/settings/SettingsCategoryScreen.tsx',
  );
  const homeSource = readSource('src/app/screens/SettingsScreen.tsx');
  const applicationSource = readSource('src/app/App.tsx');

  test('五个分类在二级页外壳里都有分发分支且各有独立组件', () => {
    for (const key of CATEGORY_KEYS) {
      expect(shellSource).toContain(`case '${key}':`);
    }
    expect(
      readdirSync(join(REPOSITORY_ROOT, 'src/app/screens/settings')).filter(
        name => name.endsWith('Settings.tsx'),
      ),
    ).toHaveLength(CATEGORY_KEYS.length);
  });

  test('主页只渲染入口，不再平铺表单、开关、卡片与区块标题', () => {
    expect(homeSource).toContain('SETTINGS_ENTRIES.map');
    for (const componentName of [
      'TextField',
      'ToggleRow',
      'SectionTitle',
      'ActionButton',
      'StatusLine',
    ]) {
      expect(homeSource).not.toContain(`<${componentName}`);
    }
  });

  test('主页把两个已有页与分类入口分开派发', () => {
    expect(homeSource).toContain('onOpenDimensionManagement()');
    expect(homeSource).toContain('onOpenSynchronization()');
    expect(homeSource).toContain('onOpenCategory(entry.key)');
  });

  test('二级页外壳统一放返回按钮与页头，App 按分类渲染它', () => {
    expect(shellSource).toContain('<CircularPageHeader');
    expect(shellSource).toContain('backLabel={backLabel}');
    expect(shellSource).toContain('onBack={onBack}');
    expect(shellSource).toContain('title={definition?.title');
    expect(applicationSource).toContain("route.kind === 'settings-category'");
    expect(applicationSource).toContain('category={route.category}');
    expect(applicationSource).toContain('onOpenCategory={handleOpenSettingsCategory}');
  });

  test('引导完成与录入页跳设置都直达 AI 设置分类', () => {
    expect(
      applicationSource.match(/category: 'ai-settings'/g),
    ).toHaveLength(2);
  });
});

describe('设置分类页在导航栈里的行为', () => {
  const route: NavigationRoute = {
    kind: 'settings-category',
    category: 'github-updates',
  };

  test('不盖住底部导航，底部仍高亮设置', () => {
    const state = openRoute(atSettingsTab, route);
    expect(hasVisibleOverlay(state)).toBe(false);
    expect(resolveHighlightedTab(state)).toBe('settings');
  });

  test('返回按钮文案按分类标题生成', () => {
    expect(describeBackTargetLabel(openRoute(atSettingsTab, route))).toBe(
      '返回设置',
    );
    expect(
      describeBackTargetLabel(
        openRoute(openRoute(atSettingsTab, route), {
          kind: 'settings-category',
          category: 'ai-settings',
        }),
      ),
    ).toBe('返回GitHub 自更新');
  });
});

describe('AI 设置合并', () => {
  const definitionsSource = readSource('src/app/settingsCategories.ts');
  const aiSettingsSource = readSource(
    'src/app/screens/settings/AiSettings.tsx',
  );
  const shellSource = readSource(
    'src/app/screens/settings/SettingsCategoryScreen.tsx',
  );

  test('主页只留一个 AI 设置入口，不再有识别设置分类', () => {
    expect(CATEGORY_KEYS).toContain('ai-settings');
    expect(CATEGORY_KEYS).not.toContain('recognition');
    expect(
      SETTINGS_ENTRIES.find(entry => entry.key === 'ai-settings')?.title,
    ).toBe('AI 设置');
    expect(definitionsSource).not.toContain('识别设置');
  });

  test('模型配置、去手写与识别超时都在同一页里', () => {
    expect(aiSettingsSource).toContain('<CloudModelConfigurationSection');
    expect(aiSettingsSource).toContain('<RecognitionEffectSection');
    expect(aiSettingsSource).toContain('<HandwritingRemovalSettingsCard');
    expect(aiSettingsSource).toContain('CAPTURE_TIMEOUT_SECONDS_OPTIONS');
    expect(aiSettingsSource).toContain('testConfiguredCloudModel');
    expect(shellSource).toContain("case 'ai-settings':");
    expect(shellSource).toContain('<AiSettings');
    expect(shellSource).not.toContain('RecognitionSettings');
  });
});
