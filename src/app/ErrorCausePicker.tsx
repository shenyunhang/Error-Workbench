import React from 'react';
import { Text, View } from 'react-native';
import {
  ERROR_CAUSE_CATEGORIES,
  UNCATEGORIZED_ERROR_CAUSE_LABEL,
  describeErrorCauseCategory,
  getErrorCauseDefinition,
  type ErrorCauseCategory,
} from '../feature/error_cause/errorCauseCategory';
import { ChoiceChip, Pill, usePalette } from './components';
import { applicationStyles } from './styles';

interface ErrorCausePickerProps {
  heading?: string;
  /** undefined 表示一项都不选中（例如批量面板里的「不修改」）。 */
  value: ErrorCauseCategory | null | undefined;
  onChange: (value: ErrorCauseCategory | null) => void;
  isDarkMode: boolean;
}

/** 错因分类单选：七个固定分类 + 「未归类」，选中项高亮。 */
export function ErrorCausePicker({
  heading = '错因分类',
  value,
  onChange,
  isDarkMode,
}: ErrorCausePickerProps) {
  const palette = usePalette(isDarkMode);
  return (
    <View style={applicationStyles.stackTight}>
      <Text style={[applicationStyles.label, { color: palette.textSubtle }]}>
        {heading}
      </Text>
      <View style={applicationStyles.chipRow}>
        {ERROR_CAUSE_CATEGORIES.map(definition => (
          <ChoiceChip
            key={definition.key}
            label={definition.label}
            isSelected={value === definition.key}
            onPress={() => onChange(definition.key)}
            isDarkMode={isDarkMode}
          />
        ))}
        <ChoiceChip
          label={UNCATEGORIZED_ERROR_CAUSE_LABEL}
          isSelected={value === null}
          onPress={() => onChange(null)}
          isDarkMode={isDarkMode}
        />
      </View>
    </View>
  );
}

/** 只读错因标签：已归类时用分类语义色，未归类时用中性色。 */
export function ErrorCausePill({
  category,
  isDarkMode,
}: {
  category: ErrorCauseCategory | null;
  isDarkMode: boolean;
}) {
  return (
    <Pill
      label={describeErrorCauseCategory(category)}
      tone={category === null ? 'neutral' : getErrorCauseDefinition(category).tone}
      isDarkMode={isDarkMode}
    />
  );
}
