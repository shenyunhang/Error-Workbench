/* eslint-disable react-native/no-inline-styles -- 选中态、批量面板随主题色动态着色。 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  FlatList,
  Modal,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  countProblemsByErrorCause,
  searchProblems,
  softDeleteProblems,
  updateProblemsAssignment,
  type ProblemRecord,
  type ProblemSearchFilters,
  type ProblemSortOrder,
} from '../../data/database/repository';
import {
  ERROR_CAUSE_CATEGORIES,
  UNCATEGORIZED_ERROR_CAUSE_LABEL,
  parseErrorCauseCategory,
  type ErrorCauseCategory,
} from '../../feature/error_cause/errorCauseCategory';
import {
  PROBLEM_GROUPING_LABELS,
  PROBLEM_GROUPING_MODES,
  buildLibraryRows,
  buildProblemGroups,
  resolveExpandedGroupKeys,
  toggleGroupKey,
  type LibraryListRow,
  type ProblemGroupingMode,
} from '../../feature/library/problemGrouping';
import {
  LIBRARY_FILTER_CHOICES,
  PROBLEM_SORT_CHOICES,
  PROBLEM_TIME_RANGES,
  PROBLEM_TIME_RANGE_LABELS,
  resolveTimeRangeStart,
  type ErrorCauseFilter,
  type LibraryFilter,
  type ProblemTimeRange,
} from '../../feature/library/problemListControls';
import { MAXIMUM_PRINT_PROBLEM_COUNT } from '../../feature/print/printDocument';
import { triggerHaptic } from '../../platform/documentPrinter';
import {
  ActionButton,
  ChoiceChip,
  CompactButton,
  EmptyState,
  GroupHeader,
  PageHeader,
  Pill,
  SectionTitle,
  TextField,
  usePalette,
} from '../components';
import { useDimensions } from '../DimensionContext';
import { ErrorCausePicker, ErrorCausePill } from '../ErrorCausePicker';
import { ProblemThumbnail } from '../ProblemThumbnail';
import { SPACING, applicationStyles } from '../styles';
import {
  UNCLASSIFIED_STUDENT_LABEL,
  UNCLASSIFIED_SUBJECT_LABEL,
} from '../../feature/dimensions/dimensionConstants';

interface LibraryScreenProps {
  isDarkMode: boolean;
  refreshVersion: number;
  onOpenDetail: (problemIdentifier: string) => void;
  onOpenPrintComposer: (problemIdentifiers: readonly string[]) => void;
  onDataChanged: () => void;
  onMessage: (message: string) => void;
  /** 多选模式下接管系统返回键：返回 true 表示已处理（退出多选）。 */
  onBackInterceptorChange: (interceptor: (() => boolean) | null) => void;
}

const PAGE_SIZE = 50;

/** 批量面板里「不修改」的取值。 */
const KEEP_UNCHANGED = Symbol('keep-unchanged');
type BulkValue<T> = T | typeof KEEP_UNCHANGED;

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

function isGroupProblem(problem: ProblemRecord): boolean {
  return Number(problem.is_group ?? 0) === 1;
}

