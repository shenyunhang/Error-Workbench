import React, { useCallback, useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import {
  getWorkbenchStatistics,
  getSetting,
  getDeviceIdentifier,
} from '../../data/database/repository';
import { SCHEMA_VERSION } from '../../data/database/schema';
import type {
  CaptureScope,
  CaptureSource,
} from '../../feature/capture/capturePipeline';
import {
  inspectCloudConfiguration,
  type CloudConfigurationStatus,
} from '../../feature/artificial_intelligence/cloudConfiguration';
import { readCaptureTimeoutSeconds } from '../../feature/settings/capturePreferences';
import {
  countPermissionsNeedingAction,
  readPermissionReport,
  type PermissionReport,
} from '../../platform/permissions';
import type { AutomaticUpdateViewState } from '../useAutomaticUpdate';
import {
  ActionButton,
  Card,
  ChoiceChip,
  MessageText,
  SectionTitle,
  StatusLine,
  usePalette,
} from '../components';
import { applicationStyles } from '../styles';

interface HomeScreenProps {
  isDarkMode: boolean;
  isCapturing: boolean;
  captureElapsedSeconds: number;
  capturePhase: 'idle' | 'camera' | 'cloud' | 'quick';
  canCancelCapture: boolean;
  onCancelCapture: () => void;
  refreshVersion: number;
  onCapture: (
    source: CaptureSource,
    skipReview: boolean,
    scope: CaptureScope,
  ) => void;
  onMessage: (message: string) => void;
  onOpenPermissionGuide: () => void;
  onOpenProviderSettings: () => void;
  onManualCapture: (source: CaptureSource, scope: CaptureScope) => void;
  automaticUpdate: AutomaticUpdateViewState;
}

interface Statistics {
  totalProblems: number;
  dueReviews: number;
  reviewedToday: number;
  masteryDistribution: number[];
}

function describeAutomaticUpdatePhase(
  automaticUpdate: AutomaticUpdateViewState,
): string {
  if (automaticUpdate.phase === 'checking') {
    return '正在检查 GitHub 最新版本…';
  }
  if (automaticUpdate.phase === 'downloading') {
    return automaticUpdate.progressPercent === null
      ? '正在下载更新包…'
      : `正在下载更新包… ${automaticUpdate.progressPercent}%`;
  }
  if (automaticUpdate.release !== null) {
    return `发现 ${automaticUpdate.release.versionName}（${automaticUpdate.release.tagName}）`;
  }
  if (automaticUpdate.phase === 'installed') {
    return '已唤起系统安装器';
  }
  if (automaticUpdate.phase === 'failed') {
    return '上次检查或下载失败';
  }
  return '已开启：冷启动 / 回前台自动检查';
}

export default function HomeScreen({
  isDarkMode,
  isCapturing,
  captureElapsedSeconds,
  capturePhase,
  canCancelCapture,
  onCancelCapture,
  refreshVersion,
  onCapture,
  onMessage,
  onOpenPermissionGuide,
  onOpenProviderSettings,
  onManualCapture,
  automaticUpdate,
}: HomeScreenProps) {
  const palette = usePalette(isDarkMode);
  const [captureScope, setCaptureScope] =
    useState<CaptureScope>('incorrect-only');
  const [statistics, setStatistics] = useState<Statistics | null>(null);
  const [deviceIdentifier, setDeviceIdentifier] = useState('');
  const [installedVersionCode, setInstalledVersionCode] = useState('1');
  const [permissionReport, setPermissionReport] =
    useState<PermissionReport | null>(null);
  const [cloudStatus, setCloudStatus] =
    useState<CloudConfigurationStatus | null>(null);
  const [captureTimeoutSeconds, setCaptureTimeoutSeconds] = useState(60);

  const refresh = useCallback(() => {
    try {
      setStatistics(getWorkbenchStatistics());
      setDeviceIdentifier(getDeviceIdentifier());
      setInstalledVersionCode(getSetting('current_version_code') ?? '1');
      setCaptureTimeoutSeconds(readCaptureTimeoutSeconds());
    } catch (error) {
      onMessage(error instanceof Error ? error.message : '读取统计失败');
    }
  }, [onMessage]);

  useEffect(() => {
    refresh();
  }, [refresh, refreshVersion]);

  // 权限检查与首屏渲染解耦：只读、异步、失败静默忽略，绝不阻塞启动。
  useEffect(() => {
    let isMounted = true;
    readPermissionReport()
      .then(report => {
        if (isMounted) {
          setPermissionReport(report);
        }
      })
      .catch(() => undefined);
    inspectCloudConfiguration()
      .then(status => {
        if (isMounted) {
          setCloudStatus(status);
        }
      })
      .catch(() => undefined);
    return () => {
      isMounted = false;
    };
  }, [refreshVersion]);

  const isUpdateAvailable = automaticUpdate.release !== null;
  const permissionActionCount = countPermissionsNeedingAction(permissionReport);
  const isCloudConfigured = cloudStatus?.isReady !== false;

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

      {permissionActionCount > 0 ? (
        <Card isDarkMode={isDarkMode}>
          <Text style={[applicationStyles.label, { color: palette.text }]}>
            有 {permissionActionCount} 项权限建议开启
          </Text>
          <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
            没权限也能正常打开 App、查看本地错题库、复习和导出备份。权限只影响拍照录入、局域网同步与版本更新，按需开启即可。
          </Text>
          <ActionButton
            label="查看权限引导"
            onPress={onOpenPermissionGuide}
            tone="secondary"
            isDarkMode={isDarkMode}
          />
        </Card>
      ) : null}

      {cloudStatus?.isReady === false ? (
        <Card isDarkMode={isDarkMode}>
          <Text style={[applicationStyles.label, { color: palette.text }]}>
            云端模型未配置，自动识别暂不可用
          </Text>
          <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
            {cloudStatus.message}
          </Text>
          <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
            现在也能拍照：照片会保留并进入手动录入校对页，填好题干就能入库，不会出现「拍照后没反应」。
          </Text>
          <ActionButton
            label="去设置配置模型并测试连通性"
            onPress={onOpenProviderSettings}
          />
        </Card>
      ) : null}

      <Card isDarkMode={isDarkMode}>
        <StatusLine label="本地数据库" value={`schema ${SCHEMA_VERSION}`} isDarkMode={isDarkMode} />
        <StatusLine
          label="云端模型"
          value={
            cloudStatus === null
              ? '检查中'
              : cloudStatus.isReady
                ? cloudStatus.modelName ?? '已就绪'
                : '未配置'
          }
          isDarkMode={isDarkMode}
        />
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
          label="自动更新"
          value={describeAutomaticUpdatePhase(automaticUpdate)}
          isDarkMode={isDarkMode}
        />
      </Card>

      {automaticUpdate.message !== null ? (
        <MessageText
          isDarkMode={isDarkMode}
          tone={automaticUpdate.phase === 'failed' ? 'error' : 'normal'}>
          {automaticUpdate.message}
        </MessageText>
      ) : null}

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
      <Card isDarkMode={isDarkMode}>
        <Text style={[applicationStyles.label, { color: palette.text }]}>
          识别范围
        </Text>
        <View style={applicationStyles.chipRow}>
          <ChoiceChip
            label="只收错题"
            isSelected={captureScope === 'incorrect-only'}
            onPress={() => setCaptureScope('incorrect-only')}
            isDarkMode={isDarkMode}
          />
          <ChoiceChip
            label="整页全部"
            isSelected={captureScope === 'entire-page'}
            onPress={() => setCaptureScope('entire-page')}
            isDarkMode={isDarkMode}
          />
        </View>
        <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
          {captureScope === 'incorrect-only'
            ? '按每个可独立判分的格子或填空拆成独立题目，只保存学生答错、有批改标记或与答案不一致的项目。'
            : '按每个格子或填空拆成独立题目，整页全部保存，答对的也入库；一页 24 格就是 24 道题，并归到同一大题下。'}
        </Text>
      </Card>
      {isCapturing ? (
        <Card isDarkMode={isDarkMode}>
          <Text style={[applicationStyles.label, { color: palette.text }]}>
            {capturePhase === 'camera'
              ? '正在打开相机…'
              : capturePhase === 'quick'
                ? '正在识别并直接入库…'
                : '正在调用云端模型分割并识别题目…'}
          </Text>
          <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
            {`已用时 ${captureElapsedSeconds} 秒${
              capturePhase === 'cloud' || capturePhase === 'quick'
                ? ` · 上限 ${captureTimeoutSeconds} 秒`
                : ''
            }`}
          </Text>
          <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
            推理型视觉模型可能较慢；超时后照片会保留并退回手动录入。不想等可以直接取消，或改用下面的「手动录入」。
          </Text>
          {canCancelCapture ? (
            <ActionButton
              label="取消识别（不写入任何题目）"
              onPress={onCancelCapture}
              tone="secondary"
            />
          ) : null}
        </Card>
      ) : null}
      <ActionButton
        label="拍照录入（校对后入库）"
        onPress={() => onCapture('camera', false, captureScope)}
        disabled={isCapturing}
      />
      <ActionButton
        label="从相册录入（支持整页多题）"
        onPress={() => onCapture('library', false, captureScope)}
        disabled={isCapturing}
        tone="secondary"
      />
      <ActionButton
        label="快速录入（跳过人工校对，需云端模型）"
        onPress={() => onCapture('camera', true, captureScope)}
        disabled={isCapturing}
        tone="secondary"
      />
      <SectionTitle isDarkMode={isDarkMode}>手动录入（不调用云端模型）</SectionTitle>
      <ActionButton
        label="拍照后手动填写题目"
        onPress={() => onManualCapture('camera', captureScope)}
        disabled={isCapturing}
        tone="secondary"
      />
      <ActionButton
        label="从相册选图后手动填写题目"
        onPress={() => onManualCapture('library', captureScope)}
        disabled={isCapturing}
        tone="secondary"
      />
      <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
        {isCloudConfigured
          ? '手动录入不发送任何图片到云端，适合只想留底、或云端识别结果不理想时使用。'
          : '云端模型未配置时，点上面的「拍照录入」也会自动进入手动模式，照片不会丢失。'}
      </Text>

      <SectionTitle isDarkMode={isDarkMode}>版本更新</SectionTitle>
      <ActionButton
        label={automaticUpdate.isBusy ? '处理中…' : '立即检查 GitHub 最新版本'}
        onPress={automaticUpdate.checkNow}
        disabled={automaticUpdate.isBusy}
      />
      {isUpdateAvailable ? (
        <ActionButton
          label={
            automaticUpdate.phase === 'downloading'
              ? `下载中… ${automaticUpdate.progressPercent ?? 0}%`
              : `下载并安装 ${automaticUpdate.release?.versionName ?? ''}`
          }
          onPress={automaticUpdate.installNow}
          disabled={automaticUpdate.isBusy}
          tone="secondary"
        />
      ) : null}
      {isUpdateAvailable ? (
        <ActionButton
          label="跳过此版本"
          onPress={automaticUpdate.skipRelease}
          disabled={automaticUpdate.isBusy}
          tone="secondary"
        />
      ) : null}
      <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
        默认开启自动更新：冷启动、回到前台或长时间使用时按间隔检查 GitHub 最新 Release，在 WiFi 下自动下载并校验 SHA-256 后唤起系统安装器。可在设置页关闭，或改为手动下载。
      </Text>

      <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
        题目原图会发送给你配置的云端模型；已入库的错题、复习记录与解析保存在本机，可离线查阅。局域网同步与本机备份都不经过任何服务器。
      </Text>
    </ScrollView>
  );
}
