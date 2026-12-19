/* eslint-disable react-native/no-inline-styles -- 档案图标与配色是档案数据，只能动态着色。 */
/**
 * 档案划分列表页：只列学生 / 学科档案并给出新增与编辑入口。
 * 点「编辑」或「新增」都会打开独立的编辑页，不再在本页下方展开表单。
 */
import React, { useMemo } from 'react';
import { Alert, ScrollView, Text, View } from 'react-native';
import { countProblemsByDimension } from '../../data/database/repository';
import { TABLE_NAMES } from '../../data/database/schema';
import { softDeleteDimensionProfile } from '../../feature/dimensions/dimensionRepository';
import { resolveProfilePhotoUri } from '../../feature/dimensions/profilePhoto';
import {
  ActionButton,
  Banner,
  Card,
  CircularPageHeader,
  CompactButton,
  EmptyState,
  SectionTitle,
  StatusLine,
  usePalette,
} from '../components';
import { useDimensions } from '../DimensionContext';
import { ProfilePhotoPressable } from '../ProfilePhotoViewer';
import type { ImageViewerTarget } from '../navigationStack';
import { applicationStyles } from '../styles';
import { SPACING } from '../theme';
import {
  AppearanceBadge,
  describeAppearanceLabel,
  describeDimensionLabel,
  readStoredColor,
  readStoredEmoji,
  resolveProfileAppearance,
  type DimensionKind,
  type ProfileItem,
} from './dimensionProfileForm';

interface DimensionManagementScreenProps {
  isDarkMode: boolean;
  onMessage: (message: string) => void;
  onDataChanged: () => void;
  /** 由导航栈按真实来处生成的返回目标文案。 */
  backLabel: string;
  onBack: () => void;
  /** null 表示新增档案；非空表示编辑这份档案，都跳到独立编辑页。 */
  onOpenEditor: (
    dimensionKind: DimensionKind,
    profileIdentifier: string | null,
  ) => void;
  /** 点卡片里的照片放大；卡片其它区域仍只读。 */
  onOpenImageViewer: (target: ImageViewerTarget) => void;
}

function ProfileSection({
  title,
  description,
  dimensionKind,
  profiles,
  isDarkMode,
  onOpenEditor,
  onOpenImageViewer,
  onDelete,
}: {
  title: string;
  description: string;
  dimensionKind: DimensionKind;
  profiles: readonly ProfileItem[];
  isDarkMode: boolean;
  onOpenEditor: (
    dimensionKind: DimensionKind,
    profileIdentifier: string | null,
  ) => void;
  onOpenImageViewer: (target: ImageViewerTarget) => void;
  onDelete: (identifier: string) => void;
}): React.ReactElement {
  const palette = usePalette(isDarkMode);
  const dimensionLabel = describeDimensionLabel(dimensionKind);
  const appearanceLabel = describeAppearanceLabel(dimensionKind);
  const problemCounts = useMemo(() => {
    const counts = countProblemsByDimension(dimensionKind);
    // 档案列表变化也触发一次重算，并把没有题目的档案显式补成 0。
    for (const profile of profiles) {
      if (!counts.has(profile.id)) {
        counts.set(profile.id, 0);
      }
    }
    return counts;
  }, [dimensionKind, profiles]);

  const handleDelete = (profile: ProfileItem) => {
    Alert.alert(
      `删除「${profile.name}」？`,
      '档案会被软删除并同步到其它设备；已归档题目仍保留原归属，可在题目详情里重新指定。',
      [
        { text: '取消', style: 'cancel' },
        {
          text: '删除',
          style: 'destructive',
          onPress: () => onDelete(profile.id),
        },
      ],
    );
  };

  return (
    <>
      <SectionTitle isDarkMode={isDarkMode}>{title}</SectionTitle>
      <Banner tone="info" icon="◇" isDarkMode={isDarkMode}>
        {description}
      </Banner>
      <ActionButton
        label={`＋ 新增${dimensionLabel}档案`}
        onPress={() => onOpenEditor(dimensionKind, null)}
        tone="secondary"
        isDarkMode={isDarkMode}
      />

      {profiles.length === 0 ? (
        <EmptyState
          icon="▦"
          title="还没有档案"
          description={`点上方「新增${dimensionLabel}档案」进入独立编辑页填写名称。`}
          isDarkMode={isDarkMode}
        />
      ) : (
        profiles.map(profile => {
          const appearance = resolveProfileAppearance(profile, dimensionKind);
          const storedEmoji = readStoredEmoji(profile, dimensionKind);
          const storedColor = readStoredColor(profile, dimensionKind);
          const appearanceDescription =
            storedEmoji === null && storedColor === null
              ? '按名称自动'
              : `${appearance.glyph} · ${storedColor ?? '自动配色'}`;
          return (
            <Card key={profile.id} isDarkMode={isDarkMode} compact>
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: SPACING.small,
                  marginBottom: SPACING.tiny,
                }}>
                <ProfilePhotoPressable
                  photoSha256={profile.photoSha256}
                  title={profile.name}
                  onOpenImageViewer={onOpenImageViewer}>
                  <AppearanceBadge
                    glyph={appearance.glyph}
                    backgroundColor={appearance.backgroundColor}
                    photoUri={resolveProfilePhotoUri(profile.photoSha256)}
                  />
                </ProfilePhotoPressable>
                <Text
                  numberOfLines={1}
                  style={[
                    applicationStyles.listItemTitle,
                    { color: palette.text, flex: 1 },
                  ]}>
                  {profile.name}
                </Text>
              </View>
              {dimensionKind === 'student' ? (
                <StatusLine
                  label="年级 / 备注"
                  value={
                    [profile.grade, profile.note]
                      .filter(value => value !== null && value !== '')
                      .join(' · ') || '未填写'
                  }
                  isDarkMode={isDarkMode}
                />
              ) : null}
              <StatusLine
                label={`${appearanceLabel} / 配色`}
                value={appearanceDescription}
                isDarkMode={isDarkMode}
              />
              <StatusLine
                label="题目数"
                value={String(problemCounts.get(profile.id) ?? 0)}
                isDarkMode={isDarkMode}
              />
              <View style={applicationStyles.compactButtonRow}>
                <CompactButton
                  label="编辑"
                  onPress={() => onOpenEditor(dimensionKind, profile.id)}
                  isDarkMode={isDarkMode}
                />
                <CompactButton
                  label="删除"
                  onPress={() => handleDelete(profile)}
                  isDarkMode={isDarkMode}
                />
              </View>
            </Card>
          );
        })
      )}
    </>
  );
}

