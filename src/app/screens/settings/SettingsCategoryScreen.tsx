import React from 'react';
import { ScrollView } from 'react-native';
import {
  ActionButton,
  PageHeader,
  usePalette,
} from '../../components';
import { applicationStyles } from '../../styles';
import {
  SETTINGS_ENTRIES,
  type SettingsCategoryKey,
} from '../../settingsCategories';
import type { AutomaticUpdateViewState } from '../../useAutomaticUpdate';
import CloudModelSettings from './CloudModelSettings';
import DeviceInformationSettings from './DeviceInformationSettings';
import GitHubUpdatesSettings from './GitHubUpdatesSettings';
import LocalBackupSettings from './LocalBackupSettings';
import PermissionsAndRemindersSettings from './PermissionsAndRemindersSettings';
import RecognitionSettings from './RecognitionSettings';

interface SettingsCategoryScreenProps {
  isDarkMode: boolean;
  category: SettingsCategoryKey;
  /** 由导航栈按真实来处生成。 */
  backLabel: string;
  onBack: () => void;
  onMessage: (message: string) => void;
  onAutomaticUpdateSettingsChanged: () => void;
  automaticUpdate: AutomaticUpdateViewState;
}

/** 设置分类的二级页外壳：返回入口、标题与内容分发都在这一层。 */
export default function SettingsCategoryScreen({
  isDarkMode,
  category,
  backLabel,
  onBack,
  onMessage,
  onAutomaticUpdateSettingsChanged,
  automaticUpdate,
}: SettingsCategoryScreenProps) {
  const palette = usePalette(isDarkMode);
  const definition = SETTINGS_ENTRIES.find(entry => entry.key === category);

  const renderContent = () => {
    switch (category) {
      case 'permissions-and-reminders':
        return (
          <PermissionsAndRemindersSettings
            isDarkMode={isDarkMode}
            onMessage={onMessage}
          />
        );
      case 'cloud-model':
        return <CloudModelSettings isDarkMode={isDarkMode} onMessage={onMessage} />;
      case 'recognition':
        return <RecognitionSettings isDarkMode={isDarkMode} onMessage={onMessage} />;
      case 'github-updates':
        return (
          <GitHubUpdatesSettings
            isDarkMode={isDarkMode}
            onMessage={onMessage}
            onAutomaticUpdateSettingsChanged={onAutomaticUpdateSettingsChanged}
            automaticUpdate={automaticUpdate}
          />
        );
      case 'local-backup':
        return <LocalBackupSettings isDarkMode={isDarkMode} onMessage={onMessage} />;
      case 'device-information':
        return <DeviceInformationSettings isDarkMode={isDarkMode} />;
    }
  };

  return (
    <ScrollView
      style={[applicationStyles.container, { backgroundColor: palette.background }]}
      contentContainerStyle={applicationStyles.content}>
      <ActionButton
        label={backLabel}
        onPress={onBack}
        tone="secondary"
        isDarkMode={isDarkMode}
      />
      <PageHeader
        title={definition?.title ?? '设置'}
        subtitle={definition?.description}
        isDarkMode={isDarkMode}
      />
      {renderContent()}
    </ScrollView>
  );
}
