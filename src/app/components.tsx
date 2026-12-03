import React from 'react';
import {
  StyleProp,
  Text,
  TextInput,
  TextStyle,
  TouchableOpacity,
  View,
  ViewStyle,
} from 'react-native';
import {
  applicationStyles,
  resolvePalette,
  type ApplicationPalette,
} from './styles';

export function usePalette(isDarkMode: boolean): ApplicationPalette {
  return resolvePalette(isDarkMode);
}

interface CardProps {
  children: React.ReactNode;
  isDarkMode: boolean;
  style?: StyleProp<ViewStyle>;
}

export function Card({ children, isDarkMode, style }: CardProps) {
  const palette = usePalette(isDarkMode);
  return (
    <View
      style={[
        applicationStyles.card,
        { backgroundColor: palette.surface },
        style,
      ]}>
      {children}
    </View>
  );
}

interface ActionButtonProps {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  tone?: 'primary' | 'secondary' | 'danger';
  isDarkMode?: boolean;
  style?: StyleProp<ViewStyle>;
}

export function ActionButton({
  label,
  onPress,
  disabled = false,
  tone = 'primary',
  isDarkMode = false,
  style,
}: ActionButtonProps) {
  const palette = usePalette(isDarkMode);
  const backgroundColor =
    tone === 'secondary'
      ? palette.secondary
      : tone === 'danger'
        ? palette.danger
        : palette.primary;
  return (
    <TouchableOpacity
      style={[
        applicationStyles.button,
        { backgroundColor },
        disabled ? applicationStyles.buttonDisabled : null,
        style,
      ]}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button">
      <Text style={applicationStyles.buttonText}>{label}</Text>
    </TouchableOpacity>
  );
}

interface TextFieldProps {
  label?: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  multiline?: boolean;
  secureTextEntry?: boolean;
  keyboardType?: 'default' | 'numeric' | 'decimal-pad' | 'url';
  isDarkMode: boolean;
  style?: StyleProp<ViewStyle>;
}

export function TextField({
  label,
  value,
  onChangeText,
  placeholder,
  multiline = false,
  secureTextEntry = false,
  keyboardType = 'default',
  isDarkMode,
  style,
}: TextFieldProps) {
  const palette = usePalette(isDarkMode);
  const inputStyle: StyleProp<TextStyle> = [
    applicationStyles.input,
    multiline ? applicationStyles.inputMultiline : null,
    {
      backgroundColor: palette.inputBackground,
      borderColor: palette.border,
      color: palette.text,
    },
  ];
  const labelStyle = [
    applicationStyles.label,
    applicationStyles.fieldLabelSpacing,
    { color: palette.mutedText },
  ];

  return (
    <View style={style}>
      {label !== undefined ? (
        <Text style={labelStyle}>{label}</Text>
      ) : null}
      <TextInput
        style={inputStyle}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={palette.mutedText}
        multiline={multiline}
        secureTextEntry={secureTextEntry}
        keyboardType={keyboardType}
        autoCapitalize="none"
        autoCorrect={false}
      />
    </View>
  );
}

interface SectionTitleProps {
  children: React.ReactNode;
  isDarkMode: boolean;
}

export function SectionTitle({ children, isDarkMode }: SectionTitleProps) {
  const palette = usePalette(isDarkMode);
  return (
    <Text style={[applicationStyles.sectionTitle, { color: palette.text }]}>
      {children}
    </Text>
  );
}

interface StatusLineProps {
  label: string;
  value: string;
  isDarkMode: boolean;
}

export function StatusLine({ label, value, isDarkMode }: StatusLineProps) {
  const palette = usePalette(isDarkMode);
  return (
    <View style={applicationStyles.statusLine}>
      <Text style={[applicationStyles.label, { color: palette.mutedText }]}>
        {label}
      </Text>
      <Text
        style={[applicationStyles.value, { color: palette.text }]}
        numberOfLines={1}
        ellipsizeMode="middle">
        {value}
      </Text>
    </View>
  );
}

interface MessageTextProps {
  children: React.ReactNode;
  isDarkMode: boolean;
  tone?: 'normal' | 'error' | 'success';
}

export function MessageText({
  children,
  isDarkMode,
  tone = 'normal',
}: MessageTextProps) {
  const palette = usePalette(isDarkMode);
  const color =
    tone === 'error'
      ? '#DC2626'
      : tone === 'success'
        ? '#0F9D6E'
        : palette.mutedText;
  return <Text style={[applicationStyles.message, { color }]}>{children}</Text>;
}

interface ChoiceChipProps {
  label: string;
  isSelected: boolean;
  onPress: () => void;
  isDarkMode: boolean;
}

interface CompactButtonProps {
  label: string;
  onPress: () => void;
  isDarkMode: boolean;
  disabled?: boolean;
  isActive?: boolean;
}

/** 题界微调、会话切换等密集操作，避免占用整行的主按钮。 */
export function CompactButton({
  label,
  onPress,
  isDarkMode,
  disabled = false,
  isActive = false,
}: CompactButtonProps) {
  const palette = usePalette(isDarkMode);
  return (
    <TouchableOpacity
      style={[
        applicationStyles.compactButton,
        {
          borderColor: isActive ? palette.primary : palette.border,
          backgroundColor: isActive ? palette.overlay : palette.surface,
        },
        disabled ? applicationStyles.compactButtonDisabled : null,
      ]}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button">
      <Text
        style={[applicationStyles.compactButtonText, { color: palette.text }]}>
        {label}
      </Text>
    </TouchableOpacity>
  );
}

export function ChoiceChip({
  label,
  isSelected,
  onPress,
  isDarkMode,
}: ChoiceChipProps) {
  const palette = usePalette(isDarkMode);
  const chipStyle = [
    applicationStyles.chip,
    {
      borderColor: isSelected ? palette.primary : palette.border,
      backgroundColor: isSelected ? palette.overlay : 'transparent',
    },
  ];
  return (
    <TouchableOpacity style={chipStyle} onPress={onPress}>
      <Text style={[applicationStyles.chipText, { color: palette.text }]}>
        {label}
      </Text>
    </TouchableOpacity>
  );
}

interface ToggleRowProps {
  label: string;
  description?: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
  isDarkMode: boolean;
}

export function ToggleRow({
  label,
  description,
  value,
  onValueChange,
  isDarkMode,
}: ToggleRowProps) {
  const palette = usePalette(isDarkMode);
  return (
    <TouchableOpacity
      style={applicationStyles.statusLine}
      onPress={() => onValueChange(!value)}>
      <View style={applicationStyles.flexFill}>
        <Text style={[applicationStyles.label, { color: palette.text }]}>
          {label}
        </Text>
        {description !== undefined ? (
          <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
            {description}
          </Text>
        ) : null}
      </View>
      <Text style={[applicationStyles.label, { color: palette.primary }]}>
        {value ? '已开启' : '已关闭'}
      </Text>
    </TouchableOpacity>
  );
}
