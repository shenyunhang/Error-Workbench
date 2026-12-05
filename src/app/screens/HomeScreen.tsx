import React, { useCallback, useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { getWorkbenchStatistics } from '../../data/database/repository';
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
  /** 唯一的录入入口：选方式、选范围、等识别、取消都在录入页完成。 */
  onOpenCapture: () => void;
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

      {/* 唯一的录入入口：拍照、相册、手动三种方式都在录入页里选。 */}
      <ActionButton
        label="录入错题"
        icon="＋"
        size="large"
        onPress={onOpenCapture}
        isDarkMode={isDarkMode}
      />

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
