import React, { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import {
  countProblemsByErrorCause,
  listReviewAttemptDetails,
} from '../../data/database/repository';
import {
  buildErrorCauseDistribution,
  getErrorCauseDefinition,
  type ErrorCauseDistributionEntry,
} from '../../feature/error_cause/errorCauseCategory';
import { buildCloudRequestOptions } from '../../feature/artificial_intelligence/cloudConfiguration';
import { cloudClient } from '../../feature/artificial_intelligence/cloudClient';
import {
  exportProblemsAsMarkdown,
  MARKDOWN_EXPORT_DIRECTORY,
} from '../../feature/export/markdownExporter';
import type { MarkdownGrouping } from '../../feature/export/markdown';
import { matchesDimensionSelection } from '../../feature/dimensions/dimensionFilter';
import {
  DASHBOARD_DAY_COUNT,
  buildDashboard,
  buildWeakPointStatisticsText,
  formatAccuracy,
  type AccuracyBucket,
  type DashboardSummary,
} from '../../feature/statistics/dashboard';
import { describeDashboardOverview } from '../../feature/statistics/dashboardOverview';
import {
  ActionButton,
  Banner,
  Card,
  ChoiceChip,
  EmptyState,
  Pill,
  ProgressBar,
  SectionTitle,
  ToggleRow,
  usePalette,
} from '../components';
import { useDimensions } from '../DimensionContext';
import { applicationStyles } from '../styles';

interface HomeStatisticsSectionsProps {
  isDarkMode: boolean;
  refreshVersion: number;
  onMessage: (message: string) => void;
}

const GROUPING_OPTIONS: Array<{ key: MarkdownGrouping; label: string }> = [
  { key: 'knowledgePoint', label: '按知识点' },
  { key: 'difficulty', label: '按难度' },
  { key: 'source', label: '按来源' },
  { key: 'subject', label: '按学科' },
  { key: 'student', label: '按学生' },
  { key: 'none', label: '不分组' },
];

/** 正确率的语义配色：达标用绿、接近达标用品牌紫、需要重点补的用红。 */
function accuracyTone(accuracy: number): 'success' | 'primary' | 'danger' {
  if (accuracy >= 0.85) {
    return 'success';
  }
  if (accuracy >= 0.6) {
    return 'primary';
  }
  return 'danger';
}

function AccuracyRow({
  bucket,
  isDarkMode,
}: {
  bucket: AccuracyBucket;
  isDarkMode: boolean;
}) {
  const palette = usePalette(isDarkMode);
  const tone = accuracyTone(bucket.accuracy);
  return (
    <View style={applicationStyles.metricRow}>
      <View style={applicationStyles.statusLine}>
        <Text
          style={[
            applicationStyles.label,
            applicationStyles.flexFill,
            { color: palette.text },
          ]}
          numberOfLines={1}>
          {`${bucket.label} · ${bucket.totalAttempts} 次`}
        </Text>
        <Pill
          label={formatAccuracy(bucket.accuracy)}
          tone={tone}
          isDarkMode={isDarkMode}
        />
      </View>
      <ProgressBar
        progress={bucket.accuracy}
        tone={tone}
        isDarkMode={isDarkMode}
      />
      <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
        {`答对 ${bucket.correctAttempts} / ${bucket.totalAttempts} 次`}
      </Text>
    </View>
  );
}

function DayRow({
  bucket,
  isDarkMode,
}: {
  bucket: AccuracyBucket;
  isDarkMode: boolean;
}) {
  const palette = usePalette(isDarkMode);
  const hasAttempts = bucket.totalAttempts > 0;
  return (
    <View style={applicationStyles.metricRow}>
      <View style={applicationStyles.statusLine}>
        <Text style={[applicationStyles.label, { color: palette.text }]}>
          {bucket.label}
        </Text>
        <Pill
          label={
            hasAttempts
              ? `${bucket.totalAttempts} 次 · ${formatAccuracy(bucket.accuracy)}`
              : '未复习'
          }
          tone={hasAttempts ? 'primary' : 'neutral'}
          isDarkMode={isDarkMode}
        />
      </View>
      <ProgressBar
        progress={hasAttempts ? bucket.accuracy : 0}
        tone={hasAttempts ? accuracyTone(bucket.accuracy) : 'neutral'}
        isDarkMode={isDarkMode}
      />
    </View>
  );
}

/**
 * 统计与导出的全部内容平铺在首页下半部；返回 Fragment，让首页的 ScrollView
 * contentContainerStyle gap 继续对每一段生效。
 */
export default function HomeStatisticsSections({
  isDarkMode,
  refreshVersion,
  onMessage,
}: HomeStatisticsSectionsProps) {
  const palette = usePalette(isDarkMode);
  const { selection, profilesVersion } = useDimensions();
  const [dashboard, setDashboard] = useState<DashboardSummary | null>(null);
  const [errorCauseDistribution, setErrorCauseDistribution] = useState<
    ErrorCauseDistributionEntry[]
  >([]);
  const [grouping, setGrouping] = useState<MarkdownGrouping>('knowledgePoint');
  const [includeImages, setIncludeImages] = useState(true);
  const [includeAnswers, setIncludeAnswers] = useState(true);
  const [isExporting, setIsExporting] = useState(false);
  const [isSummarizing, setIsSummarizing] = useState(false);
  const [weakPointSummary, setWeakPointSummary] = useState<string | null>(null);
  const [localMessage, setLocalMessage] = useState<string | null>(null);
  const [localMessageTone, setLocalMessageTone] = useState<
    'success' | 'danger'
  >('success');

  const refresh = useCallback(() => {
    try {
      const rows = listReviewAttemptDetails().filter(row =>
        matchesDimensionSelection(
          selection,
          row.studentId ?? null,
          row.subjectId ?? null,
        ),
      );
      setDashboard(buildDashboard(rows));
      setErrorCauseDistribution(
        buildErrorCauseDistribution(countProblemsByErrorCause(selection)),
      );
    } catch (error) {
      onMessage(error instanceof Error ? error.message : '读取复习记录失败');
    }
  }, [onMessage, selection]);

  useEffect(() => {
    refresh();
  }, [refresh, refreshVersion, profilesVersion]);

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
      setLocalMessageTone('danger');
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
        dimension: selection,
      });
      setLocalMessageTone('success');
      setLocalMessage(
        `已导出 ${result.problemCount} 道题、${result.attachmentCount} 张原图到 ${result.filePath}`,
      );
      onMessage('Markdown 导出完成');
    } catch (error) {
      setLocalMessageTone('danger');
      setLocalMessage(error instanceof Error ? error.message : '导出失败');
    } finally {
      setIsExporting(false);
    }
  }, [grouping, includeAnswers, includeImages, onMessage, selection]);

  return (
    <>
      <SectionTitle
        isDarkMode={isDarkMode}
        trailing={
          <Pill label="本机复习记录" tone="neutral" isDarkMode={isDarkMode} />
        }>
        统计与导出
      </SectionTitle>
      <Card isDarkMode={isDarkMode} compact>
        <Text
          style={[
            applicationStyles.note,
            applicationStyles.homeStatisticsOverview,
            { color: palette.text },
          ]}>
          {describeDashboardOverview(dashboard)}
        </Text>
        <Text style={[applicationStyles.note, { color: palette.textSubtle }]}>
          数据来自本机 review_attempt，不依赖云端服务；分组正确率与 Markdown 导出范围都跟随顶栏当前的学生与学科。
        </Text>
      </Card>

      <SectionTitle
        isDarkMode={isDarkMode}
        trailing={
          <Pill
            label={`${errorCauseDistribution.reduce((sum, entry) => sum + entry.count, 0)} 题`}
            tone="warning"
            isDarkMode={isDarkMode}
          />
        }>
        错因分布
      </SectionTitle>
      <Card isDarkMode={isDarkMode}>
        {errorCauseDistribution.length === 0 ? (
          <EmptyState
            icon="◎"
            title="还没有错题"
            description="录入并诊断错因后，这里按概念、计算、审题等七类显示占比，帮你找出最常见的失分原因。"
            isDarkMode={isDarkMode}
          />
        ) : (
          errorCauseDistribution.map(entry => {
            const tone =
              entry.category === null
                ? 'neutral'
                : getErrorCauseDefinition(entry.category).tone;
            return (
              <View key={entry.label} style={applicationStyles.metricRow}>
                <View style={applicationStyles.statusLine}>
                  <Text style={[applicationStyles.label, { color: palette.text }]}>
                    {`${entry.label} · ${entry.count} 题`}
                  </Text>
                  <Pill
                    label={`${Math.round(entry.ratio * 100)}%`}
                    tone={tone}
                    isDarkMode={isDarkMode}
                  />
                </View>
                <ProgressBar progress={entry.ratio} tone={tone} isDarkMode={isDarkMode} />
              </View>
            );
          })
        )}
        <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
          诊断错因时自动归类，也可以在题目详情或错题库多选里手动改。
        </Text>
      </Card>

      <SectionTitle
        isDarkMode={isDarkMode}
        trailing={
          <Pill
            label={`${dashboard?.byKnowledgePoint.length ?? 0} 个知识点`}
            tone="primary"
            isDarkMode={isDarkMode}
          />
        }>
        按知识点
      </SectionTitle>
      <Card isDarkMode={isDarkMode}>
        {dashboard === null || dashboard.byKnowledgePoint.length === 0 ? (
          <EmptyState
            icon="▤"
            title="还没有复习记录"
            description="到「复习」页答几道题后，这里会按知识点显示正确率。"
            isDarkMode={isDarkMode}
          />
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

      <SectionTitle
        isDarkMode={isDarkMode}
        trailing={
          <Pill
            label={`${dashboard?.byDifficulty.length ?? 0} 档难度`}
            tone="info"
            isDarkMode={isDarkMode}
          />
        }>
        按难度
      </SectionTitle>
      <Card isDarkMode={isDarkMode}>
        {dashboard === null || dashboard.byDifficulty.length === 0 ? (
          <EmptyState
            icon="▥"
            title="暂无难度数据"
            description="题目带上难度后，复习记录会自动归到对应档位。"
            isDarkMode={isDarkMode}
          />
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

      <SectionTitle
        isDarkMode={isDarkMode}
        trailing={
          <Pill
            label={`${dashboard?.bySubject.length ?? 0} 个学科`}
            tone="primary"
            isDarkMode={isDarkMode}
          />
        }>
        按学科
      </SectionTitle>
      <Card isDarkMode={isDarkMode}>
        {dashboard === null || dashboard.bySubject.length === 0 ? (
          <EmptyState
            icon="◇"
            title="暂无学科数据"
            description="录入时选择学科，复习记录就会按学科汇总正确率。"
            isDarkMode={isDarkMode}
          />
        ) : (
          dashboard.bySubject.map(bucket => (
            <AccuracyRow
              key={bucket.label}
              bucket={bucket}
              isDarkMode={isDarkMode}
            />
          ))
        )}
      </Card>

      <SectionTitle
        isDarkMode={isDarkMode}
        trailing={
          <Pill
            label={`${dashboard?.byStudent.length ?? 0} 位学生`}
            tone="info"
            isDarkMode={isDarkMode}
          />
        }>
        按学生
      </SectionTitle>
      <Card isDarkMode={isDarkMode}>
        {dashboard === null || dashboard.byStudent.length === 0 ? (
          <EmptyState
            icon="☺"
            title="暂无学生数据"
            description="录入时选择学生，复习记录就会按学生汇总正确率。"
            isDarkMode={isDarkMode}
          />
        ) : (
          dashboard.byStudent.map(bucket => (
            <AccuracyRow
              key={bucket.label}
              bucket={bucket}
              isDarkMode={isDarkMode}
            />
          ))
        )}
      </Card>

      <SectionTitle
        isDarkMode={isDarkMode}
        trailing={
          <Pill
            label={`${dashboard?.byDay.length ?? 0} 天`}
            tone="neutral"
            isDarkMode={isDarkMode}
          />
        }>
        {`最近 ${DASHBOARD_DAY_COUNT} 天`}
      </SectionTitle>
      <Card isDarkMode={isDarkMode} compact>
        {dashboard === null
          ? null
          : dashboard.byDay.map(day => (
              <DayRow key={day.label} bucket={day} isDarkMode={isDarkMode} />
            ))}
      </Card>

      <SectionTitle isDarkMode={isDarkMode}>薄弱点总结（云端模型）</SectionTitle>
      <Banner tone="info" icon="◇" isDarkMode={isDarkMode}>
        只把按知识点、学科、学生、难度、日期聚合后的数字发往云端，不上传题干、答案、原图或设备标识；结果不落库。
      </Banner>
      <ActionButton
        label={isSummarizing ? '正在生成…' : '生成薄弱点总结'}
        onPress={handleSummarize}
        disabled={isSummarizing || dashboard === null}
        tone="secondary"
        isDarkMode={isDarkMode}
      />
      {weakPointSummary !== null ? (
        <Card isDarkMode={isDarkMode} tone="success">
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
        <Text style={[applicationStyles.note, { color: palette.textSubtle }]}>
          导出范围跟随顶栏当前的学生与学科，可选按知识点、难度、来源、学科或学生分组，含 LaTeX 公式块与题目原图引用。请自行把导出的 .md 与 attachments 目录一起复制到其它设备。
        </Text>
      </Card>
      <ActionButton
        label={isExporting ? '正在导出…' : '导出本机错题 Markdown'}
        onPress={handleExport}
        disabled={isExporting}
        isDarkMode={isDarkMode}
      />

      {localMessage !== null ? (
        <Banner
          tone={localMessageTone}
          icon={localMessageTone === 'success' ? '✓' : '!'}
          isDarkMode={isDarkMode}>
          {localMessage}
        </Banner>
      ) : null}
    </>
  );
}
