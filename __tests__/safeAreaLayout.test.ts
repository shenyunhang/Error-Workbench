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
    const fatalBranchIndex = rootSource.indexOf('if (fatal !== null)');
    const boundaryIndex = rootSource.indexOf('<StartupErrorBoundary');
    const providerIndex = rootSource.indexOf('<SafeAreaProvider');
    expect(fatalBranchIndex).toBeGreaterThanOrEqual(0);
    expect(boundaryIndex).toBeGreaterThanOrEqual(0);
    expect(providerIndex).toBeGreaterThan(boundaryIndex);
    expect(fatalBranchIndex).toBeLessThan(providerIndex);
  });

  test('诊断页用 react-native 自带状态栏高度兜底，不依赖第三方原生模块', () => {
    expect(fatalErrorSource).toContain('StatusBar.currentHeight');
    expect(fatalErrorSource).toContain('paddingTop: STATUS_BAR_TOP_INSET');
    expect(fatalErrorSource).not.toContain('react-native-safe-area-context');
  });
});
