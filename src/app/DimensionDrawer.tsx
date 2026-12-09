/* eslint-disable react-native/no-inline-styles -- 抽屉选中态随档案与同步状态动态着色。 */
import React, { useEffect, useState } from 'react';
import {
  Image,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { countProblems } from '../data/database/repository';
import {
  describeDrawerProblemCount,
  describeDrawerSynchronization,
  type DrawerSynchronizationTone,
} from '../feature/dimensions/dimensionPresentation';
import {
  buildStudentDrawerChoices,
  buildSubjectDrawerChoices,
  type DrawerDimensionChoice,
} from '../feature/dimensions/dimensionAppearance';
import { resolveProfilePhotoUri } from '../feature/dimensions/profilePhoto';
import { ProfilePhotoPressable } from './ProfilePhotoViewer';
import type { ImageViewerTarget } from './navigationStack';
import { BrandLogo } from './components';
import { useDimensions } from './DimensionContext';
import { applicationStyles } from './styles';
import {
  DRAWER_COLORS,
  FLOATING_SHADOW,
  FONT_SIZE,
  RADIUS,
  SPACING,
} from './theme';

export interface DimensionDrawerProps {
  /** 数据变更后重算底部题目数。 */
  refreshVersion: number;
  hasPairedPeers: boolean;
  lastSyncedAt: number | null;
  onClose: () => void;
  /** 「＋ 新增学生」与「＋ 新增科目」都跳到已有的档案划分页。 */
  onManageDimensions: () => void;
  /** 点行内照片放大；整行其它区域仍是切换档案。 */
  onOpenImageViewer: (target: ImageViewerTarget) => void;
}

function synchronizationDotColor(tone: DrawerSynchronizationTone): string {
  if (tone === 'success') {
    return DRAWER_COLORS.accent;
  }
  if (tone === 'warning') {
    return DRAWER_COLORS.caution;
  }
  return DRAWER_COLORS.muted;
}

function DrawerSectionLabel({
  title,
}: {
  title: string;
}): React.ReactElement {
  return (
    <View style={{ marginBottom: SPACING.small, marginTop: SPACING.small }}>
      <Text
        style={{
          color: DRAWER_COLORS.muted,
          fontSize: FONT_SIZE.note,
          fontWeight: '700',
        }}>
        {title}
      </Text>
    </View>
  );
}

/** 抽屉里的新增入口：不在抽屉内重复一套增删改，直接跳档案划分页。 */
function DrawerAddRow({
  label,
  onPress,
}: {
  label: string;
  onPress: () => void;
}): React.ReactElement {
  return (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.8}
      accessibilityLabel={label}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: 46,
        paddingHorizontal: SPACING.medium,
        marginTop: SPACING.tiny,
      }}>
      <Text
        style={{
          width: 26,
          fontSize: 18,
          color: DRAWER_COLORS.textSubtle,
          textAlign: 'center',
        }}>
        ＋
      </Text>
      <Text
        style={{
          marginLeft: SPACING.medium,
          color: DRAWER_COLORS.textSubtle,
          fontSize: FONT_SIZE.label,
        }}>
        {label}
      </Text>
    </TouchableOpacity>
  );
}

function EmptyProfileHint({ text }: { text: string }): React.ReactElement {
  return (
    <Text
      style={{
        color: DRAWER_COLORS.muted,
        fontSize: FONT_SIZE.caption,
        paddingHorizontal: SPACING.medium,
        marginBottom: SPACING.tiny,
      }}>
      {text}
    </Text>
  );
}

/**
 * 学生与学科共用一种行：真实档案用字段解析出的图标与配色，特殊筛选值
 * （全部 / 未分类）用固定字形与中性底色，选中态完全一致。
 */
