/* eslint-disable react-native/no-inline-styles -- 筛选条与菜单按钮随主题色动态着色。 */
import React from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import {
  ALL_DIMENSIONS_SELECTION,
  UNCLASSIFIED_DIMENSION_SELECTION,
  UNCLASSIFIED_STUDENT_LABEL,
  UNCLASSIFIED_SUBJECT_LABEL,
} from '../feature/dimensions/dimensionConstants';
import { Card, ChoiceChip, usePalette } from './components';
import { useDimensions } from './DimensionContext';
import { applicationStyles } from './styles';
import { FONT_SIZE, RADIUS, SPACING } from './theme';

interface DimensionChoice {
  identifier: string;
  label: string;
}

function DimensionChipRow({
  title,
  choices,
  activeIdentifier,
  onSelect,
  isDarkMode,
}: {
  title: string;
  choices: readonly DimensionChoice[];
  activeIdentifier: string;
  onSelect: (identifier: string) => void;
  isDarkMode: boolean;
}): React.ReactElement {
  const palette = usePalette(isDarkMode);
  return (
    <View style={{ gap: SPACING.tiny, marginTop: SPACING.small }}>
      <Text style={{ color: palette.mutedText, fontSize: FONT_SIZE.note }}>
        {title}
      </Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: SPACING.small }}>
        {choices.map(choice => (
          <ChoiceChip
            key={choice.identifier}
            label={choice.label}
            isSelected={activeIdentifier === choice.identifier}
            onPress={() => onSelect(choice.identifier)}
            isDarkMode={isDarkMode}
          />
        ))}
      </ScrollView>
    </View>
  );
}

/**
 * 主 tab 顶部的统一筛选条：切换当前学生与当前学科。学生决定数据隔离范围，
 * 学科决定筛选范围；两者都支持「全部」和「未分类 / 未分配」。
 * 左侧菜单按钮打开侧滑抽屉，抽屉只列真实档案做快速切换，特殊筛选值仍留在本条里。
 */
export function DimensionFilterBar({
  isDarkMode,
  onOpenDimensionDrawer,
}: {
  isDarkMode: boolean;
  onOpenDimensionDrawer: () => void;
}): React.ReactElement {
  const {
    students,
    subjects,
    activeStudentId,
    activeSubjectId,
    setActiveStudentId,
    setActiveSubjectId,
  } = useDimensions();
  const palette = usePalette(isDarkMode);

  const studentChoices: DimensionChoice[] = [
    { identifier: ALL_DIMENSIONS_SELECTION, label: '全部学生' },
    ...students.map(profile => ({
      identifier: profile.id,
      label: profile.name,
    })),
    {
      identifier: UNCLASSIFIED_DIMENSION_SELECTION,
      label: UNCLASSIFIED_STUDENT_LABEL,
    },
  ];
  const subjectChoices: DimensionChoice[] = [
    { identifier: ALL_DIMENSIONS_SELECTION, label: '全部学科' },
    ...subjects.map(profile => ({
      identifier: profile.id,
      label: profile.name,
    })),
    {
      identifier: UNCLASSIFIED_DIMENSION_SELECTION,
      label: UNCLASSIFIED_SUBJECT_LABEL,
    },
  ];

  return (
    <View
      style={{
        marginHorizontal: SPACING.large,
        marginBottom: SPACING.medium,
      }}>
      <Card isDarkMode={isDarkMode} compact>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: SPACING.small,
          }}>
          <TouchableOpacity
            onPress={onOpenDimensionDrawer}
            activeOpacity={0.8}
            accessibilityLabel="打开学科与学生抽屉"
            style={{
              width: 30,
              height: 30,
              borderRadius: RADIUS.small,
              backgroundColor: palette.primarySoft,
              alignItems: 'center',
              justifyContent: 'center',
            }}>
            <Text style={{ color: palette.primary, fontSize: 16 }}>☰</Text>
          </TouchableOpacity>
          <Text
            style={[
              applicationStyles.sectionTitle,
              { color: palette.text, fontSize: FONT_SIZE.label, flex: 1 },
            ]}>
            当前划分
          </Text>
        </View>
        <DimensionChipRow
          title="学生"
          choices={studentChoices}
          activeIdentifier={activeStudentId}
          onSelect={setActiveStudentId}
          isDarkMode={isDarkMode}
        />
        <DimensionChipRow
          title="学科"
          choices={subjectChoices}
          activeIdentifier={activeSubjectId}
          onSelect={setActiveSubjectId}
          isDarkMode={isDarkMode}
        />
      </Card>
    </View>
  );
}
