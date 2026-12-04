/* eslint-disable react-native/no-inline-styles -- 摘要条按钮随主题色动态着色。 */
import React from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import {
  buildStudentDrawerChoices,
  buildSubjectDrawerChoices,
  describeActiveDimensionChoice,
} from '../feature/dimensions/dimensionAppearance';
import { Card, usePalette } from './components';
import { useDimensions } from './DimensionContext';
import { FONT_SIZE, RADIUS, SPACING } from './theme';

/**
 * 三个主 tab 顶部只显示「当前划分」的只读摘要，不再在这里选择学生与学科。
 * 切换统一交给侧滑抽屉；标签由抽屉的同一份选项列表生成，两处不会写出不同文案。
 * 整块可点：录入归属取决于当前划分，用户既要看得见也要能立刻改。
 */
export function DimensionSummaryBar({
  isDarkMode,
  onOpenDimensionDrawer,
}: {
  isDarkMode: boolean;
  onOpenDimensionDrawer: () => void;
}): React.ReactElement {
  const { students, subjects, activeStudentId, activeSubjectId } =
    useDimensions();
  const palette = usePalette(isDarkMode);

  const studentLabel = describeActiveDimensionChoice(
    buildStudentDrawerChoices(students),
    activeStudentId,
  );
  const subjectLabel = describeActiveDimensionChoice(
    buildSubjectDrawerChoices(subjects),
    activeSubjectId,
  );

  return (
    <View
      style={{
        marginHorizontal: SPACING.large,
        marginBottom: SPACING.medium,
      }}>
      <Card isDarkMode={isDarkMode} compact>
        <TouchableOpacity
          onPress={onOpenDimensionDrawer}
          activeOpacity={0.8}
          accessibilityLabel="打开学科与学生抽屉"
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: SPACING.small,
          }}>
          <View
            style={{
              width: 30,
              height: 30,
              borderRadius: RADIUS.small,
              backgroundColor: palette.primarySoft,
              alignItems: 'center',
              justifyContent: 'center',
            }}>
            <Text style={{ color: palette.primary, fontSize: 16 }}>☰</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text
              style={{
                color: palette.mutedText,
                fontSize: FONT_SIZE.caption,
              }}>
              当前划分
            </Text>
            <Text
              numberOfLines={1}
              style={{
                color: palette.text,
                fontSize: FONT_SIZE.label,
                fontWeight: '600',
                marginTop: 2,
              }}>
              {studentLabel} · {subjectLabel}
            </Text>
          </View>
          <Text
            style={{
              color: palette.mutedText,
              fontSize: FONT_SIZE.note,
            }}>
            切换 ›
          </Text>
        </TouchableOpacity>
      </Card>
    </View>
  );
}
