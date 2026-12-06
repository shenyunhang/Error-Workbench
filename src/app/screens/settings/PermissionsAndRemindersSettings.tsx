import React from 'react';
import { SectionTitle } from '../../components';
import PermissionCenter from '../../PermissionCenter';
import { ReviewReminderCard } from '../../ReviewReminderCard';

interface PermissionsAndRemindersSettingsProps {
  isDarkMode: boolean;
  onMessage: (message: string) => void;
}

export default function PermissionsAndRemindersSettings({
  isDarkMode,
  onMessage,
}: PermissionsAndRemindersSettingsProps) {
  return (
    <>
      <PermissionCenter isDarkMode={isDarkMode} />
      <SectionTitle isDarkMode={isDarkMode}>复习提醒</SectionTitle>
      <ReviewReminderCard isDarkMode={isDarkMode} onMessage={onMessage} />
    </>
  );
}
