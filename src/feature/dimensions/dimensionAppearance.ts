/**
 * 档案外观与抽屉选项的纯解析层：不 import React Native / SQLite，可在 Jest 中直接测试。
 * emoji 与颜色是数据库字段，会随局域网同步与备份一起走；字段为空或值不合法时
 * 回退到 dimensionPresentation.ts 的按名称映射，旧库升级不会白屏。
 * 侧滑抽屉是学生 / 学科的唯一切换入口，选项列表由本文件统一生成，摘要条与
 * 抽屉不会各维护一套标签。抽屉不再提供「未分配学生」这个筛选值，但已存下来的
 * 该值仍要能在摘要条里显示，所以摘要条用的选项集额外补上这一行。
 */
import {
  ALL_DIMENSIONS_SELECTION,
  DIMENSION_COLOR_CHOICES,
  DIMENSION_EMOJI_CHOICES,
  UNCLASSIFIED_DIMENSION_SELECTION,
  UNCLASSIFIED_STUDENT_LABEL,
  UNCLASSIFIED_SUBJECT_LABEL,
} from './dimensionConstants';
import {
  describeStudentAvatar,
  describeStudentDisplayName,
  describeSubjectColor,
  describeSubjectIcon,
  type StudentAvatarPresentation,
} from './dimensionPresentation';

export { DIMENSION_COLOR_CHOICES, DIMENSION_EMOJI_CHOICES };

/** emoji 可能带变体选择符，按 Unicode 码点计，留出余量但不接受整段文字。 */
const MAXIMUM_GLYPH_CODE_POINTS = 8;

/** 头像照片在 attachment 表里按内容寻址，字段只存 64 位小写十六进制摘要。 */
const PROFILE_PHOTO_SHA256_PATTERN = /^[0-9a-f]{64}$/i;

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

/**
 * 档案照片摘要可能由另一台设备同步写入：不是 64 位十六进制就当没有照片，
 * 避免拿脏值拼出文件路径或让展示层读到一个不存在的附件。
 */
export function normalizeProfilePhotoSha256(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const normalized = value.trim().toLowerCase();
  return PROFILE_PHOTO_SHA256_PATTERN.test(normalized) ? normalized : null;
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

export const DRAWER_ALL_STUDENT_LABEL = '全部学生';
export const DRAWER_ALL_SUBJECT_LABEL = '全部学科';
const DRAWER_ALL_CHOICE_GLYPH = '◉';
const DRAWER_UNCLASSIFIED_CHOICE_GLYPH = '∅';

export interface DrawerStudentProfile {
  id: string;
  name: string;
  grade: string | null;
  avatarEmoji: string | null;
  avatarColor: string | null;
  /** 可选：头像照片的内容摘要；null 或缺字段时继续用 emoji / 首字。 */
  photoSha256?: string | null;
}

export interface DrawerSubjectProfile {
  id: string;
  name: string;
  iconEmoji: string | null;
  iconColor: string | null;
  /** 可选：学科照片的内容摘要；null 或缺字段时继续用 emoji。 */
  photoSha256?: string | null;
}

export interface DrawerDimensionChoice {
  identifier: string;
  label: string;
  glyph: string;
  /** 特殊筛选值没有档案配色，返回 null 由抽屉用固定令牌着色。 */
  backgroundColor: string | null;
  /** 有照片时由 UI 层解析成 file:// 路径，盖住 glyph；纯逻辑层不碰文件系统。 */
  photoSha256: string | null;
  isSpecial: boolean;
}

function buildSpecialChoice(
  identifier: string,
  label: string,
  glyph: string,
): DrawerDimensionChoice {
  return {
    identifier,
    label,
    glyph,
    backgroundColor: null,
    photoSha256: null,
    isSpecial: true,
  };
}

/**
 * 抽屉里的学生组顺序固定为「全部学生 → 真实档案」，末尾另有一个新增入口。
 * 真实档案行在这里就完成字段优先解析，抽屉与摘要条拿到的是同一份结果。
 */
export function buildStudentDrawerChoices(
  profiles: readonly DrawerStudentProfile[],
): DrawerDimensionChoice[] {
  return [
    buildSpecialChoice(
      ALL_DIMENSIONS_SELECTION,
      DRAWER_ALL_STUDENT_LABEL,
      DRAWER_ALL_CHOICE_GLYPH,
    ),
    ...profiles.map(profile => {
      const avatar = resolveStudentAvatar({
        name: profile.name,
        avatarEmoji: profile.avatarEmoji,
        avatarColor: profile.avatarColor,
      });
      return {
        identifier: profile.id,
        label: describeStudentDisplayName(profile.name, profile.grade),
        glyph: avatar.glyph,
        backgroundColor: avatar.backgroundColor,
        photoSha256: normalizeProfilePhotoSha256(profile.photoSha256),
        isSpecial: false,
      } satisfies DrawerDimensionChoice;
    }),
  ];
}

/**
 * 摘要条用的学生选项集：在抽屉选项后补上「未分配学生」这一特殊值，
 * 这样本机或同步残留的该筛选值仍能翻成中文，但抽屉里不再能选中它。
 */
export function buildStudentSummaryChoices(
  profiles: readonly DrawerStudentProfile[],
): DrawerDimensionChoice[] {
  return [
    ...buildStudentDrawerChoices(profiles),
    buildSpecialChoice(
      UNCLASSIFIED_DIMENSION_SELECTION,
      UNCLASSIFIED_STUDENT_LABEL,
      DRAWER_UNCLASSIFIED_CHOICE_GLYPH,
    ),
  ];
}

/** 抽屉里的学科组顺序固定为「全部学科 → 真实档案 → 未分类学科」。 */
export function buildSubjectDrawerChoices(
  profiles: readonly DrawerSubjectProfile[],
): DrawerDimensionChoice[] {
  return [
    buildSpecialChoice(
      ALL_DIMENSIONS_SELECTION,
      DRAWER_ALL_SUBJECT_LABEL,
      DRAWER_ALL_CHOICE_GLYPH,
    ),
    ...profiles.map(profile => {
      const icon = resolveSubjectIcon({
        name: profile.name,
        iconEmoji: profile.iconEmoji,
        iconColor: profile.iconColor,
      });
      return {
        identifier: profile.id,
        label: profile.name,
        glyph: icon.glyph,
        backgroundColor: icon.backgroundColor,
        photoSha256: normalizeProfilePhotoSha256(profile.photoSha256),
        isSpecial: false,
      } satisfies DrawerDimensionChoice;
    }),
    buildSpecialChoice(
      UNCLASSIFIED_DIMENSION_SELECTION,
      UNCLASSIFIED_SUBJECT_LABEL,
      DRAWER_UNCLASSIFIED_CHOICE_GLYPH,
    ),
  ];
}

/**
 * 只读摘要条用它把当前 identifier 翻译成中文标签。当前值指向已被删除的档案时
 * （DimensionContext 会在下一帧回落到「全部」）先显示「全部」，不显示原始 id。
 */
export function describeActiveDimensionChoice(
  choices: readonly DrawerDimensionChoice[],
  identifier: string,
): string {
  return (
    choices.find(choice => choice.identifier === identifier)?.label ??
    choices[0]?.label ??
    ''
  );
}
