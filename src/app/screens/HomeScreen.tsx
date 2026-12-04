import React, { useCallback, useEffect, useState } from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { getWorkbenchStatistics } from '../../data/database/repository';
import type {
  CaptureScope,
  CaptureSource,
} from '../../feature/capture/capturePipeline';
import { readCaptureTimeoutSeconds } from '../../feature/settings/capturePreferences';
import { useDimensions } from '../DimensionContext';
import {
  ActionButton,
  Banner,
  Card,
  ChoiceChip,
  Pill,
  ProgressBar,
  ScreenHeader,
  SectionTitle,
  StatCard,
  usePalette,
} from '../components';
import { applicationStyles } from '../styles';
import HomeStatisticsSections from './HomeStatisticsSections';

interface HomeScreenProps {
  isDarkMode: boolean;
  isCapturing: boolean;
  captureElapsedSeconds: number;
  capturePhase: 'idle' | 'camera' | 'cloud';
  canCancelCapture: boolean;
  onCancelCapture: () => void;
  refreshVersion: number;
  onCapture: (source: CaptureSource, scope: CaptureScope) => void;
  onMessage: (message: string) => void;
  onManualCapture: (source: CaptureSource, scope: CaptureScope) => void;
}

interface Statistics {
  totalProblems: number;
  dueReviews: number;
  reviewedToday: number;
  masteryDistribution: number[];
}

function describeCapturePhase(phase: 'idle' | 'camera' | 'cloud'): string {
  if (phase === 'camera') {
    return '正在打开相机…';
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
  onManualCapture,
}: HomeScreenProps) {
  const palette = usePalette(isDarkMode);
  const { selection, profilesVersion } = useDimensions();
  const [captureScope, setCaptureScope] =
    useState<CaptureScope>('incorrect-only');
  const [statistics, setStatistics] = useState<Statistics | null>(null);
  const [captureTimeoutSeconds, setCaptureTimeoutSeconds] = useState(60);

  const refresh = useCallback(() => {
    try {
      setStatistics(getWorkbenchStatistics(selection));
      setCaptureTimeoutSeconds(readCaptureTimeoutSeconds());
    } catch (error) {
      onMessage(error instanceof Error ? error.message : '读取统计失败');
    }
  }, [onMessage, selection]);

  useEffect(() => {
    refresh();
  }, [refresh, refreshVersion, profilesVersion]);

  const masteredCount = statistics?.masteryDistribution[5] ?? 0;
  const captureProgress =
    captureTimeoutSeconds > 0
      ? captureElapsedSeconds / captureTimeoutSeconds
      : 0;
  // 主按钮在浅色下是品牌紫实心 + 白字，深色下是亮紫实心 + 墨色字，次入口要跟着换。
  const accessoryForeground = isDarkMode ? '#17142C' : '#FFFFFF';
  const accessoryBackground = isDarkMode
    ? 'rgba(23,20,44,0.12)'
    : 'rgba(255,255,255,0.20)';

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

      {/*
        录入主行：拍照 2/3、手动录入 1/3。「选照片」是主按钮内部右侧的独立次入口，
        点击只走相册识别，不会连带触发外层的拍照 onPress。
      */}
      <View style={applicationStyles.captureActionRow}>
        <ActionButton
          label="拍照录入"
          icon="◉"
          size="large"
          style={applicationStyles.captureActionPrimary}
          onPress={() => onCapture('camera', captureScope)}
          disabled={isCapturing}
          isDarkMode={isDarkMode}
          trailingAccessory={
            <TouchableOpacity
              style={[
                applicationStyles.capturePhotoAccessory,
                { backgroundColor: accessoryBackground },
              ]}
              onPress={() => onCapture('library', captureScope)}
              disabled={isCapturing}
              activeOpacity={0.75}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityRole="button"
              accessibilityLabel="从相册选择照片录入">
              <Text
                style={[
                  applicationStyles.capturePhotoAccessoryIcon,
                  { color: accessoryForeground },
                ]}>
                ▧
              </Text>
              <Text
                style={[
                  applicationStyles.capturePhotoAccessoryLabel,
                  { color: accessoryForeground },
                ]}>
                选照片
              </Text>
            </TouchableOpacity>
          }
        />
        <ActionButton
          label="手动录入"
          size="large"
          tone="secondary"
          style={applicationStyles.captureActionSecondary}
          onPress={() => onManualCapture('camera', captureScope)}
          disabled={isCapturing}
          isDarkMode={isDarkMode}
        />
      </View>
      <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
        拍照 / 选照片走云端拆分并校对后入库；手动录入不调用模型，拍照后自己填题目，照片会保留在校对页。整页多题按最小判分单位拆分。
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
              capturePhase === 'cloud' ? ` · 上限 ${captureTimeoutSeconds} 秒` : ''
            }`}
          </Text>
          {capturePhase === 'cloud' ? (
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

      <Banner tone="neutral" icon="⌂" isDarkMode={isDarkMode}>
        题目原图会发送给你配置的云端模型；已入库的错题、复习记录与解析保存在本机，可离线查阅。局域网同步与本机备份都不经过任何服务器。权限、云端配置、版本更新统一收在「设置」。
      </Banner>

      <HomeStatisticsSections
        isDarkMode={isDarkMode}
        refreshVersion={refreshVersion}
        onMessage={onMessage}
      />
    </ScrollView>
  );
}
