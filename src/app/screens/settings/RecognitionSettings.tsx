import React, { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import {
  CAPTURE_TIMEOUT_SECONDS_OPTIONS,
  DEFAULT_CAPTURE_TIMEOUT_SECONDS,
  readCaptureTimeoutSeconds,
  saveCaptureTimeoutSeconds,
} from '../../../feature/settings/capturePreferences';
import {
  Card,
  ChoiceChip,
  SectionTitle,
  StatusLine,
  usePalette,
} from '../../components';
import { HandwritingRemovalSettingsCard } from '../../HandwritingRemovalSettingsCard';
import { applicationStyles } from '../../styles';

interface RecognitionSettingsProps {
  isDarkMode: boolean;
  onMessage: (message: string) => void;
}

export default function RecognitionSettings({
  isDarkMode,
  onMessage,
}: RecognitionSettingsProps) {
  const palette = usePalette(isDarkMode);
  const [captureTimeoutSeconds, setCaptureTimeoutSeconds] = useState(
    DEFAULT_CAPTURE_TIMEOUT_SECONDS,
  );

  useEffect(() => {
    setCaptureTimeoutSeconds(readCaptureTimeoutSeconds());
  }, []);

  const handleChangeCaptureTimeout = useCallback(
    (seconds: number) => {
      try {
        saveCaptureTimeoutSeconds(seconds);
        setCaptureTimeoutSeconds(seconds);
        onMessage(`识别超时已设为 ${seconds} 秒`);
      } catch (error) {
        onMessage(error instanceof Error ? error.message : '保存识别超时失败');
      }
    },
    [onMessage],
  );

  return (
    <>
      <SectionTitle isDarkMode={isDarkMode}>去手写（实验）</SectionTitle>
      <HandwritingRemovalSettingsCard isDarkMode={isDarkMode} onMessage={onMessage} />

      <SectionTitle isDarkMode={isDarkMode}>识别超时</SectionTitle>
      <Card isDarkMode={isDarkMode}>
        <StatusLine
          label="当前上限"
          value={`${captureTimeoutSeconds} 秒`}
          isDarkMode={isDarkMode}
        />
        <View style={applicationStyles.chipRow}>
          {CAPTURE_TIMEOUT_SECONDS_OPTIONS.map(seconds => (
            <ChoiceChip
              key={seconds}
              label={`${seconds} 秒`}
              isSelected={captureTimeoutSeconds === seconds}
              onPress={() => handleChangeCaptureTimeout(seconds)}
              isDarkMode={isDarkMode}
            />
          ))}
        </View>
        <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
          推理型视觉模型整页识别较慢，可调长上限；等待期间录入页会显示已用时与进度条，并可随时点「取消识别」。超时后照片保留并退回手动录入，不会丢图。此设置只保存在本机，不参与局域网同步。
        </Text>
      </Card>
    </>
  );
}
