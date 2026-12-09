/* eslint-disable react-native/no-inline-styles -- 档案图标与配色是档案数据，只能动态着色。 */
/**
 * 独立的学生 / 学科档案编辑页：新增与修改都在这一个页面完成，不在档案划分列表下面挂表单。
 * 路由带 dimensionKind 与 profileIdentifier（null 表示新增），保存或删除后把本页弹栈回到列表。
 */
import React, { useEffect, useRef, useState } from 'react';
import { Alert, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { TABLE_NAMES } from '../../data/database/schema';
import {
  DIMENSION_COLOR_CHOICES,
  normalizeDimensionColor,
  normalizeDimensionEmoji,
  normalizeProfilePhotoSha256,
} from '../../feature/dimensions/dimensionAppearance';
import {
  persistProfilePhoto,
  pickProfilePhoto,
  resolveProfilePhotoUri,
  type PickedProfilePhoto,
  type ProfilePhotoSource,
} from '../../feature/dimensions/profilePhoto';
import {
  createStudentProfile,
  createSubjectProfile,
  softDeleteDimensionProfile,
  updateStudentProfile,
  updateSubjectProfile,
} from '../../feature/dimensions/dimensionRepository';
import {
  ActionButton,
  Banner,
  Card,
  ChoiceChip,
  CircularPageHeader,
  CompactButton,
  EmptyState,
  StatusLine,
  TextField,
  usePalette,
} from '../components';
import { useDimensions } from '../DimensionContext';
import { ProfilePhotoPressable } from '../ProfilePhotoViewer';
import type { ImageViewerTarget } from '../navigationStack';
import { applicationStyles } from '../styles';
import { FONT_SIZE, RADIUS, SPACING } from '../theme';
import {
  AppearanceBadge,
  QUICK_EMOJI_CHOICES,
  describeAppearanceLabel,
  describeDimensionLabel,
  describeEditorTitle,
  resolveFormAppearance,
  toProfileForm,
  type DimensionKind,
  type ProfileInput,
} from './dimensionProfileForm';

interface DimensionProfileEditorScreenProps {
  isDarkMode: boolean;
  dimensionKind: DimensionKind;
  /** null 表示新增档案；非空表示编辑这份档案。 */
  profileIdentifier: string | null;
  /** 由导航栈按真实来处生成的返回目标文案。 */
  backLabel: string;
  onBack: () => void;
  onMessage: (message: string) => void;
  onDataChanged: () => void;
  /** 保存或删除后把编辑页弹栈，回到档案划分列表。 */
  onFinish: () => void;
  /** 点「当前预览」里已保存的照片放大；未保存的新照片不进查看器。 */
  onOpenImageViewer: (target: ImageViewerTarget) => void;
}

export default function DimensionProfileEditorScreen({
  isDarkMode,
  dimensionKind,
  profileIdentifier,
  backLabel,
  onBack,
  onMessage,
  onDataChanged,
  onFinish,
  onOpenImageViewer,
}: DimensionProfileEditorScreenProps): React.ReactElement {
  const palette = usePalette(isDarkMode);
  const { students, subjects, reloadDimensionProfiles } = useDimensions();
  const profiles = dimensionKind === 'student' ? students : subjects;
  const profile =
    profileIdentifier === null
      ? null
      : (profiles.find(candidate => candidate.id === profileIdentifier) ?? null);
  const isCreating = profileIdentifier === null;
  const isMissing = profileIdentifier !== null && profile === null;
  const dimensionLabel = describeDimensionLabel(dimensionKind);
  const appearanceLabel = describeAppearanceLabel(dimensionKind);

  const [form, setForm] = useState<ProfileInput>(() =>
    toProfileForm(profile, dimensionKind),
  );
  // 档案列表由 DimensionProvider 异步装载；晚到时补一次初始值，之后不再覆盖用户输入。
  const initializedIdentifierRef = useRef<string | null>(profile?.id ?? null);
  useEffect(() => {
    if (
      profile === null ||
      initializedIdentifierRef.current === profile.id
    ) {
      return;
    }
    initializedIdentifierRef.current = profile.id;
    setForm(toProfileForm(profile, dimensionKind));
  }, [dimensionKind, profile]);

  /** 新选但还没保存的照片：留在内存里，取消编辑不会写进附件清单。 */
  const [pendingPhoto, setPendingPhoto] = useState<PickedProfilePhoto | null>(
    null,
  );
  const [isPickingPhoto, setIsPickingPhoto] = useState(false);
  const formAppearance = resolveFormAppearance(form, dimensionKind);
  const photoUri =
    pendingPhoto !== null
      ? `data:${pendingPhoto.mimeType};base64,${pendingPhoto.base64Data}`
      : resolveProfilePhotoUri(form.photoSha256);
  const finish = (message: string) => {
    reloadDimensionProfiles();
    onDataChanged();
    onMessage(message);
    onFinish();
  };

  /** 拍照 / 从相册选：只把图片放内存里，保存时才落盘并登记附件清单。 */
  const handlePickPhoto = async (source: ProfilePhotoSource) => {
    if (isPickingPhoto) {
      return;
    }
    setIsPickingPhoto(true);
    try {
      const photo = await pickProfilePhoto(source);
      if (photo !== null) {
        setPendingPhoto(photo);
      }
    } catch (error) {
      Alert.alert('取图失败', error instanceof Error ? error.message : '取图失败');
    } finally {
      setIsPickingPhoto(false);
    }
  };

  const handleSubmit = async () => {
    if (form.name.trim().length === 0 || isMissing) {
      return;
    }
    if (
      form.emoji.trim().length > 0 &&
      normalizeDimensionEmoji(form.emoji) === null
    ) {
      Alert.alert(
        `${appearanceLabel}不合法`,
        '请填一个 emoji 或单个字符，不要填整段文字。',
      );
      return;
    }
    const emoji = normalizeDimensionEmoji(form.emoji);
    const color = normalizeDimensionColor(form.color);
    let photoSha256: string | null;
    try {
      photoSha256 =
        pendingPhoto !== null
          ? await persistProfilePhoto(pendingPhoto)
          : normalizeProfilePhotoSha256(form.photoSha256);
    } catch (error) {
      Alert.alert('照片保存失败', error instanceof Error ? error.message : '照片保存失败');
      return;
    }
    if (isCreating) {
      if (dimensionKind === 'student') {
        createStudentProfile({
          name: form.name,
          grade: form.grade,
          note: form.note,
          avatarEmoji: emoji,
          avatarColor: color,
          photoSha256,
        });
      } else {
        createSubjectProfile({
          name: form.name,
          iconEmoji: emoji,
          iconColor: color,
          photoSha256,
        });
      }
      finish(`已新增${dimensionLabel}档案`);
      return;
    }
    if (dimensionKind === 'student') {
      updateStudentProfile(profileIdentifier, {
        name: form.name,
        grade: form.grade,
        note: form.note,
        avatarEmoji: emoji,
        avatarColor: color,
        photoSha256,
      });
    } else {
      updateSubjectProfile(profileIdentifier, {
        name: form.name,
        iconEmoji: emoji,
        iconColor: color,
        photoSha256,
      });
    }
    finish(`已更新${dimensionLabel}档案`);
  };

  const handleDelete = () => {
    if (profileIdentifier === null || profile === null) {
      return;
    }
    Alert.alert(
      `删除「${profile.name}」？`,
      '档案会被软删除并同步到其它设备；已归档题目仍保留原归属，可在题目详情里重新指定。',
      [
        { text: '取消', style: 'cancel' },
        {
          text: '删除',
          style: 'destructive',
          onPress: () => {
            softDeleteDimensionProfile(
              dimensionKind === 'student' ? TABLE_NAMES.student : TABLE_NAMES.subject,
              profileIdentifier,
            );
            finish(`已删除${dimensionLabel}档案`);
          },
        },
      ],
    );
  };

  return (
    <ScrollView
      style={[
        applicationStyles.container,
        { backgroundColor: palette.background },
      ]}
      contentContainerStyle={applicationStyles.content}>
      <CircularPageHeader
        title={describeEditorTitle(dimensionKind, isCreating)}
        subtitle={`${dimensionLabel}档案 · ${appearanceLabel}与配色`}
        backLabel={backLabel}
        onBack={onBack}
        isDarkMode={isDarkMode}
      />

      {isMissing ? (
        <EmptyState
          icon="▦"
          title="档案不存在"
          description="这份档案可能已被删除或由其它设备同步移除，点左上角返回列表。"
          isDarkMode={isDarkMode}
        />
      ) : (
        <>
          <Banner tone="info" icon="◇" isDarkMode={isDarkMode}>
            {`可以拍照或从相册选一张${appearanceLabel}照片，有照片时盖住${appearanceLabel}字形；移除照片就回到 emoji 与配色。照片、${appearanceLabel}与配色都会随局域网同步，保存后回到档案划分列表。`}
          </Banner>

          <Card isDarkMode={isDarkMode}>
            <TextField
              label={isCreating ? '新增名称' : '修改名称'}
              value={form.name}
              onChangeText={name => setForm(current => ({ ...current, name }))}
              placeholder={dimensionKind === 'student' ? '例如：小明' : '例如：物理'}
              isDarkMode={isDarkMode}
            />
            {dimensionKind === 'student' ? (
              <>
                <TextField
                  label="年级（可选）"
                  value={form.grade}
                  onChangeText={grade => setForm(current => ({ ...current, grade }))}
                  placeholder="例如：三年级"
                  isDarkMode={isDarkMode}
                />
                <TextField
                  label="备注（可选）"
                  value={form.note}
                  onChangeText={note => setForm(current => ({ ...current, note }))}
                  isDarkMode={isDarkMode}
                />
              </>
            ) : null}

            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: SPACING.small,
                marginTop: SPACING.small,
                marginBottom: SPACING.small,
              }}>
              <ProfilePhotoPressable
                photoSha256={pendingPhoto === null ? form.photoSha256 : null}
                title={form.name.trim() || '档案照片'}
                onOpenImageViewer={onOpenImageViewer}>
                <AppearanceBadge
                  glyph={formAppearance.glyph}
                  backgroundColor={formAppearance.backgroundColor}
                  photoUri={photoUri}
                />
              </ProfilePhotoPressable>
              <Text style={{ color: palette.textSubtle, fontSize: FONT_SIZE.note }}>
                {photoUri === null ? '当前预览' : '当前预览 · 照片'}
              </Text>
            </View>

            <Text
              style={{
                color: palette.textSubtle,
                fontSize: FONT_SIZE.note,
                marginBottom: SPACING.small,
              }}>
              {appearanceLabel}照片
            </Text>
            <View style={applicationStyles.compactButtonRow}>
              <CompactButton
                label="拍照"
                onPress={() => {
                  handlePickPhoto('camera');
                }}
                isDarkMode={isDarkMode}
                disabled={isPickingPhoto}
              />
              <CompactButton
                label="从相册选"
                onPress={() => {
                  handlePickPhoto('library');
                }}
                isDarkMode={isDarkMode}
                disabled={isPickingPhoto}
              />
              {pendingPhoto !== null || form.photoSha256.length > 0 ? (
                <CompactButton
                  label="移除照片"
                  onPress={() => {
                    setPendingPhoto(null);
                    setForm(current => ({ ...current, photoSha256: '' }));
                  }}
                  isDarkMode={isDarkMode}
                />
              ) : null}
            </View>

            <TextField
              label={`${appearanceLabel}（emoji 或单个字符，留空按名称自动）`}
              value={form.emoji}
              onChangeText={emoji => setForm(current => ({ ...current, emoji }))}
              placeholder="留空则按名称自动匹配"
              isDarkMode={isDarkMode}
            />
            <View style={applicationStyles.chipRow}>
              <ChoiceChip
                label="自动"
                isSelected={form.emoji.trim().length === 0}
                onPress={() => setForm(current => ({ ...current, emoji: '' }))}
                isDarkMode={isDarkMode}
              />
              {QUICK_EMOJI_CHOICES.map(emoji => (
                <ChoiceChip
                  key={emoji}
                  label={emoji}
                  isSelected={form.emoji === emoji}
                  onPress={() => setForm(current => ({ ...current, emoji }))}
                  isDarkMode={isDarkMode}
                />
              ))}
            </View>

            <Text
              style={{
                color: palette.textSubtle,
                fontSize: FONT_SIZE.note,
                marginTop: SPACING.medium,
                marginBottom: SPACING.small,
              }}>
              配色
            </Text>
            <View
              style={{
                flexDirection: 'row',
                flexWrap: 'wrap',
                gap: SPACING.small,
                alignItems: 'center',
              }}>
              <ChoiceChip
                label="自动"
                isSelected={form.color.length === 0}
                onPress={() => setForm(current => ({ ...current, color: '' }))}
                isDarkMode={isDarkMode}
              />
              {DIMENSION_COLOR_CHOICES.map(color => (
                <TouchableOpacity
                  key={color}
                  onPress={() =>
                    setForm(current => ({
                      ...current,
                      color: current.color === color ? '' : color,
                    }))
                  }
                  activeOpacity={0.8}
                  accessibilityLabel={`选择配色 ${color}`}
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: RADIUS.pill,
                    backgroundColor: color,
                    borderWidth: form.color === color ? 3 : 0,
                    borderColor: palette.primary,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}>
                  {form.color === color ? (
                    <Text style={{ color: '#FFFFFF', fontSize: FONT_SIZE.body }}>
                      ✓
                    </Text>
                  ) : null}
                </TouchableOpacity>
              ))}
            </View>

            <View style={[applicationStyles.compactButtonRow, { marginTop: SPACING.medium }]}>
              <ActionButton
                label={isCreating ? '新增档案' : '保存修改'}
                onPress={handleSubmit}
                disabled={form.name.trim().length === 0}
                isDarkMode={isDarkMode}
                style={applicationStyles.inputFlex}
              />
              <ActionButton
                label="取消"
                onPress={onBack}
                tone="secondary"
                isDarkMode={isDarkMode}
                style={applicationStyles.inputFlex}
              />
            </View>
          </Card>

          {!isCreating ? (
            <Card isDarkMode={isDarkMode} compact>
              <StatusLine
                label="档案操作"
                value="删除后仍可由题目详情重新指定归属"
                isDarkMode={isDarkMode}
              />
              <ActionButton
                label={`删除${dimensionLabel}档案`}
                onPress={handleDelete}
                tone="secondary"
                isDarkMode={isDarkMode}
              />
            </Card>
          ) : null}
        </>
      )}
    </ScrollView>
  );
}
