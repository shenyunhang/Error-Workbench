import React, { useCallback, useEffect, useState } from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import {
  searchProblems,
  type ProblemRecord,
  type ProblemSearchFilters,
} from '../../data/database/repository';
import {
  ChoiceChip,
  EmptyState,
  PageHeader,
  Pill,
  SectionTitle,
  TextField,
  usePalette,
} from '../components';
import { useDimensions } from '../DimensionContext';
import { applicationStyles } from '../styles';
import {
  UNCLASSIFIED_STUDENT_LABEL,
  UNCLASSIFIED_SUBJECT_LABEL,
} from '../../feature/dimensions/dimensionConstants';

export type LibraryFilter = 'all' | 'due' | 'weak' | 'mastered';

interface LibraryScreenProps {
  isDarkMode: boolean;
  refreshVersion: number;
  onOpenDetail: (problemIdentifier: string) => void;
  onMessage: (message: string) => void;
}

const FILTER_CHOICES: Array<{ key: LibraryFilter; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'due', label: '待复习' },
  { key: 'weak', label: '待巩固' },
  { key: 'mastered', label: '已掌握' },
];

function formatTimestamp(value: number): string {
  if (value <= 0) {
    return '';
  }
  return new Date(value).toLocaleDateString();
}

function describeMastery(level: number): {
  label: string;
  tone: 'success' | 'warning' | 'danger';
} {
  if (level >= 4) {
    return { label: '已掌握', tone: 'success' };
  }
  if (level <= 1) {
    return { label: '待巩固', tone: 'danger' };
  }
  return { label: '掌握中', tone: 'warning' };
}

function ProblemCard({
  problem,
  isDarkMode,
  onPress,
}: {
  problem: ProblemRecord;
  isDarkMode: boolean;
  onPress: () => void;
}) {
  const palette = usePalette(isDarkMode);
  const isGroup = Number(problem.is_group ?? 0) === 1;
  const mastery = describeMastery(problem.mastery_level);
  const isDue =
    !isGroup &&
    problem.due_at !== undefined &&
    problem.due_at !== null &&
    problem.due_at <= Date.now();

  return (
    <TouchableOpacity
      style={[
        applicationStyles.listItem,
        { backgroundColor: palette.surface, borderColor: palette.border },
      ]}
      onPress={onPress}
      activeOpacity={0.85}>
      <View style={applicationStyles.statusLine}>
        <View style={applicationStyles.chipRow}>
          <Pill
            label={isGroup ? '大题分组' : `难度 ${problem.difficulty}`}
            tone={isGroup ? 'info' : 'primary'}
            isDarkMode={isDarkMode}
          />
          {isGroup ? null : (
            <Pill label={mastery.label} tone={mastery.tone} isDarkMode={isDarkMode} />
          )}
          {isDue ? (
            <Pill label="今日待复习" tone="danger" isDarkMode={isDarkMode} />
          ) : null}
          <Pill
            label={problem.subject_name ?? UNCLASSIFIED_SUBJECT_LABEL}
            tone="info"
            isDarkMode={isDarkMode}
          />
          <Pill
            label={problem.student_name ?? UNCLASSIFIED_STUDENT_LABEL}
            tone="neutral"
            isDarkMode={isDarkMode}
          />
        </View>
        <Text style={[applicationStyles.listItemMeta, { color: palette.mutedText }]}>
          {formatTimestamp(problem.updated_at)}
        </Text>
      </View>

      <Text
        style={[applicationStyles.listItemTitle, { color: palette.text }]}
        numberOfLines={2}>
        {`${isGroup ? '［大题］' : ''}${problem.stem_text || '（题干为空）'}`}
      </Text>

      {isGroup ? (
        <Text style={[applicationStyles.listItemMeta, { color: palette.mutedText }]}>
          分组容器 · 不参与复习排程 · 点开可查看子题
        </Text>
      ) : problem.answer ? (
        <Text
          style={[applicationStyles.note, { color: palette.textSubtle }]}
          numberOfLines={1}>
          {`正确答案：${problem.answer}`}
        </Text>
      ) : null}

      <View style={applicationStyles.statusLine}>
        <Text style={[applicationStyles.listItemMeta, { color: palette.mutedText }]}>
          {isGroup
            ? '查看子题列表'
            : `掌握度 ${problem.mastery_level}/5 · 点击查看解析与举一反三`}
        </Text>
        <Text style={[applicationStyles.sectionTitle, { color: palette.primary }]}>
          ›
        </Text>
      </View>
    </TouchableOpacity>
  );
}

export default function LibraryScreen({
  isDarkMode,
  refreshVersion,
  onOpenDetail,
  onMessage,
}: LibraryScreenProps) {
  const palette = usePalette(isDarkMode);
  const { selection, profilesVersion } = useDimensions();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<LibraryFilter>('all');
  const [includeGroups, setIncludeGroups] = useState(false);
  const [problems, setProblems] = useState<ProblemRecord[]>([]);

  const refresh = useCallback(() => {
    const searchFilters: ProblemSearchFilters = {
      query,
      dueOnly: filter === 'due',
      limit: 200,
      includeGroups,
      dimension: selection,
    };
    if (filter === 'weak') {
      searchFilters.masteryLevel = 0;
    }
    if (filter === 'mastered') {
      searchFilters.masteryLevel = 5;
    }
    try {
      setProblems(searchProblems(searchFilters));
    } catch (error) {
      onMessage(error instanceof Error ? error.message : '读取错题库失败');
    }
  }, [filter, includeGroups, onMessage, query, selection]);

  useEffect(() => {
    refresh();
  }, [refresh, refreshVersion, profilesVersion]);

  return (
    <ScrollView
      style={[applicationStyles.container, { backgroundColor: palette.background }]}
      contentContainerStyle={applicationStyles.content}>
      <PageHeader
        title="错题库"
        subtitle="筛选 · 校对 · 重做"
        isDarkMode={isDarkMode}
      />
      <TextField
        value={query}
        onChangeText={setQuery}
        placeholder="搜索题干、答案或解析"
        isDarkMode={isDarkMode}
      />
      <View style={applicationStyles.chipRow}>
        {FILTER_CHOICES.map(choice => (
          <ChoiceChip
            key={choice.key}
            label={choice.label}
            isSelected={filter === choice.key}
            onPress={() => setFilter(choice.key)}
            isDarkMode={isDarkMode}
          />
        ))}
        <ChoiceChip
          label="显示大题分组"
          isSelected={includeGroups}
          onPress={() => setIncludeGroups(current => !current)}
          isDarkMode={isDarkMode}
        />
      </View>

      <SectionTitle
        isDarkMode={isDarkMode}
        trailing={
          <Pill
            label={`共 ${problems.length} 题`}
            tone="neutral"
            isDarkMode={isDarkMode}
          />
        }>
        题目列表
      </SectionTitle>

      {problems.length === 0 ? (
        <EmptyState
          icon="▤"
          title="还没有符合条件的错题"
          description="先到首页拍照录入，或用「当前划分」打开侧滑抽屉切换学生与学科、调整下方筛选条件。"
          isDarkMode={isDarkMode}
        />
      ) : (
        problems.map(problem => (
          <ProblemCard
            key={problem.id}
            problem={problem}
            isDarkMode={isDarkMode}
            onPress={() => onOpenDetail(problem.id)}
          />
        ))
      )}
    </ScrollView>
  );
}
