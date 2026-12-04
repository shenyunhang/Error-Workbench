/**
 * 档案外观的「字段优先」解析层：不 import React Native / SQLite，可在 Jest 中直接测试。
 * v0.7.0 起 emoji 与颜色是数据库字段，会随局域网同步与备份一起走；字段为空或
 * 值不合法时回退到 dimensionPresentation.ts 的按名称映射，旧库升级不会白屏。
 */
import {
  DIMENSION_COLOR_CHOICES,
  DIMENSION_EMOJI_CHOICES,
} from './dimensionConstants';
import {
  describeStudentAvatar,
  describeSubjectColor,
  describeSubjectIcon,
  type StudentAvatarPresentation,
} from './dimensionPresentation';

export { DIMENSION_COLOR_CHOICES, DIMENSION_EMOJI_CHOICES };

/** emoji 可能带变体选择符，按 Unicode 码点计，留出余量但不接受整段文字。 */
const MAXIMUM_GLYPH_CODE_POINTS = 8;

export interface StudentAppearanceFields {
  name: string;
  avatarEmoji: string | null;
  avatarColor: string | null;
}

export interface SubjectAppearanceFields {
  name: string;
  iconEmoji: string | null;
  iconColor: string | null;
}

export interface SubjectIconPresentation {
  glyph: string;
  backgroundColor: string;
}

/**
 * 这些值可能由另一台设备通过同步写进来，不能直接当可信输入渲染。
 * 只保留去掉首尾空白后的短字形，丢掉控制字符与超长文本。
 */
export function normalizeDimensionEmoji(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const characters = Array.from(value.trim());
  if (
    characters.length === 0 ||
    characters.length > MAXIMUM_GLYPH_CODE_POINTS
  ) {
    return null;
  }
  const containsControlCharacter = characters.some(character => {
    const code = character.charCodeAt(0);
    return code < 0x20 || code === 0x7f;
  });
  return containsControlCharacter ? null : characters.join('');
}

/**
 * 颜色只接受固定色板里的值：这组颜色的白色前景对比度由设计系统测试锁住，
 * 同步过来的任意色值一律丢弃并按名称回退。
 */
export function normalizeDimensionColor(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const normalized = value.trim().toUpperCase();
  return (
    DIMENSION_COLOR_CHOICES.find(
      color => color.toUpperCase() === normalized,
    ) ?? null
  );
}

export function resolveStudentAvatar(
  fields: StudentAppearanceFields,
): StudentAvatarPresentation {
  const fallback = describeStudentAvatar(fields.name);
  return {
    glyph: normalizeDimensionEmoji(fields.avatarEmoji) ?? fallback.glyph,
    backgroundColor:
      normalizeDimensionColor(fields.avatarColor) ?? fallback.backgroundColor,
    foregroundColor: fallback.foregroundColor,
  };
}

export function resolveSubjectIcon(
  fields: SubjectAppearanceFields,
): SubjectIconPresentation {
  return {
    glyph: normalizeDimensionEmoji(fields.iconEmoji) ?? describeSubjectIcon(fields.name),
    backgroundColor:
      normalizeDimensionColor(fields.iconColor) ??
      describeSubjectColor(fields.name),
  };
}
