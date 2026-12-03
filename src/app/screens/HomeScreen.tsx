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
import { useDimensions } from '../DimensionContext';
import {
  ActionButton,
  Banner,
  Card,
  ChoiceChip,
  MessageText,
  Pill,
  ProgressBar,
  QuickAction,
  ScreenHeader,
  SectionTitle,
  StatCard,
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

function describeCapturePhase(
  phase: 'idle' | 'camera' | 'cloud' | 'quick',
): string {
  if (phase === 'camera') {
    return '正在打开相机…';
  }
  if (phase === 'quick') {
    return '正在识别并直接入库…';
  }
  return '正在调用云端模型分割并识别题目…';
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
  const { selection, profilesVersion } = useDimensions();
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
  const [isLocalInformationExpanded, setIsLocalInformationExpanded] =
    useState(false);
  const [areMoreCaptureOptionsExpanded, setAreMoreCaptureOptionsExpanded] =
    useState(false);

  const refresh = useCallback(() => {
    try {
      setStatistics(getWorkbenchStatistics(selection));
      setDeviceIdentifier(getDeviceIdentifier());
      setInstalledVersionCode(getSetting('current_version_code') ?? '1');
      setCaptureTimeoutSeconds(readCaptureTimeoutSeconds());
    } catch (error) {
      onMessage(error instanceof Error ? error.message : '读取统计失败');
    }
  }, [onMessage, selection]);

  useEffect(() => {
    refresh();
  }, [refresh, refreshVersion, profilesVersion]);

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
  const masteredCount = statistics?.masteryDistribution[5] ?? 0;
  const captureProgress =
    captureTimeoutSeconds > 0
      ? captureElapsedSeconds / captureTimeoutSeconds
      : 0;

  return (
    <ScrollView
      style={[applicationStyles.container, { backgroundColor: palette.background }]}
      contentContainerStyle={applicationStyles.content}>
      <ScreenHeader
        title="错题工作台"
        subtitle="拍卷录题 · 智能拆题 · 间隔复习"
        badge="本机优先"
        isDarkMode={isDarkMode}
      />

      <ActionButton
        label="拍照录入错题"
        icon="◉"
        size="large"
        onPress={() => onCapture('camera', false, captureScope)}
        disabled={isCapturing}
        isDarkMode={isDarkMode}
      />
      <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
        支持拍照 / 相册 · 整页多题按最小判分单位拆分 · 校对后入库
      </Text>

      <View style={applicationStyles.statsGrid}>
        <StatCard
          label="累计错题"
          value={statistics === null ? '—' : statistics.totalProblems}
          icon="▤"
          tone="primary"
          isDarkMode={isDarkMode}
        />
        <StatCard
          label="今日待练"
          value={statistics === null ? '—' : statistics.dueReviews}
          icon="◎"
          tone="danger"
          isDarkMode={isDarkMode}
        />
        <StatCard
          label="已掌握"
          value={statistics === null ? '—' : masteredCount}
          icon="✓"
          tone="success"
          isDarkMode={isDarkMode}
        />
        <StatCard
          label="今日复习"
          value={statistics === null ? '—' : statistics.reviewedToday}
          icon="↻"
          tone="info"
          isDarkMode={isDarkMode}
        />
      </View>

      {permissionActionCount > 0 ? (
        <Card isDarkMode={isDarkMode} tone="warning" compact>
          <View style={applicationStyles.statusLine}>
            <Text style={[applicationStyles.label, applicationStyles.flexFill, { color: palette.text }]}>
              有 {permissionActionCount} 项权限建议开启
            </Text>
            <Pill label="可选" tone="warning" isDarkMode={isDarkMode} />
          </View>
          <Text style={[applicationStyles.note, { color: palette.textSubtle }]}>
            没权限也能打开 App、查看错题库、复习和导出备份。权限只影响拍照录入、局域网同步与版本更新。
          </Text>
          <ActionButton
            label="查看权限引导"
            onPress={onOpenPermissionGuide}
            tone="secondary"
            size="small"
            isDarkMode={isDarkMode}
          />
        </Card>
      ) : null}

      {cloudStatus?.isReady === false ? (
        <Card isDarkMode={isDarkMode} tone="info" compact>
          <View style={applicationStyles.statusLine}>
            <Text style={[applicationStyles.label, applicationStyles.flexFill, { color: palette.text }]}>
              云端模型未配置
            </Text>
            <Pill label="可手动录入" tone="info" isDarkMode={isDarkMode} />
          </View>
          <Text style={[applicationStyles.note, { color: palette.textSubtle }]}>
            {cloudStatus.message} 现在也能拍照：照片会保留并进入手动录入校对页，填好题干就能入库。
          </Text>
          <ActionButton
            label="去配置模型并测试连通性"
            onPress={onOpenProviderSettings}
            size="small"
            isDarkMode={isDarkMode}
          />
        </Card>
      ) : null}

      <SectionTitle isDarkMode={isDarkMode}>识别范围</SectionTitle>
      <Card isDarkMode={isDarkMode}>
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
        <Banner tone="neutral" icon="✦" isDarkMode={isDarkMode}>
          {captureScope === 'incorrect-only'
            ? '按每个可独立判分的格子或填空拆成独立题目，只保存学生答错、有批改标记或与答案不一致的项目。'
            : '按每个格子或填空拆成独立题目，整页全部保存，答对的也入库；一页 24 格就是 24 道题，并归到同一大题下。'}
        </Banner>
      </Card>

      {isCapturing ? (
        <Card isDarkMode={isDarkMode} tone="primary">
          <View style={applicationStyles.statusLine}>
            <Text style={[applicationStyles.label, applicationStyles.flexFill, { color: palette.text }]}>
              {describeCapturePhase(capturePhase)}
            </Text>
            <Pill label="进行中" tone="primary" isDarkMode={isDarkMode} />
          </View>
          <Text style={[applicationStyles.note, { color: palette.textSubtle }]}>
            {`已用时 ${captureElapsedSeconds} 秒${
              capturePhase === 'cloud' || capturePhase === 'quick'
                ? ` · 上限 ${captureTimeoutSeconds} 秒`
                : ''
            }`}
          </Text>
          {capturePhase === 'cloud' || capturePhase === 'quick' ? (
            <ProgressBar
              progress={captureProgress}
              tone="primary"
              isDarkMode={isDarkMode}
            />
          ) : null}
          <Text style={[applicationStyles.note, { color: palette.textSubtle }]}>
            推理型视觉模型可能较慢；超时后照片会保留并退回手动录入。不想等可以直接取消。
          </Text>
          {canCancelCapture ? (
            <ActionButton
              label="取消识别（不写入任何题目）"
              onPress={onCancelCapture}
              tone="danger"
              size="small"
              isDarkMode={isDarkMode}
            />
          ) : null}
        </Card>
      ) : null}

      <SectionTitle isDarkMode={isDarkMode}>快捷录入</SectionTitle>
      <View style={applicationStyles.chipRow}>
        <QuickAction
          icon="▧"
          label="从相册"
          onPress={() => onCapture('library', false, captureScope)}
          tone="info"
          isDarkMode={isDarkMode}
        />
        <QuickAction
          icon="✎"
          label="手动录入"
          onPress={() => onManualCapture('camera', captureScope)}
          tone="success"
          isDarkMode={isDarkMode}
        />
        <QuickAction
          icon="⚡"
          label="快速入库"
          onPress={() => onCapture('camera', true, captureScope)}
          tone="primary"
          isDarkMode={isDarkMode}
        />
      </View>
      <ActionButton
        label={
          areMoreCaptureOptionsExpanded ? '收起其它录入方式' : '其它录入方式'
        }
        onPress={() =>
          setAreMoreCaptureOptionsExpanded(current => !current)
        }
        tone="ghost"
        size="small"
        isDarkMode={isDarkMode}
      />
      {areMoreCaptureOptionsExpanded ? (
        <Card isDarkMode={isDarkMode} compact>
          <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
            手动录入不调用云端模型，照片保留在校对页；{isCloudConfigured ? '' : '云端未配置时点「拍照录入错题」也会自动进入手动模式。'}
          </Text>
          <ActionButton
            label="拍照后手动填写题目"
            onPress={() => onManualCapture('camera', captureScope)}
            disabled={isCapturing}
            tone="secondary"
            isDarkMode={isDarkMode}
          />
          <ActionButton
            label="从相册选图后手动填写题目"
            onPress={() => onManualCapture('library', captureScope)}
            disabled={isCapturing}
            tone="secondary"
            isDarkMode={isDarkMode}
          />
        </Card>
      ) : null}

      <SectionTitle isDarkMode={isDarkMode}>版本更新</SectionTitle>
      <Card isDarkMode={isDarkMode}>
        <View style={applicationStyles.statusLine}>
          <Text style={[applicationStyles.label, applicationStyles.flexFill, { color: palette.mutedText }]}>
            {describeAutomaticUpdatePhase(automaticUpdate)}
          </Text>
          <Pill
            label={isUpdateAvailable ? '有新版' : '已开启'}
            tone={isUpdateAvailable ? 'success' : 'neutral'}
            isDarkMode={isDarkMode}
          />
        </View>
        <ActionButton
          label={automaticUpdate.isBusy ? '处理中…' : '立即检查 GitHub 最新版本'}
          onPress={automaticUpdate.checkNow}
          disabled={automaticUpdate.isBusy}
          tone="secondary"
          isDarkMode={isDarkMode}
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
            isDarkMode={isDarkMode}
          />
        ) : null}
        {isUpdateAvailable ? (
          <ActionButton
            label="跳过此版本"
            onPress={automaticUpdate.skipRelease}
            disabled={automaticUpdate.isBusy}
            tone="ghost"
            size="small"
            isDarkMode={isDarkMode}
          />
        ) : null}
      </Card>
      {automaticUpdate.message !== null ? (
        <MessageText
          isDarkMode={isDarkMode}
          tone={automaticUpdate.phase === 'failed' ? 'error' : 'normal'}>
          {automaticUpdate.message}
        </MessageText>
      ) : null}

      <SectionTitle isDarkMode={isDarkMode}>本机信息</SectionTitle>
      <Card isDarkMode={isDarkMode}>
        <StatusLine
          label="已安装版本"
          value={`${installedVersionCode} · schema ${SCHEMA_VERSION}`}
          isDarkMode={isDarkMode}
        />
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
        {isLocalInformationExpanded ? (
          <>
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
            <StatusLine label="本机标识" value={deviceIdentifier || '读取中'} isDarkMode={isDarkMode} />
            <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
              掌握度分布（0 → 5）：
              {statistics === null
                ? '读取中'
                : statistics.masteryDistribution
                    .map((count, level) => ` ${level} 级 ${count} 题`)
                    .join(' · ')}
            </Text>
          </>
        ) : null}
        <ActionButton
          label={isLocalInformationExpanded ? '收起详细状态' : '查看详细状态'}
          onPress={() => setIsLocalInformationExpanded(current => !current)}
          tone="ghost"
          size="small"
          isDarkMode={isDarkMode}
        />
      </Card>

      <Banner tone="neutral" icon="⌂" isDarkMode={isDarkMode}>
        题目原图会发送给你配置的云端模型；已入库的错题、复习记录与解析保存在本机，可离线查阅。局域网同步与本机备份都不经过任何服务器。
      </Banner>
    </ScrollView>
  );
}
