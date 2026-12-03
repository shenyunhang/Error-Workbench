import React, { useCallback, useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { listReviewAttemptDetails } from '../../data/database/repository';
import { buildCloudRequestOptions } from '../../feature/artificial_intelligence/cloudConfiguration';
import { cloudClient } from '../../feature/artificial_intelligence/cloudClient';
import {
  exportProblemsAsMarkdown,
  MARKDOWN_EXPORT_DIRECTORY,
} from '../../feature/export/markdownExporter';
import type { MarkdownGrouping } from '../../feature/export/markdown';
import {
  DASHBOARD_DAY_COUNT,
  buildDashboard,
  buildWeakPointStatisticsText,
  formatAccuracy,
  type AccuracyBucket,
  type DashboardSummary,
} from '../../feature/statistics/dashboard';
import {
  ActionButton,
  Card,
  ChoiceChip,
  MessageText,
  SectionTitle,
  StatusLine,
  ToggleRow,
  usePalette,
} from '../components';
import { applicationStyles } from '../styles';

interface StatisticsScreenProps {
  isDarkMode: boolean;
  refreshVersion: number;
  onMessage: (message: string) => void;
}

const GROUPING_OPTIONS: Array<{ key: MarkdownGrouping; label: string }> = [
  { key: 'knowledgePoint', label: '按知识点' },
  { key: 'difficulty', label: '按难度' },
  { key: 'source', label: '按来源' },
  { key: 'none', label: '不分组' },
];

function AccuracyRow({
  bucket,
  isDarkMode,
}: {
  bucket: AccuracyBucket;
  isDarkMode: boolean;
}) {
  const palette = usePalette(isDarkMode);
  return (
    <View>
      <StatusLine
        label={`${bucket.label} · ${bucket.totalAttempts} 次`}
        value={`${formatAccuracy(bucket.accuracy)}（${bucket.correctAttempts}/${bucket.totalAttempts}）`}
        isDarkMode={isDarkMode}
      />
      <View
        style={[
          applicationStyles.accuracyTrack,
          { backgroundColor: palette.border },
        ]}>
        <View
          style={[
            applicationStyles.accuracyBarFill,
            {
              width: `${Math.round(bucket.accuracy * 100)}%`,
              backgroundColor: palette.primary,
            },
          ]}
        />
      </View>
    </View>
  );
}

export default function StatisticsScreen({
  isDarkMode,
  refreshVersion,
  onMessage,
}: StatisticsScreenProps) {
  const palette = usePalette(isDarkMode);
  const [dashboard, setDashboard] = useState<DashboardSummary | null>(null);
  const [grouping, setGrouping] = useState<MarkdownGrouping>('knowledgePoint');
  const [includeImages, setIncludeImages] = useState(true);
  const [includeAnswers, setIncludeAnswers] = useState(true);
  const [isExporting, setIsExporting] = useState(false);
  const [isSummarizing, setIsSummarizing] = useState(false);
  const [weakPointSummary, setWeakPointSummary] = useState<string | null>(null);
  const [localMessage, setLocalMessage] = useState<string | null>(null);

  const refresh = useCallback(() => {
    try {
      setDashboard(buildDashboard(listReviewAttemptDetails()));
    } catch (error) {
      onMessage(error instanceof Error ? error.message : '读取复习记录失败');
    }
  }, [onMessage]);

  useEffect(() => {
    refresh();
  }, [refresh, refreshVersion]);

  const handleSummarize = useCallback(async () => {
    if (dashboard === null) {
      return;
    }
    setIsSummarizing(true);
    setWeakPointSummary(null);
    try {
      const options = await buildCloudRequestOptions();
      const result = await cloudClient.summarizeWeakPoints(options, {
        statisticsText: buildWeakPointStatisticsText(dashboard),
      });
      setWeakPointSummary(result.summary);
      onMessage('薄弱点总结已生成');
    } catch (error) {
      setWeakPointSummary(null);
      setLocalMessage(
        error instanceof Error ? error.message : '生成薄弱点总结失败',
      );
    } finally {
      setIsSummarizing(false);
    }
  }, [dashboard, onMessage]);

  const handleExport = useCallback(async () => {
    setIsExporting(true);
    try {
      const result = await exportProblemsAsMarkdown({
        grouping,
        includeImages,
        includeAnswers,
      });
      setLocalMessage(
        `已导出 ${result.problemCount} 道题、${result.attachmentCount} 张原图到 ${result.filePath}`,
      );
      onMessage('Markdown 导出完成');
    } catch (error) {
      setLocalMessage(error instanceof Error ? error.message : '导出失败');
    } finally {
      setIsExporting(false);
    }
  }, [grouping, includeAnswers, includeImages, onMessage]);

  return (
    <ScrollView
      style={[applicationStyles.container, { backgroundColor: palette.background }]}
      contentContainerStyle={applicationStyles.content}>
      <Text style={[applicationStyles.title, { color: palette.text }]}>
        统计与导出
      </Text>
      <Text style={[applicationStyles.subtitle, { color: palette.mutedText }]}>
        数据来自本机 review_attempt，不依赖云端服务
      </Text>

      <Card isDarkMode={isDarkMode}>
        <StatusLine
          label="累计作答"
          value={dashboard === null ? '读取中' : `${dashboard.totalAttempts} 次`}
          isDarkMode={isDarkMode}
        />
        <StatusLine
          label="累计答对"
          value={
            dashboard === null ? '读取中' : `${dashboard.correctAttempts} 次`
          }
          isDarkMode={isDarkMode}
        />
        <StatusLine
          label="总正确率"
          value={
            dashboard === null
              ? '读取中'
              : formatAccuracy(dashboard.accuracy)
          }
          isDarkMode={isDarkMode}
        />
        <StatusLine
          label="涉及题目"
          value={
            dashboard === null
              ? '读取中'
              : `${dashboard.distinctProblemCount} 道`
          }
          isDarkMode={isDarkMode}
        />
      </Card>

      <SectionTitle isDarkMode={isDarkMode}>按知识点</SectionTitle>
      <Card isDarkMode={isDarkMode}>
        {dashboard === null || dashboard.byKnowledgePoint.length === 0 ? (
          <MessageText isDarkMode={isDarkMode}>
            还没有复习记录。到「复习」页答几道题后这里会有数据。
          </MessageText>
        ) : (
          dashboard.byKnowledgePoint.map(bucket => (
            <AccuracyRow
              key={bucket.label}
              bucket={bucket}
              isDarkMode={isDarkMode}
            />
          ))
        )}
      </Card>

      <SectionTitle isDarkMode={isDarkMode}>按难度</SectionTitle>
      <Card isDarkMode={isDarkMode}>
        {dashboard === null || dashboard.byDifficulty.length === 0 ? (
          <MessageText isDarkMode={isDarkMode}>暂无数据</MessageText>
        ) : (
          dashboard.byDifficulty.map(bucket => (
            <AccuracyRow
              key={bucket.label}
              bucket={bucket}
              isDarkMode={isDarkMode}
            />
          ))
        )}
      </Card>

      <SectionTitle isDarkMode={isDarkMode}>
        {`最近 ${DASHBOARD_DAY_COUNT} 天`}
      </SectionTitle>
      <Card isDarkMode={isDarkMode}>
        {dashboard === null
          ? null
          : dashboard.byDay.map(day => (
              <StatusLine
                key={day.label}
                label={day.label}
                value={
                  day.totalAttempts === 0
                    ? '未复习'
                    : `${day.totalAttempts} 次 · ${formatAccuracy(day.accuracy)}`
                }
                isDarkMode={isDarkMode}
              />
            ))}
      </Card>

      <SectionTitle isDarkMode={isDarkMode}>薄弱点总结（云端模型）</SectionTitle>
      <Card isDarkMode={isDarkMode}>
        <MessageText isDarkMode={isDarkMode}>
          只把按知识点/难度/日期聚合后的数字发往云端，不上传题干、答案、原图或设备标识；结果不落库。
        </MessageText>
      </Card>
      <ActionButton
        label={isSummarizing ? '正在生成…' : '生成薄弱点总结'}
        onPress={handleSummarize}
        disabled={isSummarizing || dashboard === null}
        tone="secondary"
      />
      {weakPointSummary !== null ? (
        <Card isDarkMode={isDarkMode}>
          <Text style={[applicationStyles.message, { color: palette.text }]}>
            {weakPointSummary}
          </Text>
        </Card>
      ) : null}

      <SectionTitle isDarkMode={isDarkMode}>导出 Markdown</SectionTitle>
      <View style={applicationStyles.chipRow}>
        {GROUPING_OPTIONS.map(option => (
          <ChoiceChip
            key={option.key}
            label={option.label}
            isSelected={grouping === option.key}
            onPress={() => setGrouping(option.key)}
            isDarkMode={isDarkMode}
          />
        ))}
      </View>
      <Card isDarkMode={isDarkMode}>
        <ToggleRow
          label="包含原图"
          description={`把引用到的附件复制到 ${MARKDOWN_EXPORT_DIRECTORY}/attachments，Markdown 里的图片链接可直接打开`}
          value={includeImages}
          onValueChange={setIncludeImages}
          isDarkMode={isDarkMode}
        />
        <ToggleRow
          label="包含答案与解析"
          description="关闭后只导出题干、公式、知识点与难度，方便打印重做"
          value={includeAnswers}
          onValueChange={setIncludeAnswers}
          isDarkMode={isDarkMode}
        />
        <MessageText isDarkMode={isDarkMode}>
          导出内容按大题分组，含 LaTeX 公式块与题目原图引用。请自行把导出的 .md 与 attachments 目录一起复制到其它设备。
        </MessageText>
      </Card>
      <ActionButton
        label={isExporting ? '正在导出…' : '导出本机错题 Markdown'}
        onPress={handleExport}
        disabled={isExporting}
      />

      {localMessage !== null ? (
        <MessageText isDarkMode={isDarkMode}>{localMessage}</MessageText>
      ) : null}
    </ScrollView>
  );
}
