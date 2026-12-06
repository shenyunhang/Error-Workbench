import React, { useEffect, useState } from 'react';
import {
  getDeviceIdentifier,
  getSetting,
} from '../../../data/database/repository';
import {
  Card,
  MessageText,
  SectionTitle,
  StatusLine,
} from '../../components';

interface DeviceInformationSettingsProps {
  isDarkMode: boolean;
}

export default function DeviceInformationSettings({
  isDarkMode,
}: DeviceInformationSettingsProps) {
  const [localInformation, setLocalInformation] = useState({
    deviceIdentifier: '',
    lastSynchronizationAt: '从未',
  });

  useEffect(() => {
    const lastSynchronization = getSetting('last_synchronization_at');
    setLocalInformation({
      deviceIdentifier: getDeviceIdentifier(),
      lastSynchronizationAt:
        lastSynchronization === null
          ? '从未'
          : new Date(Number(lastSynchronization)).toLocaleString(),
    });
  }, []);

  return (
    <>
      <SectionTitle isDarkMode={isDarkMode}>本机信息</SectionTitle>
      <Card isDarkMode={isDarkMode}>
        <StatusLine
          label="设备标识"
          value={localInformation.deviceIdentifier}
          isDarkMode={isDarkMode}
        />
        <StatusLine
          label="最近同步"
          value={localInformation.lastSynchronizationAt}
          isDarkMode={isDarkMode}
        />
        <MessageText isDarkMode={isDarkMode}>
          数据全部保存在本机，没有账号体系和云端数据库。API Key 只存系统钥匙串，不写入 SQLite，也不写同步日志；已配对设备之间会经加密会话同步凭据。
        </MessageText>
      </Card>
    </>
  );
}
