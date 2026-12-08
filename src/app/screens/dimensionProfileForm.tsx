/* eslint-disable react-native/no-inline-styles -- 档案图标与配色是档案数据，只能动态着色。 */
/**
 * 档案划分列表页与独立编辑页共用的表单数据与外观解析。
 * 这里不碰数据库、不碰导航：编辑动作由编辑页调用仓储层，列表页只负责跳过去。
 */
import React from 'react';
import { Image, Text, View } from 'react-native';
import {
  DIMENSION_EMOJI_CHOICES,
  resolveStudentAvatar,
  resolveSubjectIcon,
} from '../../feature/dimensions/dimensionAppearance';
import type { DimensionKind } from '../../feature/dimensions/dimensionConstants';
import { RADIUS } from '../theme';

export type { DimensionKind } from '../../feature/dimensions/dimensionConstants';

export interface ProfileItem {
  id: string;
  name: string;
  /** 只有学生档案有年级；学科在 schema 9 起已删掉该列。 */
  grade?: string | null;
  note?: string | null;
  avatarEmoji?: string | null;
  avatarColor?: string | null;
  iconEmoji?: string | null;
  iconColor?: string | null;
  /** 头像 / 学科照片在 attachment 表里的 sha256；null 表示回到 emoji。 */
  photoSha256?: string | null;
}

export interface ProfileInput {
  name: string;
  grade: string;
  note: string;
  /** 空串表示回到按名称自动；非空时会由 normalizeDimensionEmoji() 校验。 */
  emoji: string;
  /** 空串表示回到按名称自动；非空时只能是 DIMENSION_COLOR_CHOICES 里的值。 */
  color: string;
  /** 已选照片的 sha256；空串表示没有照片，保存时才写到档案表。 */
  photoSha256: string;
}

export const EMPTY_FORM: ProfileInput = {
  name: '',
  grade: '',
  note: '',
  emoji: '',
  color: '',
  photoSha256: '',
};

export const QUICK_EMOJI_CHOICES = DIMENSION_EMOJI_CHOICES.slice(0, 12);

export function readStoredEmoji(
  profile: ProfileItem,
  dimensionKind: DimensionKind,
): string | null {
  return dimensionKind === 'student'
    ? (profile.avatarEmoji ?? null)
    : (profile.iconEmoji ?? null);
}

export function readStoredColor(
  profile: ProfileItem,
  dimensionKind: DimensionKind,
): string | null {
  return dimensionKind === 'student'
    ? (profile.avatarColor ?? null)
    : (profile.iconColor ?? null);
}

/** 把已有档案翻成编辑页的初始表单；找不到档案时用空表单新增。 */
export function toProfileForm(
  profile: ProfileItem | null,
  dimensionKind: DimensionKind,
): ProfileInput {
  if (profile === null) {
    return EMPTY_FORM;
  }
  return {
    name: profile.name,
    grade: dimensionKind === 'student' ? (profile.grade ?? '') : '',
    note: profile.note ?? '',
    emoji: readStoredEmoji(profile, dimensionKind) ?? '',
    color: readStoredColor(profile, dimensionKind) ?? '',
    photoSha256: profile.photoSha256 ?? '',
  };
}

export function resolveProfileAppearance(
  profile: ProfileItem,
  dimensionKind: DimensionKind,
): { glyph: string; backgroundColor: string } {
  if (dimensionKind === 'student') {
    const appearance = resolveStudentAvatar({
      name: profile.name,
      avatarEmoji: readStoredEmoji(profile, dimensionKind),
      avatarColor: readStoredColor(profile, dimensionKind),
    });
    return {
      glyph: appearance.glyph,
      backgroundColor: appearance.backgroundColor,
    };
  }
  return resolveSubjectIcon({
    name: profile.name,
    iconEmoji: readStoredEmoji(profile, dimensionKind),
    iconColor: readStoredColor(profile, dimensionKind),
  });
}

/** 表单「当前预览」与列表卡片共用的圆形头像 / 图标；有照片时直接盖住字形。 */
export function AppearanceBadge({
  glyph,
  backgroundColor,
  photoUri = null,
  size = 32,
}: {
  glyph: string;
  backgroundColor: string;
  /** 由 resolveProfilePhotoUri() 按 photo_sha256 解析出的本机文件路径。 */
  photoUri?: string | null;
  size?: number;
}): React.ReactElement {
  if (photoUri !== null) {
    return (
      <Image
        source={{ uri: photoUri }}
        resizeMode="cover"
        accessibilityLabel="档案照片"
        style={{
          width: size,
          height: size,
          borderRadius: RADIUS.pill,
          backgroundColor,
        }}
      />
    );
  }
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: RADIUS.pill,
        backgroundColor,
        alignItems: 'center',
        justifyContent: 'center',
      }}>
      <Text style={{ color: '#FFFFFF', fontSize: 16 }}>{glyph}</Text>
    </View>
  );
}

export function describeDimensionLabel(dimensionKind: DimensionKind): string {
  return dimensionKind === 'student' ? '学生' : '学科';
}

export function describeAppearanceLabel(dimensionKind: DimensionKind): string {
  return dimensionKind === 'student' ? '头像' : '图标';
}

export function describeEditorTitle(
  dimensionKind: DimensionKind,
  isCreating: boolean,
): string {
  return `${isCreating ? '新增' : '编辑'}${describeDimensionLabel(dimensionKind)}档案`;
}

/** 编辑页的表单预览：名称没填时给一个稳定的占位字形与底色。 */
export function resolveFormAppearance(
  form: ProfileInput,
  dimensionKind: DimensionKind,
): { glyph: string; backgroundColor: string } {
  return resolveProfileAppearance(
    {
      id: 'form-preview',
      name: form.name.trim().length > 0 ? form.name : '档案',
      avatarEmoji: form.emoji,
      avatarColor: form.color,
      iconEmoji: form.emoji,
      iconColor: form.color,
    },
    dimensionKind,
  );
}