const ProblemCard = React.memo(function ProblemCardContent({
  problem,
  isDarkMode,
  isSelectionMode,
  isSelected,
  onPress,
  onLongPress,
}: {
  problem: ProblemRecord;
  isDarkMode: boolean;
  isSelectionMode: boolean;
  isSelected: boolean;
  onPress: (problem: ProblemRecord) => void;
  onLongPress: (problem: ProblemRecord) => void;
}) {
  const palette = usePalette(isDarkMode);
  const isGroup = isGroupProblem(problem);
  const mastery = describeMastery(problem.mastery_level);
  const isDue =
    !isGroup &&
    problem.due_at !== undefined &&
    problem.due_at !== null &&
    problem.due_at <= Date.now();
  const category = parseErrorCauseCategory(problem.error_cause_category ?? null);

  return (
    <TouchableOpacity
      style={[
        applicationStyles.listItem,
        {
          backgroundColor: isSelected ? palette.primarySoft : palette.surface,
          borderColor: isSelected ? palette.primary : palette.border,
        },
      ]}
      onPress={() => onPress(problem)}
      onLongPress={() => onLongPress(problem)}
      delayLongPress={320}
      activeOpacity={0.85}>
      <View style={applicationStyles.problemCardRow}>
        <ProblemThumbnail
          relativePath={problem.attachment_path}
          boundingBox={problem.attachment_bounding_box}
          isDarkMode={isDarkMode}
          placeholder={isGroup ? '▦' : '✎'}
        />
        <View style={applicationStyles.problemCardBody}>
          <Text
            style={[applicationStyles.listItemTitle, { color: palette.text }]}
            numberOfLines={2}>
            {`${isGroup ? '［大题］' : ''}${problem.stem_text || '（题干为空）'}`}
          </Text>
          <View style={applicationStyles.chipRow}>
            {isGroup ? (
              <Pill label="大题分组" tone="info" isDarkMode={isDarkMode} />
            ) : (
              <>
                <Pill label={mastery.label} tone={mastery.tone} isDarkMode={isDarkMode} />
                {isDue ? (
                  <Pill label="今日待复习" tone="danger" isDarkMode={isDarkMode} />
                ) : null}
                <ErrorCausePill category={category} isDarkMode={isDarkMode} />
              </>
            )}
          </View>
          <Text
            style={[applicationStyles.listItemMeta, { color: palette.mutedText }]}
            numberOfLines={1}>
            {[
              problem.subject_name ?? UNCLASSIFIED_SUBJECT_LABEL,
              problem.student_name ?? UNCLASSIFIED_STUDENT_LABEL,
              isGroup ? '分组容器，不参与复习' : `掌握度 ${problem.mastery_level}/5`,
              formatTimestamp(problem.updated_at),
            ].join(' · ')}
          </Text>
        </View>
        {isSelectionMode ? (
          <View
            style={[
              applicationStyles.selectionMark,
              {
                borderColor: isSelected ? palette.primary : palette.borderStrong,
                backgroundColor: isSelected ? palette.primary : 'transparent',
                opacity: isGroup ? 0.35 : 1,
              },
            ]}>
            {isSelected ? <Text style={applicationStyles.selectionMarkText}>✓</Text> : null}
          </View>
        ) : null}
      </View>
    </TouchableOpacity>
  );
});

interface BulkEditSheetProps {
  visible: boolean;
  count: number;
  isDarkMode: boolean;
  onClose: () => void;
  onApply: (assignment: {
    subjectId?: string | null;
    studentId?: string | null;
    errorCauseCategory?: ErrorCauseCategory | null;
  }) => void;
}

