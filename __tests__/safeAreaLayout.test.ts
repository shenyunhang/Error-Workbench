/// <reference types="node" />
/* 基础 tsconfig 只放开 jest 类型；本用例用 Node 的 fs/path 读源码做静态回归。 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const REPOSITORY_ROOT = join(__dirname, '..');

function readSource(relativePath: string): string {
  return readFileSync(join(REPOSITORY_ROOT, relativePath), 'utf8');
}

const applicationSource = readSource('src/app/App.tsx');
const rootSource = readSource('src/app/Root.tsx');
const fatalErrorSource = readSource('src/app/FatalErrorScreen.tsx');
const drawerSource = readSource('src/app/DimensionDrawer.tsx');
const packageManifest = JSON.parse(readSource('package.json')) as {
  dependencies?: Record<string, string>;
};

/**
 * Android 15+（本工程 targetSdk 36）强制 edge-to-edge：内容默认绘制到状态栏下面。
 * react-native 内置 SafeAreaView 在 Android 上只是普通 View，必须走
 * react-native-safe-area-context 的原生组件。这里锁住这条边界，防止改回去后
 * 品牌头再次被状态栏压住。
 */
describe('Android edge-to-edge 安全区布局', () => {
  test('依赖中保留 react-native-safe-area-context', () => {
    expect(
      packageManifest.dependencies?.['react-native-safe-area-context'],
    ).toBeDefined();
  });

  test('根容器使用原生安全区组件，而不是 react-native 内置 SafeAreaView', () => {
    expect(applicationSource).toContain(
      "import { SafeAreaView } from 'react-native-safe-area-context';",
    );
    const reactNativeImport = applicationSource.match(
      /import \{[\s\S]*?\} from 'react-native';/,
    );
    expect(reactNativeImport).not.toBeNull();
    expect(reactNativeImport?.[0]).not.toContain('SafeAreaView');
  });

  test('根容器显式处理四条边，状态栏图标配色跟随深浅色', () => {
    expect(applicationSource).toContain(
      "edges={['top', 'right', 'bottom', 'left']}",
    );
    expect(applicationSource).toContain(
      "barStyle={isDarkMode ? 'light-content' : 'dark-content'}",
    );
    expect(applicationSource).toContain('<StatusBar');
  });

  test('SafeAreaProvider 位于 ErrorBoundary 内，诊断分支不经过它', () => {
    const fatalBranchIndex = rootSource.indexOf('if (fatal !== null && fatal.isFatal)');
    const boundaryIndex = rootSource.indexOf('<StartupErrorBoundary');
    const providerIndex = rootSource.indexOf('<SafeAreaProvider');
    expect(fatalBranchIndex).toBeGreaterThanOrEqual(0);
    expect(boundaryIndex).toBeGreaterThanOrEqual(0);
    expect(providerIndex).toBeGreaterThan(boundaryIndex);
    expect(fatalBranchIndex).toBeLessThan(providerIndex);
    expect(rootSource).toContain('fatal.isFatal');
  });

  test('诊断页用 react-native 自带状态栏高度兜底，不依赖第三方原生模块', () => {
    expect(fatalErrorSource).toContain('StatusBar.currentHeight');
    expect(fatalErrorSource).toContain('paddingTop: STATUS_BAR_TOP_INSET');
    expect(fatalErrorSource).not.toContain('react-native-safe-area-context');
  });

  /**
   * 根容器的安全区是 padding，而绝对定位元素按父级的 padding box 定位，
   * `top: 0` 会盖住那块留白。抽屉是全工程唯一的全屏绝对定位覆盖层，
   * 必须自己把 inset 加回来，否则标题会顶到状态栏的时间上。
   */
  test('侧滑抽屉自己补回安全区，不靠根容器的 padding', () => {
    expect(drawerSource).toContain(
      "import { useSafeAreaInsets } from 'react-native-safe-area-context';",
    );
    expect(drawerSource).toContain('useSafeAreaInsets()');
    expect(drawerSource).toContain(
      'paddingTop: SPACING.large + safeAreaInsets.top',
    );
    expect(drawerSource).toContain(
      'paddingBottom: SPACING.medium + safeAreaInsets.bottom',
    );
    expect(drawerSource).toContain(
      'paddingLeft: SPACING.large + safeAreaInsets.left',
    );
  });

  test('抽屉面板不再用会被 paddingLeft 覆盖的 paddingHorizontal', () => {
    const panelStyle = drawerSource.match(
      /position: 'absolute',[\s\S]*?FLOATING_SHADOW/,
    );
    expect(panelStyle).not.toBeNull();
    expect(panelStyle?.[0]).not.toContain('paddingHorizontal');
  });
});
