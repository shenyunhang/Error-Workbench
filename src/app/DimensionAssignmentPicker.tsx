import React from 'react';
import { ScrollView, Text, View } from 'react-native';
import { ChoiceChip, usePalette } from './components';
import { applicationStyles } from './styles';
import { SPACING } from './theme';

export interface DimensionChoice {
  /** null 表示「未分类 / 未分配」，对应数据库里的 NULL 归属。 */
  identifier: string | null;
  label: string;
}

/**
 * 单行横向可滚动的归属选择器。校对页按批次整批设置，详情页按单题修改，
 * 两处共用同一套交互与配色。
 */
export function DimensionAssignmentPicker({
  heading,
  choices,
  activeIdentifier,
  onSelect,
  isDarkMode,
}: {
  heading: string;
  choices: readonly DimensionChoice[];
  activeIdentifier: string | null;
  onSelect: (identifier: string | null) => void;
  isDarkMode: boolean;
}): React.ReactElement {
  const palette = usePalette(isDarkMode);
  return (
    <View style={{ marginBottom: SPACING.medium }}>
      <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
        {heading}
      </Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: SPACING.small, marginTop: SPACING.small }}>
        {choices.map(choice => (
          <ChoiceChip
            key={choice.identifier ?? 'unclassified'}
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