function BulkEditSheet({ visible, count, isDarkMode, onClose, onApply }: BulkEditSheetProps) {
  const palette = usePalette(isDarkMode);
  const { students, subjects } = useDimensions();
  const [subjectId, setSubjectId] = useState<BulkValue<string | null>>(KEEP_UNCHANGED);
  const [studentId, setStudentId] = useState<BulkValue<string>>(KEEP_UNCHANGED);
  const [errorCause, setErrorCause] =
    useState<BulkValue<ErrorCauseCategory | null>>(KEEP_UNCHANGED);

  useEffect(() => {
    if (visible) {
      setSubjectId(KEEP_UNCHANGED);
      setStudentId(KEEP_UNCHANGED);
      setErrorCause(KEEP_UNCHANGED);
    }
  }, [visible]);

  const hasChange =
    subjectId !== KEEP_UNCHANGED ||
    studentId !== KEEP_UNCHANGED ||
    errorCause !== KEEP_UNCHANGED;

  const handleApply = () => {
    const assignment: Parameters<BulkEditSheetProps['onApply']>[0] = {};
    if (subjectId !== KEEP_UNCHANGED) {
      assignment.subjectId = subjectId;
    }
    if (studentId !== KEEP_UNCHANGED) {
      assignment.studentId = studentId;
    }
    if (errorCause !== KEEP_UNCHANGED) {
      assignment.errorCauseCategory = errorCause;
    }
    onApply(assignment);
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <TouchableOpacity
        style={{ flex: 1, backgroundColor: 'rgba(8, 10, 20, 0.45)' }}
        activeOpacity={1}
        onPress={onClose}
      />
      <View
        style={{
          maxHeight: '78%',
          backgroundColor: palette.background,
          borderTopLeftRadius: 20,
          borderTopRightRadius: 20,
        }}>
        <ScrollView contentContainerStyle={applicationStyles.content}>
          <PageHeader
            title={`批量修改 ${count} 题`}
            subtitle="只改动选中的项；保持「不修改」的维度维持原值"
            isDarkMode={isDarkMode}
          />
          <Text style={[applicationStyles.label, { color: palette.textSubtle }]}>学科</Text>
          <View style={applicationStyles.chipRow}>
            <ChoiceChip
              label="不修改"
              isSelected={subjectId === KEEP_UNCHANGED}
              onPress={() => setSubjectId(KEEP_UNCHANGED)}
              isDarkMode={isDarkMode}
            />
            {subjects.map(subject => (
              <ChoiceChip
                key={subject.id}
                label={subject.name}
                isSelected={subjectId === subject.id}
                onPress={() => setSubjectId(subject.id)}
                isDarkMode={isDarkMode}
              />
            ))}
            <ChoiceChip
              label={UNCLASSIFIED_SUBJECT_LABEL}
              isSelected={subjectId === null}
              onPress={() => setSubjectId(null)}
              isDarkMode={isDarkMode}
            />
          </View>
          <Text style={[applicationStyles.label, { color: palette.textSubtle }]}>学生</Text>
          <View style={applicationStyles.chipRow}>
            <ChoiceChip
              label="不修改"
              isSelected={studentId === KEEP_UNCHANGED}
              onPress={() => setStudentId(KEEP_UNCHANGED)}
              isDarkMode={isDarkMode}
            />
            {students.map(student => (
              <ChoiceChip
                key={student.id}
                label={student.name}
                isSelected={studentId === student.id}
                onPress={() => setStudentId(student.id)}
                isDarkMode={isDarkMode}
              />
            ))}
          </View>
          <View style={applicationStyles.chipRow}>
            <ChoiceChip
              label="错因不修改"
              isSelected={errorCause === KEEP_UNCHANGED}
              onPress={() => setErrorCause(KEEP_UNCHANGED)}
              isDarkMode={isDarkMode}
            />
          </View>
          <ErrorCausePicker
            heading="错因分类"
            value={errorCause === KEEP_UNCHANGED ? undefined : errorCause}
            onChange={setErrorCause}
            isDarkMode={isDarkMode}
          />
          <View style={{ flexDirection: 'row', gap: SPACING.small }}>
            <ActionButton
              label="取消"
              tone="secondary"
              onPress={onClose}
              isDarkMode={isDarkMode}
              style={{ flex: 1 }}
            />
            <ActionButton
              label="应用"
              onPress={handleApply}
              disabled={!hasChange}
              isDarkMode={isDarkMode}
              style={{ flex: 1 }}
            />
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}

export default function LibraryScreen({
  isDarkMode,
  refreshVersion,
  onOpenDetail,
  onOpenPrintComposer,
  onDataChanged,
  onMessage,
  onBackInterceptorChange,
}: LibraryScreenProps) {
  const palette = usePalette(isDarkMode);
  const { selection, profilesVersion } = useDimensions();
  const [query, setQuery] = useState('');
  /** 输入框即时更新，真正跑 SQLite 的关键词滞后一小段，避免每敲一个字全表扫描。 */
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [filter, setFilter] = useState<LibraryFilter>('all');
  const [errorCauseFilter, setErrorCauseFilter] = useState<ErrorCauseFilter>('all');
  const [sortOrder, setSortOrder] = useState<ProblemSortOrder>('updated-desc');
  const [timeRange, setTimeRange] = useState<ProblemTimeRange>('all');
  const [includeGroups, setIncludeGroups] = useState(false);
  const [problems, setProblems] = useState<ProblemRecord[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [errorCauseCounts, setErrorCauseCounts] = useState<Map<string, number>>(new Map());
  const [selectedIdentifiers, setSelectedIdentifiers] = useState<Set<string>>(new Set());
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [isBulkSheetVisible, setIsBulkSheetVisible] = useState(false);
  const [groupingMode, setGroupingMode] = useState<ProblemGroupingMode>('date');
  /** 组默认折叠：只有用户点开的组标题才进这个集合。 */
  const [expandedGroupKeys, setExpandedGroupKeys] = useState<readonly string[]>([]);
  /** 搜索期间手动收起的组：不让「命中组自动展开」把它们重新顶开。 */
  const [searchCollapsedKeys, setSearchCollapsedKeys] = useState<readonly string[]>(
    [],
  );
  const isLoadingMoreRef = useRef(false);

  useEffect(() => {
    if (query === debouncedQuery) {
      return undefined;
    }
    const timer = setTimeout(() => setDebouncedQuery(query), 250);
    return () => clearTimeout(timer);
  }, [debouncedQuery, query]);

  const buildFilters = useCallback(
    (limit: number, offset: number): ProblemSearchFilters => {
      const searchFilters: ProblemSearchFilters = {
        query: debouncedQuery,
        dueOnly: filter === 'due',
        limit,
        offset,
        includeGroups,
        dimension: selection,
        sortOrder,
      };
      const updatedAfter = resolveTimeRangeStart(timeRange);
      if (updatedAfter !== null) {
        searchFilters.updatedAfter = updatedAfter;
      }
      if (filter === 'weak') {
        searchFilters.masteryLevel = 0;
      }
      if (filter === 'mastered') {
        searchFilters.masteryLevel = 5;
      }
      if (errorCauseFilter !== 'all') {
        searchFilters.errorCauseCategory = errorCauseFilter;
      }
      return searchFilters;
    },
    [debouncedQuery, errorCauseFilter, filter, includeGroups, selection, sortOrder, timeRange],
  );

  const refresh = useCallback(() => {
    try {
      const firstPage = searchProblems(buildFilters(PAGE_SIZE + 1, 0));
      setHasMore(firstPage.length > PAGE_SIZE);
      setProblems(firstPage.slice(0, PAGE_SIZE));
    } catch (error) {
      onMessage(error instanceof Error ? error.message : '读取错题库失败');
    }
  }, [buildFilters, onMessage]);

  /** 错因分布只看当前学生 / 学科，不必跟着搜索关键词重新聚合。 */
  const refreshErrorCauseCounts = useCallback(() => {
    try {
      const counts = new Map<string, number>();
      for (const row of countProblemsByErrorCause(selection)) {
        counts.set(row.category ?? 'uncategorized', row.count);
      }
      setErrorCauseCounts(counts);
    } catch {
      // 分布只影响 chip 上的数字，读不到时保留上一次的结果，不打断列表。
    }
  }, [selection]);

  useEffect(() => {
    refresh();
  }, [refresh, refreshVersion, profilesVersion]);

  useEffect(() => {
    refreshErrorCauseCounts();
  }, [refreshErrorCauseCounts, refreshVersion, profilesVersion]);

  const loadMore = useCallback(() => {
    if (!hasMore || isLoadingMoreRef.current) {
      return;
    }
    isLoadingMoreRef.current = true;
    try {
      const nextPage = searchProblems(buildFilters(PAGE_SIZE + 1, problems.length));
      setHasMore(nextPage.length > PAGE_SIZE);
      setProblems(current => {
        const known = new Set(current.map(problem => problem.id));
        return [
          ...current,
          ...nextPage.slice(0, PAGE_SIZE).filter(problem => !known.has(problem.id)),
        ];
      });
    } catch (error) {
      onMessage(error instanceof Error ? error.message : '读取更多错题失败');
    } finally {
      isLoadingMoreRef.current = false;
    }
  }, [buildFilters, hasMore, onMessage, problems.length]);

  const exitSelectionMode = useCallback(() => {
    setIsSelectionMode(false);
    setSelectedIdentifiers(new Set());
  }, []);

  // 多选时系统返回键先退出多选，而不是离开错题库。
  useEffect(() => {
    if (!isSelectionMode) {
      onBackInterceptorChange(null);
      return undefined;
    }
    onBackInterceptorChange(() => {
      exitSelectionMode();
      return true;
    });
    return () => onBackInterceptorChange(null);
  }, [exitSelectionMode, isSelectionMode, onBackInterceptorChange]);

  const toggleSelection = useCallback(
    (problem: ProblemRecord) => {
      if (isGroupProblem(problem)) {
        onMessage('大题分组不能批量操作，请进入分组处理子题');
        return;
      }
      triggerHaptic('selection');
      setSelectedIdentifiers(current => {
        const next = new Set(current);
        if (next.has(problem.id)) {
          next.delete(problem.id);
        } else {
          next.add(problem.id);
        }
        return next;
      });
    },
    [onMessage],
  );

  const handlePress = useCallback(
    (problem: ProblemRecord) => {
      if (isSelectionMode) {
        toggleSelection(problem);
        return;
      }
      onOpenDetail(problem.id);
    },
    [isSelectionMode, onOpenDetail, toggleSelection],
  );

  const handleLongPress = useCallback(
    (problem: ProblemRecord) => {
      if (!isSelectionMode) {
        setIsSelectionMode(true);
      }
      toggleSelection(problem);
    },
    [isSelectionMode, toggleSelection],
  );

  const selectableIdentifiers = useMemo(
    () => problems.filter(problem => !isGroupProblem(problem)).map(problem => problem.id),
    [problems],
  );
  const isAllSelected =
    selectableIdentifiers.length > 0 &&
    selectableIdentifiers.every(identifier => selectedIdentifiers.has(identifier));

  const handleToggleAll = useCallback(() => {
    setSelectedIdentifiers(isAllSelected ? new Set() : new Set(selectableIdentifiers));
  }, [isAllSelected, selectableIdentifiers]);

  const selectedList = useMemo(
    () =>
      problems
        .filter(problem => selectedIdentifiers.has(problem.id))
        .map(problem => problem.id),
    [problems, selectedIdentifiers],
  );

  const handleBulkDelete = useCallback(() => {
    if (selectedList.length === 0) {
      return;
    }
    Alert.alert(
      `删除 ${selectedList.length} 道错题？`,
      '题目、复习记录和对话会一起删除，并同步到已配对的设备。此操作无法在 App 内撤销。',
      [
        { text: '取消', style: 'cancel' },
        {
          text: '删除',
          style: 'destructive',
          onPress: () => {
            try {
              const count = softDeleteProblems(selectedList);
              triggerHaptic('success');
              exitSelectionMode();
              onDataChanged();
              onMessage(`已删除 ${count} 道错题`);
            } catch (error) {
              triggerHaptic('warning');
              onMessage(error instanceof Error ? error.message : '批量删除失败');
            }
          },
        },
      ],
    );
  }, [exitSelectionMode, onDataChanged, onMessage, selectedList]);

  const handleBulkApply = useCallback(
    (assignment: Parameters<BulkEditSheetProps['onApply']>[0]) => {
      try {
        const count = updateProblemsAssignment(selectedList, assignment);
        triggerHaptic('success');
        setIsBulkSheetVisible(false);
        exitSelectionMode();
        onDataChanged();
        onMessage(`已修改 ${count} 道错题`);
      } catch (error) {
        triggerHaptic('warning');
        onMessage(error instanceof Error ? error.message : '批量修改失败');
      }
    },
    [exitSelectionMode, onDataChanged, onMessage, selectedList],
  );

  const handlePrintSelection = useCallback(() => {
    onOpenPrintComposer(selectedList);
    exitSelectionMode();
  }, [exitSelectionMode, onOpenPrintComposer, selectedList]);

  /** 不进多选，直接把当前筛选结果（按当前排序的前 60 题）拿去组卷。 */
  const handlePrintFiltered = useCallback(() => {
    try {
      const matched = searchProblems({
        ...buildFilters(MAXIMUM_PRINT_PROBLEM_COUNT, 0),
        includeGroups: false,
      });
      onOpenPrintComposer(matched.map(problem => problem.id));
    } catch (error) {
      onMessage(error instanceof Error ? error.message : '读取组卷题目失败');
    }
  }, [buildFilters, onMessage, onOpenPrintComposer]);

  // 分组只改展示行：筛选、排序、分页、多选、组卷始终用完整的 problems。
  const groups = useMemo(
    () => buildProblemGroups(problems, groupingMode),
    [groupingMode, problems],
  );
  const effectiveExpandedKeys = useMemo(
    () =>
      resolveExpandedGroupKeys(
        groups,
        expandedGroupKeys,
        query,
        searchCollapsedKeys,
      ),
    [expandedGroupKeys, groups, query, searchCollapsedKeys],
  );
  const rows = useMemo<LibraryListRow<ProblemRecord>[]>(
    () => buildLibraryRows(groups, groupingMode, effectiveExpandedKeys),
    [effectiveExpandedKeys, groupingMode, groups],
  );

  const handleGroupingModeChange = useCallback((mode: ProblemGroupingMode) => {
    setGroupingMode(mode);
    setExpandedGroupKeys([]);
    setSearchCollapsedKeys([]);
  }, []);

  const handleToggleGroup = useCallback(
    (key: string) => {
      const nextExpanded = toggleGroupKey(effectiveExpandedKeys, key);
      if (query.trim().length > 0) {
        // 搜索时只记「手动收起」，不清空搜索后用户原本的展开状态。
        setSearchCollapsedKeys(current => {
          const next = new Set(current);
          if (nextExpanded.includes(key)) {
            next.delete(key);
          } else {
            next.add(key);
          }
          return [...next];
        });
        return;
      }
      setExpandedGroupKeys(nextExpanded);
    },
    [effectiveExpandedKeys, query],
  );

  const isAllGroupsExpanded =
    groupingMode !== 'none' &&
    groups.length > 0 &&
    groups.every(group => effectiveExpandedKeys.includes(group.key));

  const handleToggleAllGroups = useCallback(() => {
    const nextExpanded = isAllGroupsExpanded
      ? []
      : groups.map(group => group.key);
    if (query.trim().length > 0) {
      setSearchCollapsedKeys(
        isAllGroupsExpanded
          ? groups.map(group => group.key)
          : [],
      );
      return;
    }
    setExpandedGroupKeys(nextExpanded);
  }, [groups, isAllGroupsExpanded, query]);

  const totalCount = Array.from(errorCauseCounts.values()).reduce((sum, value) => sum + value, 0);
  const hasActiveFilters =
    query.trim().length > 0 ||
    filter !== 'all' ||
    errorCauseFilter !== 'all' ||
    timeRange !== 'all' ||
    sortOrder !== 'updated-desc';

  const clearFilters = useCallback(() => {
    setQuery('');
    setDebouncedQuery('');
    setFilter('all');
    setErrorCauseFilter('all');
    setTimeRange('all');
    setSortOrder('updated-desc');
  }, []);

  const renderItem = useCallback(
    ({ item }: { item: LibraryListRow<ProblemRecord> }) =>
      item.kind === 'group' ? (
        <GroupHeader
          title={item.title}
          count={item.count}
          isExpanded={item.isExpanded}
          isDarkMode={isDarkMode}
          onPress={() => handleToggleGroup(item.key)}
        />
      ) : (
        <ProblemCard
          problem={item.problem}
          isDarkMode={isDarkMode}
          isSelectionMode={isSelectionMode}
          isSelected={selectedIdentifiers.has(item.problem.id)}
          onPress={handlePress}
          onLongPress={handleLongPress}
        />
      ),
    [
      handleLongPress,
      handlePress,
      handleToggleGroup,
      isDarkMode,
      isSelectionMode,
      selectedIdentifiers,
    ],
  );

  const header = useMemo(
    () => (
    <View style={{ gap: SPACING.medium, paddingBottom: SPACING.medium }}>
      <PageHeader
        title="错题库"
        subtitle="筛选 · 校对 · 组卷 · 长按多选"
        isDarkMode={isDarkMode}
        right={
          <CompactButton
            label="⎙ 组卷"
            onPress={handlePrintFiltered}
            isDarkMode={isDarkMode}
            disabled={problems.length === 0}
          />
        }
      />
      <TextField
        value={query}
        onChangeText={setQuery}
        placeholder="搜索题干、答案或解析"
        isDarkMode={isDarkMode}
      />
      <View style={applicationStyles.chipRow}>
        {LIBRARY_FILTER_CHOICES.map(choice => (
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
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={{ flexDirection: 'row', gap: SPACING.small }}>
          <ChoiceChip
            label={`全部错因 ${totalCount}`}
            isSelected={errorCauseFilter === 'all'}
            onPress={() => setErrorCauseFilter('all')}
            isDarkMode={isDarkMode}
          />
          {ERROR_CAUSE_CATEGORIES.map(definition => (
            <ChoiceChip
              key={definition.key}
              label={`${definition.label} ${errorCauseCounts.get(definition.key) ?? 0}`}
              isSelected={errorCauseFilter === definition.key}
              onPress={() => setErrorCauseFilter(definition.key)}
              isDarkMode={isDarkMode}
            />
          ))}
          <ChoiceChip
            label={`${UNCATEGORIZED_ERROR_CAUSE_LABEL} ${errorCauseCounts.get('uncategorized') ?? 0}`}
            isSelected={errorCauseFilter === 'uncategorized'}
            onPress={() => setErrorCauseFilter('uncategorized')}
            isDarkMode={isDarkMode}
          />
        </View>
      </ScrollView>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={{ flexDirection: 'row', gap: SPACING.small, alignItems: 'center' }}>
          <Text style={[applicationStyles.listItemMeta, { color: palette.mutedText }]}>
            排序
          </Text>
          {PROBLEM_SORT_CHOICES.map(choice => (
            <CompactButton
              key={choice.key}
              label={choice.label}
              isActive={sortOrder === choice.key}
              onPress={() => setSortOrder(choice.key)}
              isDarkMode={isDarkMode}
            />
          ))}
        </View>
      </ScrollView>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={{ flexDirection: 'row', gap: SPACING.small, alignItems: 'center' }}>
          <Text style={[applicationStyles.listItemMeta, { color: palette.mutedText }]}>
            时间
          </Text>
          {PROBLEM_TIME_RANGES.map(range => (
            <ChoiceChip
              key={range}
              label={PROBLEM_TIME_RANGE_LABELS[range]}
              isSelected={timeRange === range}
              onPress={() => setTimeRange(range)}
              isDarkMode={isDarkMode}
            />
          ))}
        </View>
      </ScrollView>
      <View style={applicationStyles.chipRow}>
        <Text style={[applicationStyles.listItemMeta, { color: palette.mutedText }]}>
          分组
        </Text>
        {PROBLEM_GROUPING_MODES.map(mode => (
          <ChoiceChip
            key={mode}
            label={PROBLEM_GROUPING_LABELS[mode]}
            isSelected={groupingMode === mode}
            onPress={() => handleGroupingModeChange(mode)}
            isDarkMode={isDarkMode}
          />
        ))}
        {groupingMode !== 'none' ? (
          <CompactButton
            label={isAllGroupsExpanded ? '全部收起' : '全部展开'}
            onPress={handleToggleAllGroups}
            isDarkMode={isDarkMode}
            disabled={groups.length === 0}
          />
        ) : null}
      </View>
      <SectionTitle
        isDarkMode={isDarkMode}
        trailing={
          <Pill
            label={hasMore ? `已加载 ${problems.length} 题` : `共 ${problems.length} 题`}
            tone="neutral"
            isDarkMode={isDarkMode}
          />
        }>
        题目列表
      </SectionTitle>
    </View>
  ),
    [
      errorCauseCounts,
      errorCauseFilter,
      filter,
      groupingMode,
      groups.length,
      handleGroupingModeChange,
      handlePrintFiltered,
      handleToggleAllGroups,
      hasMore,
      includeGroups,
      isAllGroupsExpanded,
      isDarkMode,
      palette.mutedText,
      problems.length,
      query,
      sortOrder,
      timeRange,
      totalCount,
    ],
  );

  const emptyState = useMemo(
    () => (
      <EmptyState
        icon="▤"
        title={hasActiveFilters ? '这些筛选条件下没有错题' : '错题库还是空的'}
        description={
          hasActiveFilters
            ? '换个关键词、放宽时间范围或错因条件试试；也可以一键清空筛选。当前学生与学科可在左上角菜单里切换。'
            : '先到首页点「录入错题」，拍下或选一张题目照片，识别校对后就会出现在这里。'
        }
        actionLabel={hasActiveFilters ? '清空筛选' : undefined}
        onAction={hasActiveFilters ? clearFilters : undefined}
        isDarkMode={isDarkMode}
      />
    ),
    [clearFilters, hasActiveFilters, isDarkMode],
  );

  const footer = useMemo(
    () =>
      problems.length > 0 ? (
        <View style={applicationStyles.listFooter}>
          <Text style={[applicationStyles.listItemMeta, { color: palette.mutedText }]}>
            {hasMore ? '继续上滑加载更多' : '没有更多了 · 长按题目可多选批量处理'}
          </Text>
        </View>
      ) : undefined,
    [hasMore, palette.mutedText, problems.length],
  );

  return (
    <View style={[applicationStyles.container, { backgroundColor: palette.background }]}>
      <FlatList
        data={rows}
        keyExtractor={row => row.key}
        renderItem={renderItem}
        extraData={selectedIdentifiers}
        ListHeaderComponent={header}
        ItemSeparatorComponent={ListSeparator}
        ListEmptyComponent={emptyState}
        ListFooterComponent={footer}
        onEndReached={loadMore}
        onEndReachedThreshold={0.4}
        contentContainerStyle={[applicationStyles.content, { gap: 0 }]}
        keyboardShouldPersistTaps="handled"
        initialNumToRender={8}
        windowSize={9}
        removeClippedSubviews
      />

      {isSelectionMode ? (
        <View
          style={[
            applicationStyles.selectionBar,
            { backgroundColor: palette.surface, borderTopColor: palette.border },
          ]}>
          <Text style={[applicationStyles.selectionBarLabel, { color: palette.text }]}>
            {`已选 ${selectedList.length} 题`}
          </Text>
          <CompactButton
            label={isAllSelected ? '全不选' : '全选'}
            onPress={handleToggleAll}
            isDarkMode={isDarkMode}
          />
          <CompactButton
            label="改归属"
            onPress={() => setIsBulkSheetVisible(true)}
            disabled={selectedList.length === 0}
            isDarkMode={isDarkMode}
          />
          <CompactButton
            label="组卷"
            onPress={handlePrintSelection}
            disabled={selectedList.length === 0}
            isDarkMode={isDarkMode}
          />
          <CompactButton
            label="删除"
            onPress={handleBulkDelete}
            disabled={selectedList.length === 0}
            isDarkMode={isDarkMode}
          />
          <CompactButton label="✕" onPress={exitSelectionMode} isDarkMode={isDarkMode} />
        </View>
      ) : null}

      <BulkEditSheet
        visible={isBulkSheetVisible}
        count={selectedList.length}
        isDarkMode={isDarkMode}
        onClose={() => setIsBulkSheetVisible(false)}
        onApply={handleBulkApply}
      />
    </View>
  );
}

function ListSeparator() {
  return <View style={{ height: SPACING.medium }} />;
}

