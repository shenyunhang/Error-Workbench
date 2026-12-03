import {
  BRAND_COLORS,
  CARD_SHADOW,
  DARK_PALETTE,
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

describe('设计系统令牌', () => {
  it('品牌主色与语义色固定，避免页面各写一套紫色', () => {
    expect(BRAND_COLORS.violet).toBe('#6C4CF1');
    expect(BRAND_COLORS.violetDeep).toBe('#5533D8');
    expect(BRAND_COLORS.mint).toBe('#10B981');
    expect(LIGHT_PALETTE.primary).toBe(BRAND_COLORS.violet);
    expect(LIGHT_PALETTE.secondary).toBe(BRAND_COLORS.mint);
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
});
