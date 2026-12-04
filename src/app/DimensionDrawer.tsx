/* eslint-disable react-native/no-inline-styles -- 抽屉选中态随档案与同步状态动态着色。 */
import React, { useEffect, useState } from 'react';
import {
  BackHandler,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { countProblems } from '../data/database/repository';
import {
  describeDrawerProblemCount,
  describeDrawerSelectionHint,
  describeDrawerSynchronization,
  describeStudentDisplayName,
  type DrawerSynchronizationTone,
} from '../feature/dimensions/dimensionPresentation';
import {
  resolveStudentAvatar,
  resolveSubjectIcon,
} from '../feature/dimensions/dimensionAppearance';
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
  /** 「＋ 新增科目」跳到已有的档案划分页，不在抽屉里重复一套增删改。 */
  onManageDimensions: () => void;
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
  hint,
}: {
  title: string;
  hint: string | null;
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
      {hint !== null ? (
        <Text
          style={{
            color: DRAWER_COLORS.muted,
            fontSize: FONT_SIZE.caption,
            marginTop: SPACING.tiny,
          }}>
          {hint}
        </Text>
      ) : null}
    </View>
  );
}

function StudentRow({
  name,
  grade,
  avatarEmoji,
  avatarColor,
  isSelected,
  onPress,
}: {
  name: string;
  grade: string | null;
  avatarEmoji: string | null;
  avatarColor: string | null;
  isSelected: boolean;
  onPress: () => void;
}): React.ReactElement {
  const avatar = resolveStudentAvatar({ name, avatarEmoji, avatarColor });
  return (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.8}
      accessibilityLabel={`切换学生 ${name}`}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: 52,
        borderRadius: RADIUS.medium,
        borderWidth: isSelected ? 1 : 0,
        borderColor: DRAWER_COLORS.selectedStudentBorder,
        backgroundColor: isSelected
          ? DRAWER_COLORS.selectedStudent
          : 'transparent',
        paddingHorizontal: SPACING.medium,
        paddingVertical: SPACING.small,
        marginBottom: SPACING.tiny,
      }}>
      <View
        style={{
          width: 34,
          height: 34,
          borderRadius: 17,
          backgroundColor: avatar.backgroundColor,
          alignItems: 'center',
          justifyContent: 'center',
        }}>
        <Text
          style={{
            color: avatar.foregroundColor,
            fontSize: FONT_SIZE.label,
            fontWeight: '700',
          }}>
          {avatar.glyph}
        </Text>
      </View>
      <Text
        numberOfLines={1}
        style={{
          flex: 1,
          marginLeft: SPACING.medium,
          color: DRAWER_COLORS.text,
          fontSize: FONT_SIZE.label,
          fontWeight: isSelected ? '700' : '500',
        }}>
        {describeStudentDisplayName(name, grade)}
      </Text>
      {isSelected ? (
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

function SubjectRow({
  name,
  iconEmoji,
  iconColor,
  isSelected,
  onPress,
}: {
  name: string;
  iconEmoji: string | null;
  iconColor: string | null;
  isSelected: boolean;
  onPress: () => void;
}): React.ReactElement {
  const icon = resolveSubjectIcon({ name, iconEmoji, iconColor });
  return (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.8}
      accessibilityLabel={`切换学科 ${name}`}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: 46,
        borderRadius: RADIUS.medium,
        backgroundColor: isSelected
          ? DRAWER_COLORS.selectedSubject
          : 'transparent',
        paddingHorizontal: SPACING.medium,
        marginBottom: 2,
      }}>
      <View
        style={{
          width: 26,
          height: 26,
          borderRadius: RADIUS.small,
          backgroundColor: icon.backgroundColor,
          alignItems: 'center',
          justifyContent: 'center',
        }}>
        <Text style={{ fontSize: 15, textAlign: 'center' }}>
          {icon.glyph}
        </Text>
      </View>
      <Text
        numberOfLines={1}
        style={{
          flex: 1,
          marginLeft: SPACING.medium,
          color: isSelected ? DRAWER_COLORS.white : DRAWER_COLORS.textSubtle,
          fontSize: FONT_SIZE.label,
          fontWeight: isSelected ? '700' : '500',
        }}>
        {name}
      </Text>
    </TouchableOpacity>
  );
}

/**
 * 侧滑抽屉：按参考图把「家庭成员切换」与「学科列表」放在一起。
 * - 只列真实档案；「全部 / 未分类 / 未分配」仍由主 tab 筛选条负责，避免两处重复一套筛选逻辑。
 * - 头像与学科图标优先读数据库字段，字段为空（旧库升级或用户选「自动」）时按名称映射兜底。
 * - 抽屉是固定深色品牌面，明暗主题下视觉一致。
 */
export function DimensionDrawer({
  refreshVersion,
  hasPairedPeers,
  lastSyncedAt,
  onClose,
  onManageDimensions,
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
  const synchronization = describeDrawerSynchronization(
    hasPairedPeers,
    lastSyncedAt,
  );

  // 抽屉每次打开都会重新挂载，这里同时保证打开期间同步带来新数据时也会刷新。
  useEffect(() => {
    try {
      setProblemCount(countProblems());
    } catch {
      setProblemCount(0);
    }
  }, [refreshVersion]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        onClose();
        return true;
      },
    );
    return () => subscription.remove();
  }, [onClose]);

  const studentHint = describeDrawerSelectionHint(
    activeStudentId,
    '全部学生',
  );
  const subjectHint = describeDrawerSelectionHint(
    activeSubjectId,
    '全部学科',
  );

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
          paddingHorizontal: SPACING.large,
          paddingTop: SPACING.large,
          paddingBottom: SPACING.medium,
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
          <DrawerSectionLabel title="家庭成员切换" hint={studentHint} />
          {students.length === 0 ? (
            <Text
              style={{
                color: DRAWER_COLORS.textSubtle,
                fontSize: FONT_SIZE.note,
                paddingVertical: SPACING.medium,
              }}>
              还没有学生档案，可在设置页的「学科与学生」里新增。
            </Text>
          ) : (
            students.map(profile => (
              <StudentRow
                key={profile.id}
                name={profile.name}
                grade={profile.grade}
                avatarEmoji={profile.avatarEmoji}
                avatarColor={profile.avatarColor}
                isSelected={activeStudentId === profile.id}
                onPress={() => {
                  setActiveStudentId(profile.id);
                  onClose();
                }}
              />
            ))
          )}

          <DrawerSectionLabel title="学科" hint={subjectHint} />
          {subjects.length === 0 ? (
            <Text
              style={{
                color: DRAWER_COLORS.textSubtle,
                fontSize: FONT_SIZE.note,
                paddingVertical: SPACING.medium,
              }}>
              还没有学科档案。
            </Text>
          ) : (
            subjects.map(profile => (
              <SubjectRow
                key={profile.id}
                name={profile.name}
                iconEmoji={profile.iconEmoji}
                iconColor={profile.iconColor}
                isSelected={activeSubjectId === profile.id}
                onPress={() => {
                  setActiveSubjectId(profile.id);
                  onClose();
                }}
              />
            ))
          )}
          <TouchableOpacity
            onPress={onManageDimensions}
            activeOpacity={0.8}
            accessibilityLabel="新增科目"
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
              新增科目
            </Text>
          </TouchableOpacity>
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