function DrawerChoiceRow({
  choice,
  dimensionKind,
  isSelected,
  onPress,
  onOpenImageViewer,
}: {
  choice: DrawerDimensionChoice;
  dimensionKind: 'student' | 'subject';
  isSelected: boolean;
  onPress: () => void;
  onOpenImageViewer: (target: ImageViewerTarget) => void;
}): React.ReactElement {
  const isStudent = dimensionKind === 'student';
  const badgeSize = isStudent ? 34 : 26;
  const badgeBackgroundColor =
    choice.backgroundColor ?? DRAWER_COLORS.backgroundElevated;
  const badgeBorderRadius = isStudent ? badgeSize / 2 : RADIUS.small;
  const photoUri = resolveProfilePhotoUri(choice.photoSha256);
  return (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.8}
      accessibilityLabel={`切换${isStudent ? '学生' : '学科'} ${choice.label}`}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: isStudent ? 52 : 46,
        borderRadius: RADIUS.medium,
        borderWidth: isStudent && isSelected ? 1 : 0,
        borderColor: DRAWER_COLORS.selectedStudentBorder,
        backgroundColor: isSelected
          ? isStudent
            ? DRAWER_COLORS.selectedStudent
            : DRAWER_COLORS.selectedSubject
          : 'transparent',
        paddingHorizontal: SPACING.medium,
        paddingVertical: isStudent ? SPACING.small : 0,
        marginBottom: isStudent ? SPACING.tiny : 2,
      }}>
      <View
        style={{
          width: badgeSize,
          height: badgeSize,
          borderRadius: badgeBorderRadius,
          backgroundColor: badgeBackgroundColor,
          alignItems: 'center',
          justifyContent: 'center',
        }}>
        {photoUri !== null ? (
          <ProfilePhotoPressable
            photoSha256={choice.photoSha256}
            title={choice.label}
            onOpenImageViewer={onOpenImageViewer}>
            <Image
              source={{ uri: photoUri }}
              resizeMode="cover"
              accessibilityLabel="档案照片"
              style={{
                width: badgeSize,
                height: badgeSize,
                borderRadius: badgeBorderRadius,
                backgroundColor: badgeBackgroundColor,
              }}
            />
          </ProfilePhotoPressable>
        ) : (
          <Text
            style={{
              color: DRAWER_COLORS.white,
              fontSize: isStudent ? FONT_SIZE.label : 15,
              fontWeight: isStudent ? '700' : '500',
              textAlign: 'center',
            }}>
            {choice.glyph}
          </Text>
        )}
      </View>
      <Text
        numberOfLines={1}
        style={{
          flex: 1,
          marginLeft: SPACING.medium,
          color: isSelected
            ? DRAWER_COLORS.white
            : isStudent
              ? DRAWER_COLORS.text
              : DRAWER_COLORS.textSubtle,
          fontSize: FONT_SIZE.label,
          fontWeight: isSelected ? '700' : '500',
        }}>
        {choice.label}
      </Text>
      {isSelected && isStudent ? (
        <View
          style={{
            width: 20,
            height: 20,
            borderRadius: 10,
            backgroundColor: DRAWER_COLORS.selectedSubject,
            alignItems: 'center',
            justifyContent: 'center',
          }}>
          <Text
            style={{
              color: DRAWER_COLORS.white,
              fontSize: FONT_SIZE.caption,
              fontWeight: '700',
            }}>
            ✓
          </Text>
        </View>
      ) : null}
    </TouchableOpacity>
  );
}

/**
 * 侧滑抽屉是学生 / 学科的唯一切换入口：三个主 tab 顶部只留只读摘要，
 * 学生组是「全部 → 真实档案 → ＋ 新增学生」，学科组是「全部 → 真实档案
 * → 未分类 → ＋ 新增科目」；两个新增入口都复用档案划分页。
 * - 选项与外观由 dimensionAppearance.ts 统一生成，摘要条复用同一份标签。
 * - 头像与学科图标优先读数据库字段，为空时按名称映射兜底。
 * - 抽屉是固定深色品牌面，明暗主题下视觉一致。
 */
