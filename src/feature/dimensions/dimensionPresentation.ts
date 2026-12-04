/**
 * 档案展示层的「按名称映射」兜底：不 import React Native / SQLite，可在 Jest 中直接测试。
 * v0.7.0 起头像与学科图标已经是数据库字段；字段为空（旧库升级、用户选择「按名称自动」、
 * 或另一端同步过来空值）时才由本文件按名称推导，保证抽屉永远有可用的图标。
 */
import {
  ALL_DIMENSIONS_SELECTION,
  CUSTOM_SUBJECT_ICONS,
  DIMENSION_COLOR_CHOICES,
  SUBJECT_ICON_BY_NAME,
  UNCLASSIFIED_DIMENSION_SELECTION,
} from './dimensionConstants';

/** 学生头像底色的历史导出名；档案配色统一由 dimensionConstants 提供。 */
export const STUDENT_AVATAR_COLORS = DIMENSION_COLOR_CHOICES;

export interface StudentAvatarPresentation {
  /** 头像里显示的字形：优先档案里的 emoji，否则名称首字，空名显示问号。 */
  glyph: string;
  backgroundColor: string;
  foregroundColor: string;
}

export type DrawerSynchronizationTone = 'success' | 'warning' | 'neutral';

export interface DrawerSynchronizationPresentation {
  label: string;
  tone: DrawerSynchronizationTone;
}

/** 用字符码做稳定哈希，避免不同 JS 引擎的随机数导致两台设备配色不一致。 */
function stableHash(value: string): number {
  return Array.from(value).reduce(
    (hash, character) =>
      (hash * 31 + character.charCodeAt(0)) % 1_000_000_007,
    0,
  );
}

export function describeStudentAvatar(name: string): StudentAvatarPresentation {
  const normalizedName = name.trim();
  const glyph = Array.from(normalizedName)[0] ?? '?';
  const colorIndex =
    stableHash(normalizedName) % DIMENSION_COLOR_CHOICES.length;
  return {
    glyph,
    backgroundColor: DIMENSION_COLOR_CHOICES[colorIndex],
    foregroundColor: '#FFFFFF',
  };
}

/** 学生卡片上的一行文字：有年级时显示「姓名 · 年级」，没有年级只显示姓名。 */
export function describeStudentDisplayName(
  name: string,
  grade: string | null,
): string {
  const normalizedGrade = grade?.trim() ?? '';
  return normalizedGrade.length > 0 ? `${name} · ${normalizedGrade}` : name;
}

/** 内置学科按名称匹配，自定义学科按名称哈希取一个固定兜底图标。 */
export function describeSubjectIcon(name: string): string {
  const normalizedName = name.trim();
  const exactMatch = SUBJECT_ICON_BY_NAME[normalizedName];
  if (exactMatch !== undefined) {
    return exactMatch;
  }
  // 用户把「数学」改成「五年级数学」之类时仍沿用原图标。
  const keywordMatch = Object.entries(SUBJECT_ICON_BY_NAME).find(
    ([keyword]) => normalizedName.includes(keyword),
  );
  if (keywordMatch !== undefined) {
    return keywordMatch[1];
  }
  return CUSTOM_SUBJECT_ICONS[
    stableHash(normalizedName) % CUSTOM_SUBJECT_ICONS.length
  ];
}

/** 字段为空时学科图标底色的兜底：与头像用同一套稳定哈希，保证两台设备一致。 */
export function describeSubjectColor(name: string): string {
  const normalizedName = name.trim();
  const colorIndex =
    stableHash(normalizedName) % DIMENSION_COLOR_CHOICES.length;
  return DIMENSION_COLOR_CHOICES[colorIndex];
}

/**
 * 抽屉底部状态：没有配对设备时不能谎报「已同步」。
 * 有配对但还没同步成功过显示「待首次同步」。
 */
export function describeDrawerSynchronization(
  hasPairedPeers: boolean,
  lastSyncedAt: number | null,
): DrawerSynchronizationPresentation {
  if (!hasPairedPeers) {
    return { label: '仅本机', tone: 'neutral' };
  }
  if (lastSyncedAt === null) {
    return { label: '待首次同步', tone: 'warning' };
  }
  return { label: '已同步', tone: 'success' };
}

export function describeDrawerProblemCount(problemCount: number): string {
  return `共 ${Math.max(0, Math.floor(problemCount))} 道错题`;
}

/**
 * 抽屉只列真实档案。当前值是「全部」或「未分类 / 未分配」时不会有行高亮，
 * 需要一行提示说明这不是没选中，而是特殊筛选值（仍由主 tab 筛选条切换）。
 */
export function describeDrawerSelectionHint(
  identifier: string,
  allLabel: string,
): string | null {
  if (identifier === ALL_DIMENSIONS_SELECTION) {
    return `当前：${allLabel}`;
  }
  if (identifier === UNCLASSIFIED_DIMENSION_SELECTION) {
    return '当前：未分类 / 未分配';
  }
  return null;
}
