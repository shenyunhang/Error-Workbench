/* eslint-disable react-native/no-inline-styles -- 顶栏按钮与同步圆点随主题和同步状态动态着色。 */
import React from 'react';
import { Image, Text, TouchableOpacity, View } from 'react-native';
import {
  buildStudentSummaryChoices,
  buildSubjectDrawerChoices,
  type DrawerDimensionChoice,
} from '../feature/dimensions/dimensionAppearance';
import {
  describeDrawerSynchronization,
  type DrawerSynchronizationTone,
} from '../feature/dimensions/dimensionPresentation';
import { resolveProfilePhotoUri } from '../feature/dimensions/profilePhoto';
import { ProfilePhotoPressable } from './ProfilePhotoViewer';
import type { ImageViewerTarget } from './navigationStack';
import { usePalette } from './components';
import { useDimensions } from './DimensionContext';
import { BRAND_COLORS, SPACING, type ApplicationPalette } from './theme';

const MENU_BUTTON_SIZE = 44;
const SUBJECT_GLYPH_SIZE = 16;
const SYNCHRONIZATION_DOT_SIZE = 7;

function findActiveChoice(
  choices: readonly DrawerDimensionChoice[],
  identifier: string,
): DrawerDimensionChoice | null {
  return choices.find(choice => choice.identifier === identifier) ?? choices[0] ?? null;
}

function synchronizationDotColor(
  tone: DrawerSynchronizationTone,
  palette: ApplicationPalette,
): string {
  if (tone === 'success') {
    return BRAND_COLORS.mint;
  }
  if (tone === 'warning') {
    return palette.warning;
  }
  return palette.mutedText;
}

/** 两道横线、上长下短、左对齐的菜单图标。 */
function MenuGlyph({ color }: { color: string }): React.ReactElement {
  return (
    <View style={{ width: 18, gap: 5 }}>
      <View style={{ width: 18, height: 2.5, borderRadius: 2, backgroundColor: color }} />
      <View style={{ width: 11, height: 2.5, borderRadius: 2, backgroundColor: color }} />
    </View>
  );
}

/**
 * 三个主 tab 的顶栏：左边是圆形菜单按钮，右边大字写当前学生，小字写当前学科与同步状态。
 * 整行都能点，点了打开学科与学生侧滑抽屉；这里只读，不直接切换。
 * 标签与图标来自抽屉的同一份选项列表，两处不会写出不同文案。
 */
export function DimensionSummaryBar({
  isDarkMode,
  hasPairedPeers,
  lastSyncedAt,
  onOpenDimensionDrawer,
  onOpenImageViewer,
}: {
  isDarkMode: boolean;
  hasPairedPeers: boolean;
  lastSyncedAt: number | null;
  onOpenDimensionDrawer: () => void;
  /** 点当前学生头像放大档案照片；整行其它区域仍是打开抽屉。 */
  onOpenImageViewer: (target: ImageViewerTarget) => void;
}): React.ReactElement {
  const { students, subjects, activeStudentId, activeSubjectId } = useDimensions();
  const palette = usePalette(isDarkMode);

  const student = findActiveChoice(buildStudentSummaryChoices(students), activeStudentId);
  const subject = findActiveChoice(buildSubjectDrawerChoices(subjects), activeSubjectId);
  const synchronization = describeDrawerSynchronization(hasPairedPeers, lastSyncedAt);
  const dotColor = synchronizationDotColor(synchronization.tone, palette);
  const studentLabel = student?.label ?? '';
  const subjectLabel = subject?.label ?? '';
  const studentPhotoUri = resolveProfilePhotoUri(student?.photoSha256);

  return (
    <TouchableOpacity
      onPress={onOpenDimensionDrawer}
      activeOpacity={0.75}
      accessibilityRole="button"
      accessibilityLabel={`打开学科与学生抽屉，当前${studentLabel}，${subjectLabel}，${synchronization.label}`}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: SPACING.medium,
        paddingHorizontal: SPACING.large,
        paddingTop: SPACING.small,
        paddingBottom: SPACING.medium,
      }}>
      <View
        style={{
          width: MENU_BUTTON_SIZE,
          height: MENU_BUTTON_SIZE,
          borderRadius: MENU_BUTTON_SIZE / 2,
          backgroundColor: palette.surface,
          borderWidth: 1,
          borderColor: palette.border,
          alignItems: 'center',
          justifyContent: 'center',
        }}>
        <MenuGlyph color={palette.text} />
      </View>
      {studentPhotoUri !== null ? (
        <ProfilePhotoPressable
          photoSha256={student?.photoSha256}
          title={studentLabel}
          onOpenImageViewer={onOpenImageViewer}>
          <Image
            source={{ uri: studentPhotoUri }}
            resizeMode="cover"
            accessibilityLabel="当前学生头像"
            style={{
              width: 34,
              height: 34,
              borderRadius: 17,
              backgroundColor: palette.surface,
            }}
          />
        </ProfilePhotoPressable>
      ) : null}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          numberOfLines={1}
          style={{
            color: palette.text,
            fontSize: 19,
            lineHeight: 25,
            fontWeight: '800',
          }}>
          {studentLabel}
        </Text>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            marginTop: 1,
          }}>
          <View
            style={{
              width: SUBJECT_GLYPH_SIZE,
              height: SUBJECT_GLYPH_SIZE,
              alignItems: 'center',
              justifyContent: 'center',
            }}>
            <Text style={{ fontSize: 12, lineHeight: SUBJECT_GLYPH_SIZE, color: palette.mutedText }}>
              {subject?.glyph ?? ''}
            </Text>
            <View
              style={{
                position: 'absolute',
                right: -2,
                top: -1,
                width: SYNCHRONIZATION_DOT_SIZE,
                height: SYNCHRONIZATION_DOT_SIZE,
                borderRadius: SYNCHRONIZATION_DOT_SIZE / 2,
                backgroundColor: dotColor,
                borderWidth: 1.5,
                borderColor: palette.background,
              }}
            />
          </View>
          <Text
            numberOfLines={1}
            style={{ flexShrink: 1, color: palette.mutedText, fontSize: 13, lineHeight: 18 }}>
            {subjectLabel}
          </Text>
          <View style={{ width: 1, height: 11, backgroundColor: palette.borderStrong }} />
          <Text style={{ color: palette.mutedText, fontSize: 13, lineHeight: 18 }}>
            {synchronization.label} ›
          </Text>
        </View>
      </View>
    </TouchableOpacity>
  );
}
