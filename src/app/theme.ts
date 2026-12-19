/**
 * 产品级视觉基线：品牌色、语义色、间距、圆角、阴影与字号。
 * 所有页面只从这里取色，不在组件里写死十六进制值。
 */
export const BRAND_COLORS = {
  violet: '#6C4CF1',
  violetDeep: '#5533D8',
  violetLight: '#8B6DFF',
  violetSoft: '#F1ECFF',
  violetBorder: '#E4DBFF',
  ink: '#17142C',
  inkSoft: '#2A2545',
  slate: '#6B6885',
  mint: '#10B981',
  mintSoft: '#E7F8F1',
  coral: '#EF5350',
  coralSoft: '#FFF0F0',
  amber: '#F59E0B',
  amberSoft: '#FFF5E3',
  sky: '#3B82F6',
  skySoft: '#EBF3FF',
  canvas: '#F7F7FC',
  white: '#FFFFFF',
} as const;

export const SPACING = {
  tiny: 4,
  small: 8,
  medium: 12,
  large: 16,
  extraLarge: 20,
  section: 28,
} as const;

/**
 * 底部导航栏的固定高度（dp，不含系统手势条安全区）。
 * 定值而不是让 flex 撑：栏里只有一行图标加一行文字，撑开只会让栏随系统字体
 * 放大变高，把滚动页最后一块内容顶到屏幕外。滚动内容的下边缘内边距直接复用它。
 */
export const BOTTOM_TAB_BAR_HEIGHT = 64;

export const RADIUS = {
  small: 8,
  medium: 12,
  large: 16,
  extraLarge: 20,
  pill: 999,
} as const;

/**
 * chip / 紧凑按钮视觉上保持现在的高度，用 hitSlop 把实际触控热区补到
 * 44×44dp 以上：不改变栅格间距，也不会让密集筛选条变得笨重。
 * 左右取值与 chipRow 的 8dp、compactButtonRow 的 6dp 间隙对齐，热区不越界。
 */
export const CHIP_TOUCH_TARGET_HIT_SLOP = {
  top: 7,
  bottom: 7,
  left: 4,
  right: 4,
} as const;

export const COMPACT_BUTTON_TOUCH_TARGET_HIT_SLOP = {
  top: 9,
  bottom: 9,
  left: 3,
  right: 3,
} as const;

export const FONT_SIZE = {
  caption: 11,
  note: 12,
  body: 13,
  label: 14,
  section: 16,
  title: 22,
  headline: 26,
  metric: 30,
} as const;

export interface ApplicationPalette {
  background: string;
  surface: string;
  surfaceAlt: string;
  border: string;
  borderStrong: string;
  text: string;
  textSubtle: string;
  mutedText: string;
  inputBackground: string;
  primary: string;
  primaryStrong: string;
  primarySoft: string;
  secondary: string;
  secondarySoft: string;
  danger: string;
  dangerSoft: string;
  warning: string;
  warningSoft: string;
  info: string;
  infoSoft: string;
  overlay: string;
  onPrimary: string;
  shadowColor: string;
}

export const LIGHT_PALETTE: ApplicationPalette = {
  background: '#F7F7FC',
  surface: '#FFFFFF',
  surfaceAlt: '#F4F3FB',
  border: '#EBEAF3',
  borderStrong: '#DEDCEC',
  text: '#17142C',
  textSubtle: '#4B4766',
  // 语义前景色比图形填充色更深：pill 小字、统计数字要在浅底上达到 WCAG AA 4.5:1。
  mutedText: '#6A6585',
  inputBackground: '#FAFAFE',
  primary: BRAND_COLORS.violet,
  primaryStrong: BRAND_COLORS.violetDeep,
  primarySoft: BRAND_COLORS.violetSoft,
  secondary: '#0A7353',
  secondarySoft: BRAND_COLORS.mintSoft,
  danger: '#C93B3B',
  dangerSoft: BRAND_COLORS.coralSoft,
  warning: '#A1600A',
  warningSoft: BRAND_COLORS.amberSoft,
  info: '#2159C7',
  infoSoft: BRAND_COLORS.skySoft,
  overlay: 'rgba(108, 76, 241, 0.10)',
  onPrimary: '#FFFFFF',
  shadowColor: '#2B2352',
};

export const DARK_PALETTE: ApplicationPalette = {
  background: '#131126',
  surface: '#1E1B34',
  surfaceAlt: '#262244',
  border: '#332F52',
  borderStrong: '#433E66',
  text: '#F5F3FF',
  textSubtle: '#CFC9E8',
  mutedText: '#9C96BC',
  inputBackground: '#252142',
  primary: '#AD99FF',
  primaryStrong: '#C4B4FF',
  primarySoft: '#33275F',
  secondary: '#4ADE9F',
  secondarySoft: '#183B31',
  danger: '#FF8585',
  dangerSoft: '#42232C',
  warning: '#FBC66A',
  warningSoft: '#41301B',
  info: '#7FB0FF',
  infoSoft: '#1E3153',
  overlay: 'rgba(155, 130, 255, 0.16)',
  onPrimary: '#17142C',
  shadowColor: '#000000',
};

export function resolvePalette(isDarkMode: boolean): ApplicationPalette {
  return isDarkMode ? DARK_PALETTE : LIGHT_PALETTE;
}

/**
 * 侧滑抽屉是固定的深色品牌面，不跟随明暗主题切换：家庭成员切换与学科抽屉
 * 在两套主题下都保持同一套深蓝底 + 紫色选中态，遮罩压暗后面的页面。
 * 文字色与底色的对比度由 __tests__/designSystem.test.ts 锁住。
 */
export const DRAWER_COLORS = {
  background: '#1A1838',
  backgroundElevated: '#26234B',
  selectedStudent: '#322C63',
  selectedStudentBorder: '#8B6DFF',
  selectedSubject: '#5B48D6',
  text: '#F5F3FF',
  textSubtle: '#AFA9D0',
  /** 提亮到 #B7B2D4：抬升行 7.25:1、选中行 6.16:1，都过 WCAG AA。 */
  muted: '#B7B2D4',
  border: '#3A3563',
  accent: '#4ADE9F',
  caution: '#FBC66A',
  backdrop: 'rgba(8, 7, 20, 0.55)',
  white: '#FFFFFF',
} as const;

/** 卡片与浮层的通用阴影；Android 主要依赖 elevation。 */
export const CARD_SHADOW = {
  shadowColor: '#2B2352',
  shadowOffset: { width: 0, height: 4 },
  shadowOpacity: 0.07,
  shadowRadius: 12,
  elevation: 3,
};

export const FLOATING_SHADOW = {
  shadowColor: '#2B2352',
  shadowOffset: { width: 0, height: 8 },
  shadowOpacity: 0.16,
  shadowRadius: 18,
  elevation: 8,
};
