/* eslint-disable react-native/no-inline-styles -- 分类入口的图标底色、标题与箭头随主题语义色动态着色。 */
import React from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { PageHeader, Pill, usePalette } from '../components';
import { applicationStyles } from '../styles';
import {
  SETTINGS_ENTRIES,
  isSettingsCategoryKey,
  type SettingsCategoryKey,
} from '../settingsCategories';
import { describeAutomaticUpdateBadge } from '../updateStatus';
import type { AutomaticUpdateViewState } from '../useAutomaticUpdate';

interface SettingsScreenProps {
  isDarkMode: boolean;
  onOpenSynchronization: () => void;
  onOpenDimensionManagement: () => void;
  onOpenCategory: (category: SettingsCategoryKey) => void;
  automaticUpdate: AutomaticUpdateViewState;
}

/** 设置主页只列分类入口，具体内容各自进一个二级页。 */
export default function SettingsScreen({
  isDarkMode,
  onOpenSynchronization,
  onOpenDimensionManagement,
  onOpenCategory,
  automaticUpdate,
}: SettingsScreenProps) {
  const palette = usePalette(isDarkMode);
  const updateBadge = describeAutomaticUpdateBadge(automaticUpdate);

  return (
    <ScrollView
      style={[applicationStyles.container, { backgroundColor: palette.background }]}
      contentContainerStyle={applicationStyles.content}>
      <PageHeader
        title="设置"
        subtitle="按类别进入，每类设置单独一页"
        isDarkMode={isDarkMode}
      />
      {SETTINGS_ENTRIES.map(entry => (
        <TouchableOpacity
          key={entry.key}
          style={[
            applicationStyles.listItem,
            { backgroundColor: palette.surface, borderColor: palette.border },
          ]}
          activeOpacity={0.8}
          onPress={() => {
            if (entry.key === 'dimensions') {
              onOpenDimensionManagement();
            } else if (entry.key === 'synchronization') {
              onOpenSynchronization();
            } else if (isSettingsCategoryKey(entry.key)) {
              onOpenCategory(entry.key);
            }
          }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View
              style={{
                width: 34,
                height: 34,
                borderRadius: 17,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: palette.primarySoft,
              }}>
              <Text
                allowFontScaling={false}
                style={{ color: palette.primary, fontSize: 17 }}>
                {entry.icon}
              </Text>
            </View>
            <Text
              style={[
                applicationStyles.listItemTitle,
                applicationStyles.flexFill,
                { color: palette.text },
              ]}>
              {entry.title}
            </Text>
            {entry.key === 'github-updates' ? (
              <Pill
                label={updateBadge.label}
                tone={updateBadge.tone}
                isDarkMode={isDarkMode}
              />
            ) : null}
            <Text
              allowFontScaling={false}
              style={{ color: palette.mutedText, fontSize: 16 }}>
              ›
            </Text>
          </View>
          <Text style={[applicationStyles.listItemMeta, { color: palette.mutedText }]}>
            {entry.description}
          </Text>
        </TouchableOpacity>
      ))}
    </ScrollView>
  );
}
