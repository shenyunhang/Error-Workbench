/// <reference types="node" />
/* 录入页圆形返回按钮与居中页头的静态回归。 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const REPOSITORY_ROOT = join(__dirname, '..');

function readSource(relativePath: string): string {
  return readFileSync(join(REPOSITORY_ROOT, relativePath), 'utf8');
}

const componentSource = readSource('src/app/components.tsx');
const stylesSource = readSource('src/app/styles.ts');
const captureSource = readSource('src/app/screens/CaptureScreen.tsx');
const previewSource = readSource('docs/ui-preview.html');
const navigationSource = readSource('src/app/navigationStack.ts');
const settingsCategorySource = readSource(
  'src/app/screens/settings/SettingsCategoryScreen.tsx',
);

describe('左上角圆形返回按钮', () => {
  test('组件用浅底细箭头，不铺满整行，也不显示文案', () => {
    expect(componentSource).toContain('export function CircularBackButton(');
    expect(componentSource).toContain('applicationStyles.circularBackButton');
    expect(componentSource).toContain('applicationStyles.circularBackArrow');
    expect(componentSource).toContain('backgroundColor: palette.surface');
    expect(componentSource).toContain('borderColor: palette.border');
    expect(componentSource).toContain('color: palette.text');
  });

  test('按压反馈与其它按钮一致，文案只用于无障碍标签', () => {
    expect(componentSource).toContain('const { scale, handlePressIn, handlePressOut } = usePressScale();');
    const circularBody = componentSource.slice(
      componentSource.indexOf('export function CircularBackButton('),
      componentSource.indexOf('interface TextFieldProps {'),
    );
    expect(circularBody).toContain('accessibilityLabel={label}');
    expect(circularBody).toContain('accessibilityRole="button"');
    expect(circularBody).toContain('onPressIn={handlePressIn}');
    expect(circularBody).toContain('onPressOut={handlePressOut}');
    expect(circularBody).toContain('‹');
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

describe('录入错题页头部改为圆形按钮风格', () => {
  test('页头用圆形返回按钮，不再用整行描边按钮与品牌竖条页头', () => {
    expect(captureSource).toContain('<CircularBackButton');
    expect(captureSource).toContain('applicationStyles.circularHeaderGroup');
    expect(captureSource).toContain('applicationStyles.circularHeaderRow');
    expect(captureSource).toContain('applicationStyles.circularHeaderTitle');
    expect(captureSource).toContain('applicationStyles.circularHeaderSpacer');
    expect(captureSource).not.toContain('<PageHeader');
    expect(captureSource).not.toContain('tone="secondary"');
  });

  test('返回仍接原来的 onBack，文案由 backLabel 生成', () => {
    expect(captureSource).toContain('onPress={onBack}');
    expect(captureSource).toContain('backLabel');
    expect(navigationSource).toContain("return '返回首页';");
    expect(settingsCategorySource).toContain('label={backLabel}');
  });

  test('标题与副标题居中，识别中取消提示不丢失', () => {
    expect(captureSource).toContain('录入错题');
    expect(captureSource).toContain('applicationStyles.circularHeaderSubtitle');
    expect(captureSource).toContain('录入到：');
    expect(captureSource).toContain('点左上角返回将取消识别');
    expect(captureSource).toContain('${backLabel}（取消识别）');
    expect(captureSource).toContain('onCancelCapture');
  });

  test('静态预览同步圆形头部与取消提示', () => {
    expect(previewSource).toContain('.circular-header');
    expect(previewSource).toContain('<div class="circular-back">‹</div>');
    expect(previewSource).toContain('<div class="circular-title">录入错题</div>');
    expect(previewSource).not.toContain(
      '<div class="btn outline">返回首页（取消识别）</div>',
    );
    expect(previewSource).toContain('点左上角返回将取消识别');
  });
});
