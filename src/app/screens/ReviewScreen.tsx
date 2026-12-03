import React, { useCallback, useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import {
  listDueReviewProblems,
  recordReviewAnswer,
  type ProblemRecord,
} from '../../data/database/repository';
import {
  ActionButton,
  Card,
  MessageText,
  PageHeader,
  StatusLine,
  usePalette,
} from '../components';
import { useDimensions } from '../DimensionContext';
import { applicationStyles } from '../styles';

interface ReviewScreenProps {
  isDarkMode: boolean;
  refreshVersion: number;
  onDataChanged: () => void;
  onMessage: (message: string) => void;
  onOpenDetail: (problemIdentifier: string) => void;
}

interface SessionTally {
  correct: number;
  incorrect: number;
}

export default function ReviewScreen({
  isDarkMode,
  refreshVersion,
  onDataChanged,
  onMessage,
  onOpenDetail,
}: ReviewScreenProps) {
  const palette = usePalette(isDarkMode);
  const { selection, profilesVersion } = useDimensions();
  const [queue, setQueue] = useState<ProblemRecord[]>([]);
  const [showAnswer, setShowAnswer] = useState(false);
  const [tally, setTally] = useState<SessionTally>({ correct: 0, incorrect: 0 });

  const refresh = useCallback(() => {
    try {
      setQueue(listDueReviewProblems(Date.now(), 100, selection));
    } catch (error) {
      onMessage(error instanceof Error ? error.message : '读取复习队列失败');
    }
  }, [onMessage, selection]);

  useEffect(() => {
    refresh();
  }, [refresh, refreshVersion, profilesVersion]);

  const handleAnswer = useCallback(
    (isCorrect: boolean) => {
      const current = queue[0];
      if (current === undefined) {
        return;
      }
      try {
        recordReviewAnswer({
          problemIdentifier: current.id,
          isCorrect,
        });
        setTally(previous => ({
          correct: previous.correct + (isCorrect ? 1 : 0),
          incorrect: previous.incorrect + (isCorrect ? 0 : 1),
        }));
        setShowAnswer(false);
        setQueue(previous => previous.slice(1));
        onDataChanged();
      } catch (error) {
        onMessage(error instanceof Error ? error.message : '记录复习结果失败');
      }
    },
    [onDataChanged, onMessage, queue],
  );

  const current = queue[0];

  return (
    <ScrollView
      style={[applicationStyles.container, { backgroundColor: palette.background }]}
      contentContainerStyle={applicationStyles.content}>
      <PageHeader
        title="今日复习"
        subtitle="按间隔复习队列逐题作答"
        isDarkMode={isDarkMode}
      />
      <Card isDarkMode={isDarkMode}>
        <StatusLine label="队列剩余" value={String(queue.length)} isDarkMode={isDarkMode} />
        <StatusLine label="本次答对" value={String(tally.correct)} isDarkMode={isDarkMode} />
        <StatusLine label="本次答错" value={String(tally.incorrect)} isDarkMode={isDarkMode} />
      </Card>

      {current === undefined ? (
        <MessageText isDarkMode={isDarkMode}>
          当前没有到期题目。答错会重置到第一档，连续答对则按 1、2、4、7、15、30 天递进。
        </MessageText>
      ) : (
        <>
          <Card isDarkMode={isDarkMode}>
            <Text
              style={[applicationStyles.sectionTitle, { color: palette.text }]}>
              题干
            </Text>
            <Text style={[applicationStyles.message, { color: palette.text }]}>
              {current.stem_text || '（题干为空）'}
            </Text>
            <Text
              style={[applicationStyles.listItemMeta, { color: palette.mutedText }]}>
              {`掌握度 ${current.mastery_level} · 难度 ${current.difficulty}`}
            </Text>
          </Card>

          {showAnswer ? (
            <Card isDarkMode={isDarkMode}>
              <Text
                style={[applicationStyles.sectionTitle, { color: palette.text }]}>
                参考答案与解析
              </Text>
              <Text style={[applicationStyles.message, { color: palette.text }]}>
                {current.answer || '（未记录答案）'}
              </Text>
              <View style={applicationStyles.divider} />
              <Text style={[applicationStyles.message, { color: palette.mutedText }]}>
                {current.analysis || '（未记录解析）'}
              </Text>
            </Card>
          ) : (
            <ActionButton
              label="显示答案与解析"
              onPress={() => setShowAnswer(true)}
              tone="secondary"
            />
          )}

          <View style={applicationStyles.inputRow}>
            <ActionButton
              label="答错了"
              onPress={() => handleAnswer(false)}
              tone="danger"
              style={applicationStyles.inputFlex}
            />
            <ActionButton
              label="答对了"
              onPress={() => handleAnswer(true)}
              style={applicationStyles.inputFlex}
            />
          </View>
          <ActionButton
            label="查看并编辑本题详情"
            onPress={() => onOpenDetail(current.id)}
            tone="secondary"
          />
        </>
      )}
    </ScrollView>
  );
}
