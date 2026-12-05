import React, { useCallback, useEffect, useState } from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { getWorkbenchStatistics } from '../../data/database/repository';
import type { CaptureEntryMethod } from '../captureEntry';
import { useDimensions } from '../DimensionContext';
import {
  ActionButton,
  Banner,
  ScreenHeader,
  StatCard,
  usePalette,
} from '../components';
import { applicationStyles } from '../styles';
import HomeStatisticsSections from './HomeStatisticsSections';

interface HomeScreenProps {
  isDarkMode: boolean;
  refreshVersion: number;
  /** 三个录入入口都只打开录入页；选范围、等识别、取消都在那一页完成。 */
  onOpenCapture: (method: CaptureEntryMethod) => void;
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
  refreshVersion,
  onOpenCapture,
  onMessage,
}: HomeScreenProps) {
  const palette = usePalette(isDarkMode);
  const { selection, profilesVersion } = useDimensions();
  const [statistics, setStatistics] = useState<Statistics | null>(null);

  const refresh = useCallback(() => {
    try {
      setStatistics(getWorkbenchStatistics(selection));
    } catch (error) {
      onMessage(error instanceof Error ? error.message : '读取统计失败');
    }
  }, [onMessage, selection]);

  useEffect(() => {
    refresh();
  }, [refresh, refreshVersion, profilesVersion]);

  const masteredCount = statistics?.masteryDistribution[5] ?? 0;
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
        不会连带触发外层的拍照 onPress。三个入口都打开录入页，并预选对应方式。
      */}
      <View style={applicationStyles.captureActionRow}>
        <ActionButton
          label="拍照录入"
          icon="◉"
          size="large"
          style={applicationStyles.captureActionPrimary}
          onPress={() => onOpenCapture('camera')}
          isDarkMode={isDarkMode}
          trailingAccessory={
            <TouchableOpacity
              style={[
                applicationStyles.capturePhotoAccessory,
                { backgroundColor: accessoryBackground },
              ]}
              onPress={() => onOpenCapture('library')}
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
          onPress={() => onOpenCapture('manual')}
          isDarkMode={isDarkMode}
        />
      </View>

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
