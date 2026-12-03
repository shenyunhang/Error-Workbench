import React, { useCallback, useEffect, useState } from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import {
  searchProblems,
  type ProblemRecord,
  type ProblemSearchFilters,
} from '../../data/database/repository';
import {
  ChoiceChip,
  MessageText,
  SectionTitle,
  TextField,
  usePalette,
} from '../components';
import { applicationStyles } from '../styles';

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

export default function LibraryScreen({
  isDarkMode,
  refreshVersion,
  onOpenDetail,
  onMessage,
}: LibraryScreenProps) {
  const palette = usePalette(isDarkMode);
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
  }, [filter, includeGroups, onMessage, query]);

  useEffect(() => {
    refresh();
  }, [refresh, refreshVersion]);

  return (
    <ScrollView
      style={[applicationStyles.container, { backgroundColor: palette.background }]}
      contentContainerStyle={applicationStyles.content}>
      <Text style={[applicationStyles.title, { color: palette.text }]}>
        错题库
      </Text>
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

      <SectionTitle isDarkMode={isDarkMode}>
        {`共 ${problems.length} 题`}
      </SectionTitle>

      {problems.length === 0 ? (
        <MessageText isDarkMode={isDarkMode}>
          还没有符合条件的错题。先到「首页」拍照录入，或调整筛选条件。
        </MessageText>
      ) : (
        problems.map(problem => (
          <TouchableOpacity
            key={problem.id}
            style={[
              applicationStyles.listItem,
              { backgroundColor: palette.surface, borderColor: palette.border },
            ]}
            onPress={() => onOpenDetail(problem.id)}>
            <Text
              style={[applicationStyles.listItemTitle, { color: palette.text }]}
              numberOfLines={2}>
              {`${Number(problem.is_group ?? 0) === 1 ? '［大题］' : ''}${problem.stem_text || '（题干为空）'}`}
            </Text>
            <Text
              style={[applicationStyles.listItemMeta, { color: palette.mutedText }]}>
              {Number(problem.is_group ?? 0) === 1
                ? '分组容器 · 不参与复习排程 · 点开可查看子题'
                : `难度 ${problem.difficulty} · 掌握度 ${problem.mastery_level} · 更新 ${formatTimestamp(problem.updated_at)}`}
            </Text>
            {problem.due_at !== undefined &&
            problem.due_at !== null &&
            problem.due_at <= Date.now() ? (
              <Text style={[applicationStyles.listItemMeta, { color: palette.secondary }]}>
                今日待复习
              </Text>
            ) : null}
          </TouchableOpacity>
        ))
      )}
    </ScrollView>
  );
}