export default function DimensionManagementScreen({
  isDarkMode,
  onMessage,
  onDataChanged,
  backLabel,
  onBack,
  onOpenEditor,
  onOpenImageViewer,
}: DimensionManagementScreenProps): React.ReactElement {
  const palette = usePalette(isDarkMode);
  const { students, subjects, reloadDimensionProfiles } = useDimensions();

  const finish = (message: string) => {
    reloadDimensionProfiles();
    onDataChanged();
    onMessage(message);
  };

  return (
    <ScrollView
      style={[
        applicationStyles.container,
        { backgroundColor: palette.background },
      ]}
      contentContainerStyle={applicationStyles.content}>
      <CircularPageHeader
        title="档案划分"
        subtitle="学生档案 · 学科档案"
        backLabel={backLabel}
        onBack={onBack}
        isDarkMode={isDarkMode}
      />

      <ProfileSection
        title="学生档案"
        description="首页、错题库、复习与首页统计区默认只显示当前学生的题目；学生与学科统一点左上角的圆形菜单按钮，在侧滑抽屉里切换（含「全部」「未分配」）。默认学生可改名或删除；删掉后新录入会落到当前选中的学生，没有学生时题目先不指定归属。头像与照片会随局域网同步，留空则按名称自动匹配 emoji 与配色。点「编辑」或「新增」进入独立编辑页。"
        dimensionKind="student"
        profiles={students}
        isDarkMode={isDarkMode}
        onOpenEditor={onOpenEditor}
        onOpenImageViewer={onOpenImageViewer}
        onDelete={identifier => {
          softDeleteDimensionProfile(TABLE_NAMES.student, identifier);
          finish('已删除学生档案');
        }}
      />

      <ProfileSection
        title="学科档案"
        description="录入时按批次选择学科，错题库与统计按学科筛选；内置九门学科可改名或删除，也能新增自定义学科。内置学科首次写入就带固定图标与配色，可在编辑页改掉。"
        dimensionKind="subject"
        profiles={subjects}
        isDarkMode={isDarkMode}
        onOpenEditor={onOpenEditor}
        onOpenImageViewer={onOpenImageViewer}
        onDelete={identifier => {
          softDeleteDimensionProfile(TABLE_NAMES.subject, identifier);
          finish('已删除学科档案');
        }}
      />
    </ScrollView>
  );
}