export function DimensionDrawer({
  refreshVersion,
  hasPairedPeers,
  lastSyncedAt,
  onClose,
  onManageDimensions,
  onOpenImageViewer,
}: DimensionDrawerProps): React.ReactElement {
  const {
    students,
    subjects,
    activeStudentId,
    activeSubjectId,
    setActiveStudentId,
    setActiveSubjectId,
  } = useDimensions();

  const [problemCount, setProblemCount] = useState(0);
  /**
   * 抽屉是绝对定位的覆盖层，而外层 SafeAreaView 的安全区是用 padding 实现的；
   * 绝对定位元素按父级的 padding box 定位，`top: 0` 会盖住那块留白，内容直接
   * 顶到状态栏的时间上。所以这里自己把 inset 加回来。
   */
  const safeAreaInsets = useSafeAreaInsets();
  const synchronization = describeDrawerSynchronization(
    hasPairedPeers,
    lastSyncedAt,
  );
  const studentChoices = buildStudentDrawerChoices(students);
  const subjectChoices = buildSubjectDrawerChoices(subjects);

  // 抽屉每次打开都会重新挂载，这里同时保证打开期间同步带来新数据时也会刷新。
  useEffect(() => {
    try {
      setProblemCount(countProblems());
    } catch {
      setProblemCount(0);
    }
  }, [refreshVersion]);

  return (
    <View
      style={[
        applicationStyles.absoluteFill,
        { zIndex: 100, elevation: 100 },
      ]}>
      <TouchableOpacity
        style={{ flex: 1, backgroundColor: DRAWER_COLORS.backdrop }}
        onPress={onClose}
        activeOpacity={1}
        accessibilityLabel="关闭学科与学生抽屉"
      />
      <View
        style={{
          position: 'absolute',
          top: 0,
          bottom: 0,
          left: 0,
          width: '80%',
          backgroundColor: DRAWER_COLORS.background,
          // 面板背景仍铺满整条边，只把内容推进安全区，这样状态栏下方不会露出
          // 一道背景色断层。左侧 inset 针对刘海横屏，底部针对手势条。
          paddingLeft: SPACING.large + safeAreaInsets.left,
          paddingRight: SPACING.large,
          paddingTop: SPACING.large + safeAreaInsets.top,
          paddingBottom: SPACING.medium + safeAreaInsets.bottom,
          ...FLOATING_SHADOW,
        }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: SPACING.medium,
            marginBottom: SPACING.medium,
          }}>
          <BrandLogo size={40} />
          <View style={{ flex: 1 }}>
            <Text
              style={{
                color: DRAWER_COLORS.text,
                fontSize: FONT_SIZE.label,
                fontWeight: '700',
              }}>
              错题工作台
            </Text>
            <Text
              style={{
                color: DRAWER_COLORS.textSubtle,
                fontSize: FONT_SIZE.note,
                marginTop: 2,
              }}>
              我的学习
            </Text>
          </View>
          <TouchableOpacity
            onPress={onClose}
            activeOpacity={0.8}
            accessibilityLabel="关闭抽屉"
            style={{
              width: 32,
              height: 32,
              borderRadius: 16,
              backgroundColor: DRAWER_COLORS.backgroundElevated,
              alignItems: 'center',
              justifyContent: 'center',
            }}>
            <Text
              style={{ color: DRAWER_COLORS.textSubtle, fontSize: 16 }}>
              ✕
            </Text>
          </TouchableOpacity>
        </View>

        <ScrollView
          style={{ flex: 1 }}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: SPACING.medium }}>
          <DrawerSectionLabel title="家庭成员切换" />
          {studentChoices.map(choice => (
            <DrawerChoiceRow
              key={choice.identifier}
              choice={choice}
              dimensionKind="student"
              isSelected={activeStudentId === choice.identifier}
              onPress={() => {
                setActiveStudentId(choice.identifier);
                onClose();
              }}
              onOpenImageViewer={onOpenImageViewer}
            />
          ))}
          {students.length === 0 ? (
            <EmptyProfileHint text="还没有学生档案，点下方「新增学生」即可创建。" />
          ) : null}
          <DrawerAddRow label="新增学生" onPress={onManageDimensions} />

          <DrawerSectionLabel title="学科" />
          {subjectChoices.map(choice => (
            <DrawerChoiceRow
              key={choice.identifier}
              choice={choice}
              dimensionKind="subject"
              isSelected={activeSubjectId === choice.identifier}
              onPress={() => {
                setActiveSubjectId(choice.identifier);
                onClose();
              }}
              onOpenImageViewer={onOpenImageViewer}
            />
          ))}
          {subjects.length === 0 ? (
            <EmptyProfileHint text="还没有学科档案，点下方「新增科目」即可创建。" />
          ) : null}
          <DrawerAddRow label="新增科目" onPress={onManageDimensions} />
        </ScrollView>

        <View
          style={{
            borderTopWidth: 1,
            borderTopColor: DRAWER_COLORS.border,
            paddingTop: SPACING.medium,
            marginTop: SPACING.small,
          }}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: SPACING.small,
            }}>
            <View
              style={{
                width: 7,
                height: 7,
                borderRadius: 4,
                backgroundColor: synchronizationDotColor(
                  synchronization.tone,
                ),
              }}
            />
            <Text
              style={{
                color: DRAWER_COLORS.textSubtle,
                fontSize: FONT_SIZE.note,
              }}>
              {synchronization.label}
            </Text>
          </View>
          <Text
            style={{
              color: DRAWER_COLORS.muted,
              fontSize: FONT_SIZE.note,
              marginTop: SPACING.tiny,
            }}>
            {describeDrawerProblemCount(problemCount)}
          </Text>
        </View>
      </View>
    </View>
  );
}
