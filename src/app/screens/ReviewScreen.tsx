/* eslint-disable react-native/no-inline-styles -- 三档按钮与小结色块随主题语义色动态着色。 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import {
  listDueReviewProblems,
  recordReviewAnswer,
  type ProblemRecord,
} from '../../data/database/repository';
import { parseErrorCauseCategory } from '../../feature/error_cause/errorCauseCategory';
import {
  RECALL_GRADE_DEFINITIONS,
  previewIntervalDays,
  summarizeReviewSession,
  type RecallGrade,
} from '../../feature/review/reviewScheduler';
import { triggerHaptic } from '../../platform/documentPrinter';
import {
  ActionButton,
  Card,
  EmptyState,
  PageHeader,
  Pill,
  ProgressBar,
  SectionTitle,
  StatCard,
  usePalette,
} from '../components';
import { useDimensions } from '../DimensionContext';
import { ErrorCausePill } from '../ErrorCausePicker';
import type { ImageViewerTarget } from '../navigationStack';
import { ProblemThumbnail } from '../ProblemThumbnail';
import { SPACING, applicationStyles } from '../styles';
import type { ApplicationPalette } from '../theme';

interface ReviewScreenProps {
  isDarkMode: boolean;
  refreshVersion: number;
  onDataChanged: () => void;
  onMessage: (message: string) => void;
  onOpenDetail: (problemIdentifier: string) => void;
  onOpenImageViewer: (target: ImageViewerTarget) => void;
}

interface SessionEntry {
  problemIdentifier: string;
  grade: RecallGrade;
  elapsedMilliseconds: number;
  answeredAt: number;
}

const GRADE_PRESENTATION: Record<
  RecallGrade,
  { icon: string; tone: 'danger' | 'warning' | 'success' }
> = {
  forgot: { icon: '✕', tone: 'danger' },
  fuzzy: { icon: '◐', tone: 'warning' },
  recalled: { icon: '✓', tone: 'success' },
};

function gradeColors(
  grade: RecallGrade,
  palette: ApplicationPalette,
): { foreground: string; background: string } {
  switch (grade) {
    case 'forgot':
      return { foreground: palette.danger, background: palette.dangerSoft };
    case 'fuzzy':
      return { foreground: palette.warning, background: palette.warningSoft };
    default:
      return { foreground: palette.secondary, background: palette.secondarySoft };
  }
}

function formatIntervalDays(days: number): string {
  return days <= 1 ? '明天再见' : `${days} 天后`;
}

function formatSeconds(seconds: number): string {
  if (seconds < 60) {
    return `${Math.round(seconds)} 秒`;
  }
  const minutes = Math.floor(seconds / 60);
  return `${minutes} 分 ${Math.round(seconds - minutes * 60)} 秒`;
}

export default function ReviewScreen({
  isDarkMode,
  refreshVersion,
  onDataChanged,
  onMessage,
  onOpenDetail,
  onOpenImageViewer,
}: ReviewScreenProps) {
  const palette = usePalette(isDarkMode);
  const { selection, profilesVersion } = useDimensions();
  const [queue, setQueue] = useState<ProblemRecord[]>([]);
  const [showAnswer, setShowAnswer] = useState(false);
  const [entries, setEntries] = useState<SessionEntry[]>([]);
  const [initialQueueLength, setInitialQueueLength] = useState(0);
  const questionStartedAtRef = useRef(Date.now());

  const refresh = useCallback(() => {
    try {
      const due = listDueReviewProblems(Date.now(), 100, selection);
      setQueue(due);
      setInitialQueueLength(current => Math.max(current, due.length));
    } catch (error) {
      onMessage(error instanceof Error ? error.message : '读取复习队列失败');
    }
  }, [onMessage, selection]);

  useEffect(() => {
    refresh();
  }, [refresh, refreshVersion, profilesVersion]);

  // 切换学生 / 学科后开始新的一轮，小结不跨划分累计。
  useEffect(() => {
    setEntries([]);
    setInitialQueueLength(0);
  }, [selection.studentId, selection.subjectId]);

  const current = queue[0];
  const currentIdentifier = current?.id;

  // 每题计时从卡片出现开始，用于小结里的平均用时。
  useEffect(() => {
    questionStartedAtRef.current = Date.now();
    setShowAnswer(false);
  }, [currentIdentifier]);

  const handleGrade = useCallback(
    (grade: RecallGrade) => {
      if (current === undefined) {
        return;
      }
      try {
        const answeredAt = Date.now();
        recordReviewAnswer({ problemIdentifier: current.id, recallGrade: grade, answeredAt });
        triggerHaptic(grade === 'recalled' ? 'success' : grade === 'forgot' ? 'warning' : 'tap');
        setEntries(previous => [
          ...previous,
          {
            problemIdentifier: current.id,
            grade,
            elapsedMilliseconds: answeredAt - questionStartedAtRef.current,
            answeredAt,
          },
        ]);
        setQueue(previous => previous.slice(1));
        onDataChanged();
      } catch (error) {
        onMessage(error instanceof Error ? error.message : '记录复习结果失败');
      }
    },
    [current, onDataChanged, onMessage],
  );

  /** 稍后再看：放到队尾，本轮稍后再出现，不写复习记录。 */
  const handleSkip = useCallback(() => {
    setQueue(previous => (previous.length <= 1 ? previous : [...previous.slice(1), previous[0]]));
  }, []);

  const handleStartOver = useCallback(() => {
    setEntries([]);
    setInitialQueueLength(0);
    refresh();
  }, [refresh]);

  const summary = useMemo(() => summarizeReviewSession(entries), [entries]);
  const completedCount = entries.length;
  const totalCount = Math.max(initialQueueLength, completedCount + queue.length);
  const progress = totalCount === 0 ? 0 : completedCount / totalCount;
  const needsAttention = useMemo(
    () => entries.filter(entry => entry.grade !== 'recalled'),
    [entries],
  );

  const renderSummary = () => (
    <>
      <Card isDarkMode={isDarkMode} tone="success">
        <Text style={[applicationStyles.sectionTitle, { color: palette.text }]}>
          本轮复习完成
        </Text>
        <Text style={[applicationStyles.message, { color: palette.textSubtle }]}>
          {`共 ${summary.total} 题，「会了」占 ${Math.round(summary.recalledRatio * 100)}%，平均每题 ${formatSeconds(summary.averageSeconds)}。`}
        </Text>
      </Card>
      <View style={applicationStyles.inputRow}>
        {RECALL_GRADE_DEFINITIONS.map(definition => (
          <StatCard
            key={definition.grade}
            label={definition.label}
            value={String(summary[definition.grade])}
            unit="题"
            icon={GRADE_PRESENTATION[definition.grade].icon}
            tone={GRADE_PRESENTATION[definition.grade].tone}
            isDarkMode={isDarkMode}
          />
        ))}
      </View>
      {needsAttention.length > 0 ? (
        <>
          <SectionTitle isDarkMode={isDarkMode}>需要再巩固</SectionTitle>
          <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
            选了「不会」或「模糊」的题会更早再出现；点开可查看解析或请 AI 讲解。
          </Text>
          {needsAttention.slice(0, 10).map(entry => (
            <Card
              key={`${entry.problemIdentifier}-${entry.answeredAt}`}
              isDarkMode={isDarkMode}
              compact
              onPress={() => onOpenDetail(entry.problemIdentifier)}>
              <View style={applicationStyles.statusLine}>
                <Pill
                  label={
                    RECALL_GRADE_DEFINITIONS.find(item => item.grade === entry.grade)?.label ?? ''
                  }
                  tone={GRADE_PRESENTATION[entry.grade].tone}
                  isDarkMode={isDarkMode}
                />
                <Text style={[applicationStyles.listItemMeta, { color: palette.mutedText }]}>
                  {`用时 ${formatSeconds(entry.elapsedMilliseconds / 1000)}`}
                </Text>
                <Text style={[applicationStyles.listItemMeta, { color: palette.primary }]}>
                  查看详情 ›
                </Text>
              </View>
            </Card>
          ))}
        </>
      ) : null}
      <ActionButton
        label="完成，重新检查到期题"
        onPress={handleStartOver}
        tone="secondary"
        isDarkMode={isDarkMode}
      />
    </>
  );

  const renderCurrent = (problem: ProblemRecord) => {
    const category = parseErrorCauseCategory(problem.error_cause_category ?? null);
    const repetitionCount = Number(problem.repetition_count ?? 0);
    const attachmentPath = problem.attachment_path ?? null;
    return (
      <>
        <Card isDarkMode={isDarkMode}>
          <View style={applicationStyles.chipRow}>
            {problem.subject_name ? (
              <Pill label={problem.subject_name} tone="info" isDarkMode={isDarkMode} />
            ) : null}
            <ErrorCausePill category={category} isDarkMode={isDarkMode} />
            <Pill
              label={`掌握度 ${problem.mastery_level}/5`}
              tone="neutral"
              isDarkMode={isDarkMode}
            />
          </View>
          {attachmentPath !== null && attachmentPath.length > 0 ? (
            <View style={{ alignItems: 'center', gap: 4 }}>
              <ProblemThumbnail
                relativePath={attachmentPath}
                boundingBox={problem.attachment_bounding_box}
                isDarkMode={isDarkMode}
                width={300}
                height={170}
                onPress={() =>
                  onOpenImageViewer({
                    relativePath: attachmentPath,
                    boundingBox: problem.attachment_bounding_box ?? null,
                    title: '题目原图',
                  })
                }
              />
              <Text style={[applicationStyles.listItemMeta, { color: palette.mutedText }]}>
                点图片可放大查看
              </Text>
            </View>
          ) : null}
          <Text style={[applicationStyles.message, { color: palette.text }]} selectable>
            {problem.stem_text || '（题干为空）'}
          </Text>
        </Card>

        {showAnswer ? (
          <Card isDarkMode={isDarkMode}>
            <Text style={[applicationStyles.sectionTitle, { color: palette.text }]}>
              参考答案
            </Text>
            <Text style={[applicationStyles.message, { color: palette.text }]} selectable>
              {problem.answer || '（未记录答案）'}
            </Text>
            <View style={[applicationStyles.divider, { backgroundColor: palette.border }]} />
            <Text style={[applicationStyles.sectionTitle, { color: palette.text }]}>解析</Text>
            <Text style={[applicationStyles.message, { color: palette.textSubtle }]} selectable>
              {problem.analysis || '（未记录解析）'}
            </Text>
          </Card>
        ) : (
          <ActionButton
            label="先自己做，再看答案"
            icon="◐"
            onPress={() => {
              triggerHaptic('tap');
              setShowAnswer(true);
            }}
            tone="secondary"
            isDarkMode={isDarkMode}
          />
        )}

        <Text style={[applicationStyles.listItemMeta, { color: palette.mutedText }]}>
          {showAnswer ? '对照答案后，诚实评价这次的掌握程度：' : '也可以直接自评：'}
        </Text>
        <View style={applicationStyles.inputRow}>
          {RECALL_GRADE_DEFINITIONS.map(definition => {
            const colors = gradeColors(definition.grade, palette);
            return (
              <TouchableOpacity
                key={definition.grade}
                style={{
                  flex: 1,
                  alignItems: 'center',
                  gap: 2,
                  paddingVertical: SPACING.medium,
                  borderRadius: 14,
                  borderWidth: 1,
                  borderColor: colors.foreground,
                  backgroundColor: colors.background,
                }}
                onPress={() => handleGrade(definition.grade)}
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityLabel={`${definition.label}，${definition.hint}`}>
                <Text style={{ color: colors.foreground, fontSize: 16, fontWeight: '800' }}>
                  {definition.label}
                </Text>
                <Text style={{ color: colors.foreground, fontSize: 12 }}>
                  {formatIntervalDays(previewIntervalDays(repetitionCount, definition.grade))}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
        <View style={applicationStyles.inputRow}>
          <ActionButton
            label="稍后再看"
            onPress={handleSkip}
            tone="ghost"
            disabled={queue.length <= 1}
            isDarkMode={isDarkMode}
            style={applicationStyles.inputFlex}
          />
          <ActionButton
            label="详情 / 问 AI"
            onPress={() => onOpenDetail(problem.id)}
            tone="ghost"
            isDarkMode={isDarkMode}
            style={applicationStyles.inputFlex}
          />
        </View>
      </>
    );
  };

  return (
    <ScrollView
      style={[applicationStyles.container, { backgroundColor: palette.background }]}
      contentContainerStyle={applicationStyles.content}>
      <PageHeader
        title="今日复习"
        subtitle="先做再看答案，按「不会 / 模糊 / 会了」自评"
        isDarkMode={isDarkMode}
      />
      {totalCount > 0 ? (
        <View style={{ gap: 6 }}>
          <View style={applicationStyles.statusLine}>
            <Text style={[applicationStyles.listItemMeta, { color: palette.textSubtle }]}>
              {`本轮进度 ${completedCount} / ${totalCount}`}
            </Text>
            <Text style={[applicationStyles.listItemMeta, { color: palette.mutedText }]}>
              {`剩余 ${queue.length} 题`}
            </Text>
          </View>
          <ProgressBar progress={progress} tone="primary" isDarkMode={isDarkMode} />
        </View>
      ) : null}

      {current !== undefined ? (
        renderCurrent(current)
      ) : completedCount > 0 ? (
        renderSummary()
      ) : (
        <>
          <EmptyState
            icon="✓"
            title="今天没有到期的题"
            description="新录入的题明天进入复习。选「会了」按 1、2、4、7、15、30 天拉长间隔，「模糊」留在当前档，「不会」回到第一档。"
            isDarkMode={isDarkMode}
          />
          <SectionTitle isDarkMode={isDarkMode}>三档自评怎么选</SectionTitle>
          {RECALL_GRADE_DEFINITIONS.map(definition => (
            <Card key={definition.grade} isDarkMode={isDarkMode} compact>
              <View style={applicationStyles.statusLine}>
                <Text style={[applicationStyles.listItemTitle, { color: palette.text }]}>
                  {`${GRADE_PRESENTATION[definition.grade].icon} ${definition.label}`}
                </Text>
                <Text style={[applicationStyles.listItemMeta, { color: palette.mutedText }]}>
                  {definition.hint}
                </Text>
              </View>
            </Card>
          ))}
        </>
      )}
    </ScrollView>
  );
}
