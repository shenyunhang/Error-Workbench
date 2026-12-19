/* eslint-disable react-native/no-inline-styles -- 品牌标记按 size 缩放，语义色与开关状态由 props 决定，无法预编译成静态 StyleSheet。 */
import React, { useCallback, useRef } from 'react';
import {
  Animated,
  Image,
  StyleProp,
  Text,
  TextInput,
  TextStyle,
  TouchableOpacity,
  useColorScheme,
  View,
  ViewStyle,
} from 'react-native';
import {
  applicationStyles,
  BRAND_COLORS,
  RADIUS,
  resolvePalette,
  SPACING,
  type ApplicationPalette,
} from './styles';
import {
  CHIP_TOUCH_TARGET_HIT_SLOP,
  COMPACT_BUTTON_TOUCH_TARGET_HIT_SLOP,
} from './theme';

export function usePalette(isDarkMode: boolean): ApplicationPalette {
  return resolvePalette(isDarkMode);
}

type SemanticTone =
  | 'primary'
  | 'success'
  | 'danger'
  | 'warning'
  | 'info'
  | 'neutral';

function semanticColors(
  tone: SemanticTone,
  palette: ApplicationPalette,
): { background: string; foreground: string } {
  switch (tone) {
    case 'primary':
      return { background: palette.primarySoft, foreground: palette.primary };
    case 'success':
      return { background: palette.secondarySoft, foreground: palette.secondary };
    case 'danger':
      return { background: palette.dangerSoft, foreground: palette.danger };
    case 'warning':
      return { background: palette.warningSoft, foreground: palette.warning };
    case 'info':
      return { background: palette.infoSoft, foreground: palette.info };
    default:
      return { background: palette.surfaceAlt, foreground: palette.mutedText };
  }
}

/* ---------------------------------------------------------------- 品牌 */

const BRAND_LOGO_SOURCE = require('../../assets/brand/logo-192.png');

interface BrandLogoProps {
  size?: number;
}

/**
 * 品牌标记「圈中的小纸片」：折角的错题纸片被红笔圈环绕。
 * 位图由 scripts/generate_brand_assets.py 生成，与启动器图标是同一套形状。
 */
export function BrandLogo({ size = 48 }: BrandLogoProps) {
  return (
    <Image
      source={BRAND_LOGO_SOURCE}
      style={{ width: size, height: size, borderRadius: size * 0.22 }}
      accessibilityIgnoresInvertColors
    />
  );
}

interface ScreenHeaderProps {
  title: string;
  subtitle?: string;
  badge?: string;
  isDarkMode: boolean;
  right?: React.ReactNode;
}

