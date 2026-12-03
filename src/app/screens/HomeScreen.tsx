import React, { useCallback, useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import {
  getWorkbenchStatistics,
  getSetting,
  getDeviceIdentifier,
} from '../../data/database/repository';
import { SCHEMA_VERSION } from '../../data/database/schema';
import type { CaptureSource } from '../../feature/capture/capturePipeline';
import {
  checkForApplicationUpdate,
  describeReleaseCheckResult,
  installApplicationUpdate,
} from '../../feature/update/updateFlow';
import type { ReleaseCheckResult } from '../../feature/update/releaseClient';
import {
  ActionButton,
  Card,
  MessageText,
  SectionTitle,
  StatusLine,
  usePalette,
} from '../components';
import { applicationStyles } from '../styles';

interface HomeScreenProps {
  isDarkMode: boolean;
  isCapturing: boolean;
  refreshVersion: number;
  onCapture: (source: CaptureSource, skipReview: boolean) => void;
  onMessage: (message: string) => void;
}

interface Statistics {
  totalProblems: number;
  dueReviews: number;
  reviewedToday: number;
  masteryDistribution: number[];
}

export default function HomeScreen({
  isDarkMode,
  isCapturing,
  refreshVersion,
  onCapture,
  onMessage,
}: HomeScreenProps) {
  const palette = usePalette(isDarkMode);
  const [statistics, setStatistics] = useState<Statistics | null>(null);
  const [deviceIdentifier, setDeviceIdentifier] = useState('');
  const [installedVersionCode, setInstalledVersionCode] = useState('1');
  const [updateResult, setUpdateResult] = useState<ReleaseCheckResult | null>(
    null,
  );
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);
  const [isInstalling, setIsInstalling] = useState(false);
  const [installMessage, setInstallMessage] = useState<string | null>(null);

  const refresh = useCallback(() => {
    try {
      setStatistics(getWorkbenchStatistics());
      setDeviceIdentifier(getDeviceIdentifier());
      setInstalledVersionCode(getSetting('current_version_code') ?? '1');
    } catch (error) {
      onMessage(error instanceof Error ? error.message : '读取统计失败');
    }
  }, [onMessage]);

  useEffect(() => {
    refresh();
  }, [refresh, refreshVersion]);

  const handleCheckUpdate = useCallback(async () => {
    setIsCheckingUpdate(true);
    try {
      const result = await checkForApplicationUpdate();
      setUpdateResult(result);
    } catch (error) {
      setUpdateResult({
        status: 'check-failed',
        reason: 'network-error',
        message: error instanceof Error ? error.message : '检查更新失败',
      });
    } finally {
      setIsCheckingUpdate(false);
    }
  }, []);

  const handleInstall = useCallback(async () => {
    if (updateResult?.status !== 'update-available') {
      return;
    }
    setIsInstalling(true);
    setInstallMessage('正在下载更新包…');
    try {
      const result = await installApplicationUpdate(
        updateResult.release,
        progress => {
          const percent =
            progress.totalBytes > 0
              ? Math.round((progress.bytesWritten / progress.totalBytes) * 100)
              : 0;
          setInstallMessage(`正在下载更新包… ${percent}%`);
        },
      );
      if (result.status === 'installed') {
        setInstallMessage('校验通过，已唤起系统安装器');
      } else if (result.status === 'permission-required') {
        setInstallMessage('请先允许「安装未知应用」，然后重新点击安装');
      } else if (result.status === 'checksum-mismatch') {
        setInstallMessage(
          `更新包 SHA-256 不匹配，已删除。期望 ${result.expected.slice(0, 12)}…，实际 ${result.actual.slice(0, 12)}…`,
        );
      } else {
        setInstallMessage(`下载失败：${result.message}`);
      }
    } catch (error) {
      setInstallMessage(error instanceof Error ? error.message : '安装失败');
    } finally {
      setIsInstalling(false);
    }
  }, [updateResult]);

  return (
    <ScrollView
      style={[applicationStyles.container, { backgroundColor: palette.background }]}
      contentContainerStyle={applicationStyles.content}>
      <Text style={[applicationStyles.title, { color: palette.text }]}>
        错题工作台
      </Text>
      <Text style={[applicationStyles.subtitle, { color: palette.mutedText }]}>
        Android 首期 · 本地数据 · 云端识别 · 局域网同步
      </Text>

      <Card isDarkMode={isDarkMode}>
        <StatusLine label="本地数据库" value={`schema ${SCHEMA_VERSION}`} isDarkMode={isDarkMode} />
        <StatusLine
          label="错题总数"
          value={statistics === null ? '读取中' : String(statistics.totalProblems)}
          isDarkMode={isDarkMode}
        />
        <StatusLine
          label="今日待复习"
          value={statistics === null ? '读取中' : String(statistics.dueReviews)}
          isDarkMode={isDarkMode}
        />
        <StatusLine
          label="今日已复习"
          value={statistics === null ? '读取中' : String(statistics.reviewedToday)}
          isDarkMode={isDarkMode}
        />
          <StatusLine
            label="本机标识"
            value={deviceIdentifier || '读取中'}
            isDarkMode={isDarkMode}
          />
          <StatusLine
            label="已安装版本"
            value={installedVersionCode}
            isDarkMode={isDarkMode}
          />
        <StatusLine
          label="更新检查"
          value={describeReleaseCheckResult(updateResult)}
          isDarkMode={isDarkMode}
        />
      </Card>

      {statistics !== null ? (
        <Card isDarkMode={isDarkMode}>
          <Text style={[applicationStyles.label, { color: palette.mutedText }]}>
            掌握度分布（0 → 5）
          </Text>
          <View style={applicationStyles.chipRow}>
            {statistics.masteryDistribution.map((count, level) => (
              <Text
                key={level}
                style={[applicationStyles.chipText, { color: palette.text }]}>
                {`${level} 级 ${count} 题`}
              </Text>
            ))}
          </View>
        </Card>
      ) : null}

      <SectionTitle isDarkMode={isDarkMode}>录入错题</SectionTitle>
      <ActionButton
        label={isCapturing ? '正在识别…' : '拍照录入（校对后入库）'}
        onPress={() => onCapture('camera', false)}
        disabled={isCapturing}
      />
      <ActionButton
        label="从相册录入（支持整页多题）"
        onPress={() => onCapture('library', false)}
        disabled={isCapturing}
        tone="secondary"
      />
      <ActionButton
        label="快速录入（跳过人工校对）"
        onPress={() => onCapture('camera', true)}
        disabled={isCapturing}
        tone="secondary"
      />

      <SectionTitle isDarkMode={isDarkMode}>版本更新</SectionTitle>
      <ActionButton
        label={isCheckingUpdate ? '检查中…' : '检查 GitHub 更新'}
        onPress={handleCheckUpdate}
        disabled={isCheckingUpdate}
      />
      {updateResult?.status === 'update-available' ? (
        <ActionButton
          label={isInstalling ? '处理中…' : `下载并安装 ${updateResult.release.versionName}`}
          onPress={handleInstall}
          disabled={isInstalling}
          tone="secondary"
        />
      ) : null}
      {installMessage !== null ? (
        <MessageText isDarkMode={isDarkMode}>{installMessage}</MessageText>
      ) : null}

      <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
        题目原图会发送给你配置的云端模型；已入库的错题、复习记录与解析保存在本机，可离线查阅。局域网同步与本机备份都不经过任何服务器。
      </Text>
    </ScrollView>
  );
}
