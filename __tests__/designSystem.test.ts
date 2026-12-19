import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BRAND_COLORS,
  CARD_SHADOW,
  DARK_PALETTE,
  DRAWER_COLORS,
  FONT_SIZE,
  LIGHT_PALETTE,
  RADIUS,
  SPACING,
  resolvePalette,
  type ApplicationPalette,
} from '../src/app/theme';

const PALETTE_KEYS: Array<keyof ApplicationPalette> = [
  'background',
  'surface',
  'surfaceAlt',
  'border',
  'borderStrong',
  'text',
  'textSubtle',
  'mutedText',
  'inputBackground',
  'primary',
  'primaryStrong',
  'primarySoft',
  'secondary',
  'secondarySoft',
  'danger',
  'dangerSoft',
  'warning',
  'warningSoft',
  'info',
  'infoSoft',
  'overlay',
  'onPrimary',
  'shadowColor',
];

function relativeLuminance(hexColor: string): number {
  const value = hexColor.replace('#', '');
  const channels = [0, 2, 4].map(offset =>
    parseInt(value.slice(offset, offset + 2), 16) / 255,
  );
  const linear = channels.map(channel =>
    channel <= 0.04045
      ? channel / 12.92
      : Math.pow((channel + 0.055) / 1.055, 2.4),
  );
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrastRatio(first: string, second: string): number {
  const firstLuminance = relativeLuminance(first);
  const secondLuminance = relativeLuminance(second);
  return (
    (Math.max(firstLuminance, secondLuminance) + 0.05) /
    (Math.min(firstLuminance, secondLuminance) + 0.05)
  );
}

const SEMANTIC_PAIRS: Array<[string, string]> = [
  ['primary', 'primarySoft'],
  ['secondary', 'secondarySoft'],
  ['danger', 'dangerSoft'],
  ['warning', 'warningSoft'],
  ['info', 'infoSoft'],
];

describe('设计系统令牌', () => {
  it('品牌主色与图形色固定，语义前景色比图形色更深', () => {
    expect(BRAND_COLORS.violet).toBe('#6C4CF1');
    expect(BRAND_COLORS.violetDeep).toBe('#5533D8');
    expect(BRAND_COLORS.mint).toBe('#10B981');
    expect(LIGHT_PALETTE.primary).toBe(BRAND_COLORS.violet);
    // 亮绿只用于 Logo 等图形；浅底上的文字用更深的绿，否则小字不可读。
    expect(LIGHT_PALETTE.secondary).not.toBe(BRAND_COLORS.mint);
    expect(LIGHT_PALETTE.secondarySoft).toBe(BRAND_COLORS.mintSoft);
  });

  it('浅色与深色两套 palette 字段完整且都有值', () => {
    for (const palette of [LIGHT_PALETTE, DARK_PALETTE]) {
      for (const key of PALETTE_KEYS) {
        const value = palette[key];
        expect(typeof value).toBe('string');
        expect(value.length).toBeGreaterThan(0);
      }
    }
  });

  it('resolvePalette 返回同一份常量，且两套主题确实不同', () => {
    expect(resolvePalette(false)).toBe(LIGHT_PALETTE);
    expect(resolvePalette(true)).toBe(DARK_PALETTE);
    expect(DARK_PALETTE.background).not.toBe(LIGHT_PALETTE.background);
    expect(DARK_PALETTE.surface).not.toBe(LIGHT_PALETTE.surface);
    expect(DARK_PALETTE.primary).not.toBe(LIGHT_PALETTE.primary);
  });

  it('每种语义色都配有独立浅底，不会用前景色当卡片背景', () => {
    const pairs: Array<[string, string]> = [
      [LIGHT_PALETTE.primary, LIGHT_PALETTE.primarySoft],
      [LIGHT_PALETTE.secondary, LIGHT_PALETTE.secondarySoft],
      [LIGHT_PALETTE.danger, LIGHT_PALETTE.dangerSoft],
      [LIGHT_PALETTE.warning, LIGHT_PALETTE.warningSoft],
      [LIGHT_PALETTE.info, LIGHT_PALETTE.infoSoft],
    ];
    for (const [foreground, background] of pairs) {
      expect(background).not.toBe(foreground);
      expect(background.startsWith('#')).toBe(true);
    }
  });

  it('间距、圆角、字号单调递增，阴影保留 Android elevation', () => {
    expect(SPACING.tiny).toBeLessThan(SPACING.small);
    expect(SPACING.small).toBeLessThan(SPACING.medium);
    expect(SPACING.medium).toBeLessThan(SPACING.large);
    expect(SPACING.large).toBeLessThan(SPACING.extraLarge);
    expect(SPACING.extraLarge).toBeLessThan(SPACING.section);

    expect(RADIUS.small).toBeLessThan(RADIUS.medium);
    expect(RADIUS.medium).toBeLessThan(RADIUS.large);
    expect(RADIUS.large).toBeLessThan(RADIUS.extraLarge);

    expect(FONT_SIZE.caption).toBeLessThan(FONT_SIZE.note);
    expect(FONT_SIZE.note).toBeLessThan(FONT_SIZE.body);
    expect(FONT_SIZE.body).toBeLessThan(FONT_SIZE.label);
    expect(FONT_SIZE.label).toBeLessThan(FONT_SIZE.section);
    expect(FONT_SIZE.section).toBeLessThan(FONT_SIZE.title);
    expect(FONT_SIZE.title).toBeLessThan(FONT_SIZE.headline);
    expect(FONT_SIZE.headline).toBeLessThan(FONT_SIZE.metric);

    expect(CARD_SHADOW.elevation).toBeGreaterThan(0);
    expect(CARD_SHADOW.shadowOpacity).toBeGreaterThan(0);
  });

  it('两套主题的语义文字、正文与主按钮文字都达到 WCAG AA 4.5:1', () => {
    for (const palette of [LIGHT_PALETTE, DARK_PALETTE]) {
      const values = palette as unknown as Record<string, string>;
      for (const [foregroundKey, backgroundKey] of SEMANTIC_PAIRS) {
        expect(
          contrastRatio(values[foregroundKey], values[backgroundKey]),
        ).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrastRatio(palette.text, palette.surface)).toBeGreaterThanOrEqual(
        4.5,
      );
      expect(
        contrastRatio(palette.mutedText, palette.surface),
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(palette.onPrimary, palette.primary),
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('深色抽屉的正文、弱化文字、状态点与选中行文字都达到 WCAG AA 4.5:1', () => {
    const onBackground: Array<[string, string]> = [
      [DRAWER_COLORS.text, DRAWER_COLORS.background],
      [DRAWER_COLORS.textSubtle, DRAWER_COLORS.background],
      [DRAWER_COLORS.muted, DRAWER_COLORS.background],
      [DRAWER_COLORS.muted, DRAWER_COLORS.backgroundElevated],
      [DRAWER_COLORS.muted, DRAWER_COLORS.selectedStudent],
      [DRAWER_COLORS.accent, DRAWER_COLORS.background],
      [DRAWER_COLORS.caution, DRAWER_COLORS.background],
      [DRAWER_COLORS.selectedStudentBorder, DRAWER_COLORS.background],
      [DRAWER_COLORS.white, DRAWER_COLORS.selectedSubject],
      [DRAWER_COLORS.text, DRAWER_COLORS.selectedStudent],
      [DRAWER_COLORS.textSubtle, DRAWER_COLORS.selectedStudent],
      // 「全部 / 未分类 / 未分配」特殊行的字形与标签底色。
      [DRAWER_COLORS.white, DRAWER_COLORS.backgroundElevated],
      [DRAWER_COLORS.textSubtle, DRAWER_COLORS.backgroundElevated],
      [DRAWER_COLORS.white, DRAWER_COLORS.selectedStudent],
    ];
    for (const [foreground, background] of onBackground) {
      expect(contrastRatio(foreground, background)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('固定深色底的查看器提示也达到 AA', () => {
    const stylesSource = readFileSync(
      join(__dirname, '..', 'src/app/styles.ts'),
      'utf8',
    );
    expect(stylesSource).toContain("imageViewerRoot: { flex: 1, backgroundColor: '#05070D' }");
    expect(stylesSource).toContain("color: '#94A3B8'");
    expect(contrastRatio('#94A3B8', '#05070D')).toBeGreaterThanOrEqual(4.5);
  });
});