export function ScreenHeader({
  title,
  subtitle,
  badge,
  isDarkMode,
  right,
}: ScreenHeaderProps) {
  const palette = usePalette(isDarkMode);
  return (
    <View style={applicationStyles.brandHeader}>
      <BrandLogo size={48} />
      <View style={applicationStyles.brandHeaderText}>
        <Text style={[applicationStyles.brandName, { color: palette.text }]}>
          {title}
        </Text>
        {subtitle !== undefined ? (
          <Text style={[applicationStyles.brandTagline, { color: palette.mutedText }]}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {badge !== undefined ? (
        <View
          style={[
            applicationStyles.brandBadge,
            { backgroundColor: palette.primarySoft },
          ]}>
          <Text
            style={[
              applicationStyles.brandBadgeText,
              { color: palette.primary },
            ]}>
            {badge}
          </Text>
        </View>
      ) : null}
      {right !== undefined ? right : null}
    </View>
  );
}

interface PageHeaderProps {
  title: string;
  subtitle?: string;
  isDarkMode: boolean;
  right?: React.ReactNode;
}

/** 二级页面统一页头：品牌色竖条 + 大标题 + 可选副标题。 */
export function PageHeader({
  title,
  subtitle,
  isDarkMode,
  right,
}: PageHeaderProps) {
  const palette = usePalette(isDarkMode);
  return (
    <View style={{ gap: 4, paddingTop: 2 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View
          style={{
            width: 4,
            height: 22,
            borderRadius: 2,
            backgroundColor: palette.primary,
          }}
        />
        <Text style={[applicationStyles.title, { color: palette.text, flex: 1 }]}>
          {title}
        </Text>
        {right !== undefined ? right : null}
      </View>
      {subtitle !== undefined ? (
        <Text style={[applicationStyles.subtitle, { color: palette.mutedText }]}>
          {subtitle}
        </Text>
      ) : null}
    </View>
  );
}

/* ---------------------------------------------------------------- 容器 */

interface CardProps {
  children: React.ReactNode;
  isDarkMode: boolean;
  tone?: SemanticTone;
  compact?: boolean;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
}

export function Card({
  children,
  isDarkMode,
  tone = 'neutral',
  compact = false,
  onPress,
  style,
}: CardProps) {
  const palette = usePalette(isDarkMode);
  const colors = semanticColors(tone, palette);
  const cardStyle: StyleProp<ViewStyle> = [
    compact ? applicationStyles.cardCompact : applicationStyles.card,
    {
      backgroundColor: tone === 'neutral' ? palette.surface : colors.background,
      borderColor: tone === 'neutral' ? palette.border : colors.background,
    },
    style,
  ];
  if (onPress !== undefined) {
    return (
      <TouchableOpacity style={cardStyle} onPress={onPress} activeOpacity={0.8}>
        {children}
      </TouchableOpacity>
    );
  }
  return <View style={cardStyle}>{children}</View>;
}

interface ActionButtonProps {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  tone?: 'primary' | 'secondary' | 'danger' | 'success' | 'ghost';
  icon?: string;
  size?: 'normal' | 'large' | 'small';
  isDarkMode?: boolean;
  style?: StyleProp<ViewStyle>;
}

const AnimatedTouchableOpacity = Animated.createAnimatedComponent(TouchableOpacity);

/** 按下时轻微缩小、松开回弹；走原生驱动，只改 transform，不影响布局。 */
export const PRESSED_BUTTON_SCALE = 0.97;

function usePressScale(): {
  scale: Animated.Value;
  handlePressIn: () => void;
  handlePressOut: () => void;
} {
  const scale = useRef(new Animated.Value(1)).current;
  const animateTo = useCallback(
    (toValue: number) => {
      Animated.spring(scale, {
        toValue,
        speed: 40,
        bounciness: toValue === 1 ? 6 : 0,
        useNativeDriver: true,
      }).start();
    },
    [scale],
  );
  return {
    scale,
    handlePressIn: useCallback(() => animateTo(PRESSED_BUTTON_SCALE), [animateTo]),
    handlePressOut: useCallback(() => animateTo(1), [animateTo]),
  };
}

export function ActionButton({
  label,
  onPress,
  disabled = false,
  tone = 'primary',
  icon,
  size = 'normal',
  isDarkMode,
  style,
}: ActionButtonProps) {
  const systemIsDarkMode = useColorScheme() === 'dark';
  const palette = usePalette(isDarkMode ?? systemIsDarkMode);
  const appearance = ((): {
    backgroundColor: string;
    borderColor: string;
    textColor: string;
  } => {
    switch (tone) {
      case 'secondary':
        return {
          backgroundColor: palette.surface,
          borderColor: palette.borderStrong,
          textColor: palette.primary,
        };
      case 'danger':
        return {
          backgroundColor: palette.dangerSoft,
          borderColor: palette.danger,
          textColor: palette.danger,
        };
      case 'success':
        return {
          backgroundColor: palette.secondary,
          borderColor: palette.secondary,
          textColor: '#FFFFFF',
        };
      case 'ghost':
        return {
          backgroundColor: 'transparent',
          borderColor: 'transparent',
          textColor: palette.mutedText,
        };
      default:
        return {
          backgroundColor: palette.primary,
          borderColor: palette.primary,
          textColor: palette.onPrimary,
        };
    }
  })();
  const { scale, handlePressIn, handlePressOut } = usePressScale();
  return (
    <AnimatedTouchableOpacity
      style={[
        applicationStyles.button,
        size === 'large' ? applicationStyles.buttonLarge : null,
        size === 'small' ? applicationStyles.buttonSmall : null,
        {
          backgroundColor: appearance.backgroundColor,
          borderColor: appearance.borderColor,
          transform: [{ scale }],
        },
        disabled ? applicationStyles.buttonDisabled : null,
        style,
      ]}
      onPress={onPress}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      disabled={disabled}
      activeOpacity={0.82}
      accessibilityRole="button"
      accessibilityState={{ disabled }}>
      {icon !== undefined ? (
        <Text style={[applicationStyles.buttonIcon, { color: appearance.textColor }]}>
          {icon}
        </Text>
      ) : null}
      <Text style={[applicationStyles.buttonText, { color: appearance.textColor }]}>
        {label}
      </Text>
    </AnimatedTouchableOpacity>
  );
}

interface CircularBackButtonProps {
  /** 真实来处，用作无障碍标签；图标本身不显示文字。 */
  label: string;
  onPress: () => void;
  isDarkMode?: boolean;
  /** 固定深色底的页面用白色圆底深箭头；默认跟随主题。 */
  tone?: 'surface' | 'light';
}

/**
 * 左上角圆形返回按钮：浅底细箭头，按压反馈与其它按钮一致。
 * 文案不铺满整行，让页头标题可以居中排在同一行。
 */
export function CircularBackButton({
  label,
  onPress,
  isDarkMode,
  tone = 'surface',
}: CircularBackButtonProps) {
  const systemIsDarkMode = useColorScheme() === 'dark';
  const palette = usePalette(isDarkMode ?? systemIsDarkMode);
  const appearance =
    tone === 'light'
      ? {
          backgroundColor: BRAND_COLORS.white,
          borderColor: BRAND_COLORS.white,
          arrowColor: BRAND_COLORS.ink,
        }
      : {
          backgroundColor: palette.surface,
          borderColor: palette.border,
          arrowColor: palette.text,
        };
  const { scale, handlePressIn, handlePressOut } = usePressScale();
  return (
    <AnimatedTouchableOpacity
      style={[
        applicationStyles.circularBackButton,
        {
          backgroundColor: appearance.backgroundColor,
          borderColor: appearance.borderColor,
          transform: [{ scale }],
        },
      ]}
      onPress={onPress}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      activeOpacity={0.82}
      accessibilityRole="button"
      accessibilityLabel={label}>
      <Text
        style={[
          applicationStyles.circularBackArrow,
          { color: appearance.arrowColor },
        ]}>
        ‹
      </Text>
    </AnimatedTouchableOpacity>
  );
}

interface CircularPageHeaderProps {
  title: string;
  /** 真实来处，传给圆形按钮作无障碍标签。 */
  backLabel: string;
  onBack: () => void;
  subtitle?: string;
  isDarkMode?: boolean;
}

/** 二级页统一页头：左上角圆形返回箭头 + 同排居中标题 + 可选居中副标题。 */
export function CircularPageHeader({
  title,
  backLabel,
  onBack,
  subtitle,
  isDarkMode,
}: CircularPageHeaderProps) {
  const systemIsDarkMode = useColorScheme() === 'dark';
  const palette = usePalette(isDarkMode ?? systemIsDarkMode);
  return (
    <View style={applicationStyles.circularHeaderGroup}>
      <View style={applicationStyles.circularHeaderRow}>
        <CircularBackButton
          label={backLabel}
          onPress={onBack}
          isDarkMode={isDarkMode}
        />
        <Text
          style={[applicationStyles.circularHeaderTitle, { color: palette.text }]}
          numberOfLines={1}>
          {title}
        </Text>
        <View style={applicationStyles.circularHeaderSpacer} />
      </View>
      {subtitle !== undefined ? (
        <Text
          style={[
            applicationStyles.subtitle,
            applicationStyles.circularHeaderSubtitle,
            { color: palette.mutedText },
          ]}>
          {subtitle}
        </Text>
      ) : null}
    </View>
  );
}

interface TextFieldProps {
  label?: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  multiline?: boolean;
  secureTextEntry?: boolean;
  keyboardType?: 'default' | 'numeric' | 'decimal-pad' | 'url' | 'numbers-and-punctuation';
  isDarkMode: boolean;
  style?: StyleProp<ViewStyle>;
  onSubmitEditing?: () => void;
  onBlur?: () => void;
}

export function TextField({
  label,
  value,
  onChangeText,
  placeholder,
  multiline = false,
  secureTextEntry = false,
  keyboardType = 'default',
  isDarkMode,
  style,
  onSubmitEditing,
  onBlur,
}: TextFieldProps) {
  const palette = usePalette(isDarkMode);
  const inputStyle: StyleProp<TextStyle> = [
    applicationStyles.input,
    multiline ? applicationStyles.inputMultiline : null,
    {
      backgroundColor: palette.inputBackground,
      borderColor: palette.border,
      color: palette.text,
    },
  ];
  return (
    <View style={style}>
      {label !== undefined ? (
        <Text
          style={[
            applicationStyles.label,
            applicationStyles.fieldLabelSpacing,
            { color: palette.textSubtle },
          ]}>
          {label}
        </Text>
      ) : null}
      <TextInput
        style={inputStyle}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={palette.mutedText}
        multiline={multiline}
        secureTextEntry={secureTextEntry}
        keyboardType={keyboardType}
        autoCapitalize="none"
        autoCorrect={false}
        onSubmitEditing={onSubmitEditing}
        onBlur={onBlur}
      />
    </View>
  );
}

interface SectionTitleProps {
  children: React.ReactNode;
  isDarkMode: boolean;
  trailing?: React.ReactNode;
}

export function SectionTitle({
  children,
  isDarkMode,
  trailing,
}: SectionTitleProps) {
  const palette = usePalette(isDarkMode);
  return (
    <View style={applicationStyles.sectionHeaderRow}>
      <View
        style={[
          applicationStyles.sectionAccent,
          { backgroundColor: palette.primary },
        ]}
      />
      <Text style={[applicationStyles.sectionTitle, { color: palette.text, flex: 1 }]}>
        {children}
      </Text>
      {trailing !== undefined ? trailing : null}
    </View>
  );
}

interface StatusLineProps {
  label: string;
  value: string;
  isDarkMode: boolean;
}

export function StatusLine({ label, value, isDarkMode }: StatusLineProps) {
  const palette = usePalette(isDarkMode);
  return (
    <View style={applicationStyles.statusLine}>
      <Text style={[applicationStyles.label, { color: palette.mutedText, fontWeight: '400' }]}>
        {label}
      </Text>
      <Text
        style={[applicationStyles.value, { color: palette.text }]}
        numberOfLines={1}
        ellipsizeMode="middle">
        {value}
      </Text>
    </View>
  );
}

interface MessageTextProps {
  children: React.ReactNode;
  isDarkMode: boolean;
  tone?: 'normal' | 'error' | 'success';
}

export function MessageText({
  children,
  isDarkMode,
  tone = 'normal',
}: MessageTextProps) {
  const palette = usePalette(isDarkMode);
  const color =
    tone === 'error'
      ? palette.danger
      : tone === 'success'
        ? palette.secondary
        : palette.mutedText;
  return <Text style={[applicationStyles.message, { color }]}>{children}</Text>;
}

/* ---------------------------------------------------------------- 语义件 */

interface StatCardProps {
  label: string;
  value: string | number;
  unit?: string;
  icon: string;
  tone: SemanticTone;
  isDarkMode: boolean;
  onPress?: () => void;
}

export function StatCard({
  label,
  value,
  unit = '道',
  icon,
  tone,
  isDarkMode,
  onPress,
}: StatCardProps) {
  const palette = usePalette(isDarkMode);
  const colors = semanticColors(tone, palette);
  return (
    <TouchableOpacity
      style={[
        applicationStyles.statCard,
        { backgroundColor: colors.background, borderColor: colors.background },
      ]}
      onPress={onPress}
      disabled={onPress === undefined}
      activeOpacity={0.82}>
      <View style={applicationStyles.statCardHeader}>
        <View
          style={[
            applicationStyles.statIconBubble,
            { backgroundColor: palette.surface },
          ]}>
          <Text style={[applicationStyles.statIcon, { color: colors.foreground }]}>
            {icon}
          </Text>
        </View>
        <Text style={[applicationStyles.statLabel, { color: colors.foreground }]}>
          {label}
        </Text>
      </View>
      <Text style={[applicationStyles.statValue, { color: colors.foreground }]}>
        {value}
        {unit !== '' ? (
          <Text style={[applicationStyles.statUnit, { color: colors.foreground }]}>
            {` ${unit}`}
          </Text>
        ) : null}
      </Text>
    </TouchableOpacity>
  );
}

interface PillProps {
  label: string;
  tone?: SemanticTone;
  isDarkMode: boolean;
}

export function Pill({ label, tone = 'primary', isDarkMode }: PillProps) {
  const palette = usePalette(isDarkMode);
  const colors = semanticColors(tone, palette);
  return (
    <View style={[applicationStyles.pill, { backgroundColor: colors.background }]}>
      <Text style={[applicationStyles.pillText, { color: colors.foreground }]}>
        {label}
      </Text>
    </View>
  );
}

interface BannerProps {
  children: React.ReactNode;
  tone?: SemanticTone;
  icon?: string;
  isDarkMode: boolean;
}

export function Banner({
  children,
  tone = 'info',
  icon = '✦',
  isDarkMode,
}: BannerProps) {
  const palette = usePalette(isDarkMode);
  const colors = semanticColors(tone, palette);
  return (
    <View
      style={[
        applicationStyles.banner,
        { backgroundColor: colors.background, borderColor: colors.background },
      ]}>
      <Text style={[applicationStyles.bannerIcon, { color: colors.foreground }]}>
        {icon}
      </Text>
      <View style={applicationStyles.bannerBody}>
        {React.isValidElement(children) ? (
          children
        ) : (
          <Text style={[applicationStyles.note, { color: palette.textSubtle }]}>
            {children}
          </Text>
        )}
      </View>
    </View>
  );
}

export function ProgressBar({
  progress,
  tone = 'primary',
  isDarkMode,
}: {
  progress: number;
  tone?: SemanticTone;
  isDarkMode: boolean;
}) {
  const palette = usePalette(isDarkMode);
  const colors = semanticColors(tone, palette);
  const clamped = Math.max(0, Math.min(1, progress));
  return (
    <View style={[applicationStyles.progressTrack, { backgroundColor: palette.border }]}>
      <View
        style={[
          applicationStyles.progressFill,
          {
            width: `${Math.round(clamped * 100)}%`,
            backgroundColor: colors.foreground,
          },
        ]}
      />
    </View>
  );
}

export function EmptyState({
  icon = '◌',
  title,
  description,
  actionLabel,
  onAction,
  isDarkMode,
}: {
  icon?: string;
  title: string;
  description?: string;
  /** 空状态要给出下一步：有筛选条件时「清空筛选」比引导去录入更有用。 */
  actionLabel?: string;
  onAction?: () => void;
  isDarkMode: boolean;
}) {
  const palette = usePalette(isDarkMode);
  return (
    <View style={applicationStyles.emptyState}>
      <Text style={[applicationStyles.emptyStateIcon, { color: palette.primary }]}>
        {icon}
      </Text>
      <Text style={[applicationStyles.emptyStateTitle, { color: palette.text }]}>
        {title}
      </Text>
      {description !== undefined ? (
        <MessageText isDarkMode={isDarkMode}>{description}</MessageText>
      ) : null}
      {actionLabel !== undefined && onAction !== undefined ? (
        <ActionButton
          label={actionLabel}
          onPress={onAction}
          tone="secondary"
          size="small"
          isDarkMode={isDarkMode}
        />
      ) : null}
    </View>
  );
}

interface QuickActionProps {
  icon: string;
  label: string;
  onPress: () => void;
  isDarkMode: boolean;
  tone?: SemanticTone;
}

export function QuickAction({
  icon,
  label,
  onPress,
  isDarkMode,
  tone = 'primary',
}: QuickActionProps) {
  const palette = usePalette(isDarkMode);
  const colors = semanticColors(tone, palette);
  return (
    <TouchableOpacity
      style={{
        flex: 1,
        minWidth: '29%',
        borderRadius: RADIUS.medium,
        paddingVertical: SPACING.medium + 2,
        paddingHorizontal: SPACING.small,
        alignItems: 'center',
        gap: 6,
        backgroundColor: palette.surface,
        borderWidth: 1,
        borderColor: palette.border,
      }}
      onPress={onPress}
      activeOpacity={0.82}>
      <View
        style={[
          applicationStyles.statIconBubble,
          { backgroundColor: colors.background, width: 32, height: 32 },
        ]}>
        <Text style={[applicationStyles.statIcon, { color: colors.foreground }]}>
          {icon}
        </Text>
      </View>
      <Text style={[applicationStyles.note, { color: palette.text, fontWeight: '600' }]}>
        {label}
      </Text>
    </TouchableOpacity>
  );
}

/* ---------------------------------------------------------------- 选择件 */

interface ChoiceChipProps {
  label: string;
  isSelected: boolean;
  onPress: () => void;
  isDarkMode: boolean;
}

interface CompactButtonProps {
  label: string;
  onPress: () => void;
  isDarkMode: boolean;
  disabled?: boolean;
  isActive?: boolean;
}

/** 题界微调、会话切换等密集操作，避免占用整行的主按钮。 */
export function CompactButton({
  label,
  onPress,
  isDarkMode,
  disabled = false,
  isActive = false,
}: CompactButtonProps) {
  const palette = usePalette(isDarkMode);
  return (
    <TouchableOpacity
      style={[
        applicationStyles.compactButton,
        {
          borderColor: isActive ? palette.primary : palette.border,
          backgroundColor: isActive ? palette.primarySoft : palette.surface,
        },
        disabled ? applicationStyles.compactButtonDisabled : null,
      ]}
      onPress={onPress}
      disabled={disabled}
      hitSlop={COMPACT_BUTTON_TOUCH_TARGET_HIT_SLOP}
      accessibilityRole="button"
      accessibilityState={{ disabled, selected: isActive }}>
      <Text
        style={[
          applicationStyles.compactButtonText,
          { color: isActive ? palette.primary : palette.textSubtle },
        ]}>
        {label}
      </Text>
    </TouchableOpacity>
  );
}

export function ChoiceChip({
  label,
  isSelected,
  onPress,
  isDarkMode,
}: ChoiceChipProps) {
  const palette = usePalette(isDarkMode);
  return (
    <TouchableOpacity
      style={[
        applicationStyles.chip,
        {
          borderColor: isSelected ? palette.primary : palette.border,
          backgroundColor: isSelected ? palette.primary : palette.surface,
        },
      ]}
      onPress={onPress}
      activeOpacity={0.82}
      hitSlop={CHIP_TOUCH_TARGET_HIT_SLOP}
      accessibilityRole="button"
      accessibilityState={{ selected: isSelected }}>
      <Text
        style={[
          applicationStyles.chipText,
          { color: isSelected ? palette.onPrimary : palette.textSubtle },
        ]}>
        {label}
      </Text>
    </TouchableOpacity>
  );
}

interface ToggleRowProps {
  label: string;
  description?: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
  isDarkMode: boolean;
}

export function ToggleRow({
  label,
  description,
  value,
  onValueChange,
  isDarkMode,
}: ToggleRowProps) {
  const palette = usePalette(isDarkMode);
  return (
    <TouchableOpacity
      style={applicationStyles.statusLine}
      onPress={() => onValueChange(!value)}
      activeOpacity={0.8}
      accessibilityRole="switch"
      accessibilityState={{ checked: value }}
      accessibilityLabel={label}>
      <View style={applicationStyles.flexFill}>
        <Text style={[applicationStyles.label, { color: palette.text }]}>
          {label}
        </Text>
        {description !== undefined ? (
          <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
            {description}
          </Text>
        ) : null}
      </View>
      <View
        style={[
          applicationStyles.switchTrack,
          {
            backgroundColor: value ? palette.primary : palette.borderStrong,
            alignItems: value ? 'flex-end' : 'flex-start',
          },
        ]}>
        <View style={applicationStyles.switchThumb} />
      </View>
    </TouchableOpacity>
  );
}

/** 错题库与组卷页共用的分组标题：折叠箭头、组名与题目数整行可点。 */
export function GroupHeader({
  title,
  count,
  isExpanded,
  isDarkMode,
  onPress,
}: {
  title: string;
  count: number;
  isExpanded: boolean;
  isDarkMode: boolean;
  onPress: () => void;
}) {
  const palette = usePalette(isDarkMode);
  return (
    <TouchableOpacity
      style={[
        applicationStyles.libraryGroupHeader,
        { backgroundColor: palette.surface, borderColor: palette.border },
      ]}
      onPress={onPress}
      activeOpacity={0.85}
      hitSlop={{ top: 4, bottom: 4 }}
      accessibilityRole="button"
      accessibilityState={{ expanded: isExpanded }}
      accessibilityLabel={`${title}，${count} 题`}>
      <Text style={[applicationStyles.libraryGroupChevron, { color: palette.primary }]}>
        {isExpanded ? '▾' : '▸'}
      </Text>
      <Text
        style={[applicationStyles.libraryGroupTitle, { color: palette.text }]}
        numberOfLines={1}>
        {title}
      </Text>
      <Pill label={`${count} 题`} tone="neutral" isDarkMode={isDarkMode} />
    </TouchableOpacity>
  );
}
