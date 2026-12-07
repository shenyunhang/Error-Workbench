/// <reference types="node" />
/* 所有二级页的圆形返回按钮与居中页头的静态回归。 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const REPOSITORY_ROOT = join(__dirname, '..');

function readSource(relativePath: string): string {
  return readFileSync(join(REPOSITORY_ROOT, relativePath), 'utf8');
}

const componentSource = readSource('src/app/components.tsx');
const stylesSource = readSource('src/app/styles.ts');
const captureSource = readSource('src/app/screens/CaptureScreen.tsx');
const reviewSource = readSource('src/app/screens/CaptureReviewScreen.tsx');
const imageViewerSource = readSource('src/app/screens/ImageViewerScreen.tsx');
const applicationSource = readSource('src/app/App.tsx');
const previewSource = readSource('docs/ui-preview.html');
const navigationSource = readSource('src/app/navigationStack.ts');

const SECONDARY_SCREENS = [
  'src/app/screens/AiChatScreen.tsx',
  'src/app/screens/CaptureScreen.tsx',
  'src/app/screens/CaptureReviewScreen.tsx',
  'src/app/screens/DimensionManagementScreen.tsx',
  'src/app/screens/DimensionProfileEditorScreen.tsx',
  'src/app/screens/PrintComposerScreen.tsx',
  'src/app/screens/ProblemDetailScreen.tsx',
  'src/app/screens/settings/SettingsCategoryScreen.tsx',
  'src/app/screens/SynchronizationScreen.tsx',
] as const;

describe('左上角圆形返回按钮', () => {
  test('组件用浅底细箭头，不铺满整行，也不显示文案', () => {
    expect(componentSource).toContain('export function CircularBackButton(');
    expect(componentSource).toContain('applicationStyles.circularBackButton');
    expect(componentSource).toContain('applicationStyles.circularBackArrow');
    expect(componentSource).toContain('backgroundColor: palette.surface');
    expect(componentSource).toContain('borderColor: palette.border');
    expect(componentSource).toContain('arrowColor: palette.text');
  });

  test('按压反馈与其它按钮一致，文案只用于无障碍标签', () => {
    const circularBody = componentSource.slice(
      componentSource.indexOf('export function CircularBackButton('),
      componentSource.indexOf('interface CircularPageHeaderProps {'),
    );
    expect(circularBody).toContain('usePressScale()');
    expect(circularBody).toContain('accessibilityLabel={label}');
    expect(circularBody).toContain('accessibilityRole="button"');
    expect(circularBody).toContain('onPressIn={handlePressIn}');
    expect(circularBody).toContain('onPressOut={handlePressOut}');
    expect(circularBody).toContain('‹');
    expect(circularBody).not.toContain('applicationStyles.buttonText');
  });

  test('全屏深色页面用白色圆底深箭头', () => {
    expect(componentSource).toContain("tone?: 'surface' | 'light'");
    expect(componentSource).toContain('BRAND_COLORS.white');
    expect(componentSource).toContain('BRAND_COLORS.ink');
    expect(imageViewerSource).toContain('<CircularBackButton');
    expect(imageViewerSource).toContain('tone="light"');
    expect(imageViewerSource).toContain('label={backLabel}');
    expect(imageViewerSource).not.toContain('‹ ${backLabel}');
    expect(stylesSource).not.toContain('imageViewerToolbarButton');
  });

  test('圆形尺寸与右侧等宽占位保证标题真正居中', () => {
    expect(stylesSource).toContain('circularBackButton: {');
    expect(stylesSource).toContain('width: 44');
    expect(stylesSource).toContain('borderRadius: RADIUS.pill');
    expect(stylesSource).toContain('circularHeaderSpacer: { width: 44, height: 44 }');
    expect(stylesSource).toContain("textAlign: 'center'");
    expect(stylesSource).toContain('circularHeaderRow: {');
  });
});

describe('统一页头组件', () => {
  test('组件封装圆形按钮、居中标题与可选居中副标题', () => {
    expect(componentSource).toContain('export function CircularPageHeader(');
    const headerBody = componentSource.slice(
      componentSource.indexOf('export function CircularPageHeader('),
      componentSource.indexOf('interface TextFieldProps {'),
    );
    expect(headerBody).toContain('<CircularBackButton');
    expect(headerBody).toContain('applicationStyles.circularHeaderGroup');
    expect(headerBody).toContain('applicationStyles.circularHeaderRow');
    expect(headerBody).toContain('applicationStyles.circularHeaderTitle');
    expect(headerBody).toContain('applicationStyles.circularHeaderSpacer');
    expect(headerBody).toContain('applicationStyles.circularHeaderSubtitle');
    expect(headerBody).toContain('subtitle !== undefined');
  });

  test('九个二级页都改用同一页头，不再用整行返回按钮与品牌竖条页头', () => {
    for (const path of SECONDARY_SCREENS) {
      const source = readSource(path);
      expect(source).toContain('<CircularPageHeader');
      expect(source).toContain('backLabel={');
      expect(source).toContain('onBack={onBack}');
      expect(source).toContain('isDarkMode={isDarkMode}');
      expect(source).not.toContain('<PageHeader');
      expect(source).not.toContain('label={backLabel}');
    }
  });

  test('校对页的返回按钮与底部取消录入都接 goBack', () => {
    expect(reviewSource).toContain('取消录入');
    expect(reviewSource).toContain('onCancel');
    expect(applicationSource).toContain('backLabel={backLabel}');
    expect(applicationSource).toContain('onBack={goBack}');
    expect(applicationSource).toContain('onCancel={goBack}');
  });

  test('返回文案仍由导航栈按来处生成，只作无障碍标签', () => {
    expect(navigationSource).toContain("return '返回首页';");
    expect(navigationSource).toContain('describeBackTargetLabel(');
    for (const path of SECONDARY_SCREENS) {
      expect(readSource(path)).not.toContain('label="返回');
    }
  });

  test('主 tab 页仍用原来的品牌竖条页头', () => {
    for (const path of [
      'src/app/screens/LibraryScreen.tsx',
      'src/app/screens/ReviewScreen.tsx',
      'src/app/screens/SettingsScreen.tsx',
    ]) {
      expect(readSource(path)).toContain('<PageHeader');
    }
  });
});

describe('录入错题页与静态预览', () => {
  test('识别中取消提示不丢失', () => {
    expect(captureSource).toContain('录入错题');
    expect(captureSource).toContain('录入到：');
    expect(captureSource).toContain('点左上角返回将取消识别');
    expect(captureSource).toContain('${backLabel}（取消识别）');
    expect(captureSource).toContain('onCancelCapture');
  });

  test('静态预览的二级页全部换成圆形头部', () => {
    expect(previewSource).toContain('.circular-header');
    expect(
      previewSource.match(/<div class="circular-back">‹<\/div>/g),
    ).toHaveLength(9);
    expect(previewSource).toContain('<div class="circular-title">录入错题</div>');
    expect(previewSource).not.toContain('<div class="btn outline">返回');
    expect(previewSource).toContain('点左上角返回将取消识别');
  });
});
