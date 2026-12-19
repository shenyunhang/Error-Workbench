/* eslint-disable react-native/no-inline-styles -- 题目勾选态随主题色动态着色。 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Image, ScrollView, Text, View } from 'react-native';
import {
  getProblemsByIdentifiers,
  type ProblemDetail,
  type ProblemSortOrder,
} from '../../data/database/repository';
import {
  ATTACHMENT_DIRECTORY,
  resolveAttachmentAbsolutePath,
} from '../../data/attachment_store';
import { parseNormalizedBoundingBox } from '../../feature/capture/boundingBox';
import {
  ERROR_CAUSE_FILTER_CHOICES,
  LIBRARY_FILTER_CHOICES,
  PROBLEM_SORT_CHOICES,
  PROBLEM_TIME_RANGES,
  PROBLEM_TIME_RANGE_LABELS,
  buildComposerGroups,
  countErrorCauseFilterValues,
  filterComposerProblems,
  type ErrorCauseFilter,
  type GroupedComposerProblem,
  type LibraryFilter,
  type ProblemTimeRange,
} from '../../feature/library/problemListControls';
import {
  PROBLEM_GROUPING_LABELS,
  PROBLEM_GROUPING_MODES,
  buildLibraryRows,
  resolveExpandedGroupKeys,
  toggleGroupKey,
  type LibraryListRow,
  type ProblemGroupingMode,
} from '../../feature/library/problemGrouping';
import {
  AUTOMATIC_FIGURE_MAXIMUM_LIMITS_MM,
  AUTOMATIC_FIGURE_MINIMUM_LIMITS_MM,
  DEFAULT_PRINT_OPTIONS,
  FIGURE_SIZE_LABELS,
  MAXIMUM_PRINT_PROBLEM_COUNT,
  buildPrintDocument,
  resolveFigureLimits,
  type AnswerSpace,
  type FigureSize,
  type PrintImage,
  type PrintOptions,
  type PrintProblem,
  type PrintTemplate,
} from '../../feature/print/printDocument';
import {
  isDocumentPrinterAvailable,
  printHtmlDocument,
  triggerHaptic,
} from '../../platform/documentPrinter';
import {
  ActionButton,
  Banner,
  Card,
  ChoiceChip,
  CircularPageHeader,
  CompactButton,
  EmptyState,
  GroupHeader,
  MessageText,
  Pill,
  SectionTitle,
  TextField,
  ToggleRow,
  usePalette,
} from '../components';
import { useDimensions } from '../DimensionContext';
import { ErrorCausePill } from '../ErrorCausePicker';
import { SPACING, applicationStyles } from '../styles';

interface PrintComposerScreenProps {
  isDarkMode: boolean;
  problemIdentifiers: readonly string[];
  backLabel: string;
  onBack: () => void;
  onMessage: (message: string) => void;
}

const TEMPLATE_CHOICES: Array<{ key: PrintTemplate; label: string; description: string }> = [
  {
    key: 'practice',
    label: '练习卷',
    description: '只印题目并留作答空白，答案与解析集中放在最后一页，适合先做后对。',
  },
  {
    key: 'notebook',
    label: '错题本',
    description: '每题一张卡片：题目、正确答案、解析、错因与掌握度，适合装订复盘。',
  },
];

const ANSWER_SPACE_CHOICES: Array<{ key: AnswerSpace; label: string }> = [
  { key: 'none', label: '不留' },
  { key: 'small', label: '少量' },
  { key: 'large', label: '大量' },
];

function readImageSize(
  relativePath: string,
): Promise<{ width: number; height: number } | null> {
  return new Promise(resolve => {
    Image.getSize(
      `file://${resolveAttachmentAbsolutePath(relativePath)}`,
      (width, height) => resolve({ width, height }),
      () => resolve(null),
    );
  });
}

async function buildPrintImage(
  attachment: ProblemDetail['attachments'][number] | undefined,
): Promise<PrintImage | null> {
  if (attachment === undefined || attachment.relativePath.length === 0) {
    return null;
  }
  return {
    relativePath: attachment.relativePath,
    boundingBox: parseNormalizedBoundingBox(attachment.boundingBox),
    naturalSize: await readImageSize(attachment.relativePath),
  };
}

async function toPrintProblem(
  detail: ProblemDetail,
  resolveSubjectName: (identifier: string | null) => string,
): Promise<PrintProblem> {
  const original = detail.attachments.find(
    entry => entry.role === 'original' && entry.relativePath.length > 0,
  );
  const clean = detail.attachments.find(
    entry => entry.role === 'handwriting-removed' && entry.relativePath.length > 0,
  );
  return {
    identifier: detail.identifier,
    stemText: detail.stemText,
    answer: detail.answer,
    analysis: detail.analysis,
    errorCause: detail.errorCause,
    errorCauseCategory: detail.errorCauseCategory,
    knowledgePoints: detail.knowledgePoints,
    masteryLevel: detail.masteryLevel,
    subjectName: detail.subjectId === null ? '' : resolveSubjectName(detail.subjectId),
    originalImage: await buildPrintImage(original),
    cleanImage: await buildPrintImage(clean),
  };
}

/** 题目清单卡片：勾选态与卷面第几题来自筛选后的顺序，与分组折叠无关。 */
const ComposerProblemCard = React.memo(function ComposerProblemCardContent({
  detail,
  printIndex,
  isDarkMode,
  onPress,
}: {
  detail: ProblemDetail;
  printIndex: number | undefined;
  isDarkMode: boolean;
  /** 传稳定的按 id 回调，卡片才能真正命中 React.memo。 */
  onPress: (identifier: string) => void;
}) {
  const palette = usePalette(isDarkMode);
  const isSelected = printIndex !== undefined;
  return (
    <Card
      isDarkMode={isDarkMode}
      compact
      onPress={() => onPress(detail.identifier)}
      style={{
        borderColor: isSelected ? palette.primary : palette.border,
        opacity: isSelected ? 1 : 0.6,
      }}>
      <View style={applicationStyles.chipRow}>
        <View
          style={[
            applicationStyles.selectionMark,
            {
              borderColor: isSelected ? palette.primary : palette.borderStrong,
              backgroundColor: isSelected ? palette.primary : 'transparent',
            },
          ]}>
          {isSelected ? <Text style={applicationStyles.selectionMarkText}>✓</Text> : null}
        </View>
        <Pill
          label={printIndex === undefined ? '不入卷' : `第 ${printIndex + 1} 题`}
          tone={isSelected ? 'primary' : 'neutral'}
          isDarkMode={isDarkMode}
        />
        <ErrorCausePill category={detail.errorCauseCategory} isDarkMode={isDarkMode} />
        {printIndex !== undefined && printIndex >= MAXIMUM_PRINT_PROBLEM_COUNT ? (
          <Pill label="超出上限，不打印" tone="warning" isDarkMode={isDarkMode} />
        ) : null}
      </View>
      <Text
        style={[applicationStyles.listItemTitle, { color: palette.text }]}
        numberOfLines={2}>
        {detail.stemText || '（题干为空）'}
      </Text>
    </Card>
  );
});

export default function PrintComposerScreen({
  isDarkMode,
  problemIdentifiers,
  backLabel,
  onBack,
  onMessage,
}: PrintComposerScreenProps) {
  const palette = usePalette(isDarkMode);
  const { resolveSubjectName, selection, resolveStudentName } = useDimensions();
  const [details, setDetails] = useState<ProblemDetail[]>([]);
  const [options, setOptions] = useState<Omit<PrintOptions, 'generatedAt'>>(() => ({
    ...DEFAULT_PRINT_OPTIONS,
    subtitle: '',
  }));
  const [isPrinting, setIsPrinting] = useState(false);
  const [localMessage, setLocalMessage] = useState<string | null>(null);
  /** 题目清单里被取消勾选的题；默认全部入选，重新进入页面时清空。 */
  const [excludedIdentifiers, setExcludedIdentifiers] = useState<Set<string>>(
    new Set(),
  );
  // 与错题库同款筛选状态；组卷页在本地对已带入的 ProblemDetail 数组执行。
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<LibraryFilter>('all');
  const [errorCauseFilter, setErrorCauseFilter] = useState<ErrorCauseFilter>('all');
  const [timeRange, setTimeRange] = useState<ProblemTimeRange>('all');
  const [sortOrder, setSortOrder] = useState<ProblemSortOrder>('updated-desc');
  const [groupingMode, setGroupingMode] = useState<ProblemGroupingMode>('date');
  /** 组默认折叠：只有用户点开的组标题才进这个集合。 */
  const [expandedGroupKeys, setExpandedGroupKeys] = useState<readonly string[]>([]);
  /** 搜索期间手动收起的组：不让「命中组自动展开」把它们重新顶开。 */
  const [searchCollapsedKeys, setSearchCollapsedKeys] = useState<readonly string[]>(
    [],
  );

  useEffect(() => {
    try {
      setDetails(
        getProblemsByIdentifiers(problemIdentifiers).filter(detail => !detail.isGroup),
      );
      setExcludedIdentifiers(new Set());
    } catch (error) {
      onMessage(error instanceof Error ? error.message : '读取组卷题目失败');
    }
  }, [onMessage, problemIdentifiers]);

  // 页眉默认带上当前学生与学科，用户仍可改。
  useEffect(() => {
    const parts: string[] = [];
    if (typeof selection.studentId === 'string') {
      parts.push(resolveStudentName(selection.studentId));
    }
    if (typeof selection.subjectId === 'string') {
      parts.push(resolveSubjectName(selection.subjectId));
    }
    setOptions(current => ({ ...current, subtitle: parts.join(' · ') }));
  }, [resolveStudentName, resolveSubjectName, selection.studentId, selection.subjectId]);

  const updateOption = useCallback(
    <Key extends keyof Omit<PrintOptions, 'generatedAt'>>(
      key: Key,
      value: PrintOptions[Key],
    ) => {
      setOptions(current => ({ ...current, [key]: value }));
    },
    [],
  );

  const handleTemplateChange = useCallback((template: PrintTemplate) => {
    setOptions(current => ({
      ...current,
      template,
      title:
        current.title === DEFAULT_PRINT_OPTIONS.title || current.title === '错题本'
          ? template === 'practice'
            ? DEFAULT_PRINT_OPTIONS.title
            : '错题本'
          : current.title,
    }));
  }, []);

  /**
   * 与错题库同口径的本地筛选：关键词、四类筛选、错因、时间范围、排序。
   * 筛掉的题不进清单也不进卷，用户可以在组卷页继续收窄，不必返回错题库重选。
   */
  const filteredDetails = useMemo(
    () =>
      filterComposerProblems(details, {
        query,
        filter,
        errorCauseFilter,
        timeRange,
        sortOrder,
      }),
    [details, errorCauseFilter, filter, query, sortOrder, timeRange],
  );
  const errorCauseCounts = useMemo(
    () => countErrorCauseFilterValues(details),
    [details],
  );

  const groups = useMemo(
    () => buildComposerGroups(filteredDetails, groupingMode),
    [filteredDetails, groupingMode],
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
  const rows = useMemo<LibraryListRow<GroupedComposerProblem<ProblemDetail>>[]>(
    () => buildLibraryRows(groups, groupingMode, effectiveExpandedKeys),
    [effectiveExpandedKeys, groupingMode, groups],
  );

  /**
   * 折叠只裁剪展示行，不裁剪入卷集合；分组顺序即清单顺序，编号按这个顺序连续给出。
   * 打印只吃筛选后仍勾选的题。
   */
  const orderedDetails = useMemo(
    () => groups.flatMap(group => group.problems.map(problem => problem.detail)),
    [groups],
  );
  const selectedDetails = useMemo(
    () => orderedDetails.filter(detail => !excludedIdentifiers.has(detail.identifier)),
    [orderedDetails, excludedIdentifiers],
  );
  const printIndexByIdentifier = useMemo(() => {
    const map = new Map<string, number>();
    selectedDetails.forEach((detail, index) => map.set(detail.identifier, index));
    return map;
  }, [selectedDetails]);

  const toggleProblemSelection = useCallback((identifier: string) => {
    setExcludedIdentifiers(current => {
      const next = new Set(current);
      if (next.has(identifier)) {
        next.delete(identifier);
      } else {
        next.add(identifier);
      }
      return next;
    });
  }, []);

  const isAllSelected =
    orderedDetails.length > 0 && selectedDetails.length === orderedDetails.length;
  const handleToggleAll = useCallback(() => {
    setExcludedIdentifiers(
      isAllSelected
        ? new Set(orderedDetails.map(detail => detail.identifier))
        : new Set(),
    );
  }, [isAllSelected, orderedDetails]);

  const handleGroupingModeChange = useCallback((mode: ProblemGroupingMode) => {
    setGroupingMode(mode);
    setExpandedGroupKeys([]);
    setSearchCollapsedKeys([]);
  }, []);

  const handleToggleGroup = useCallback(
    (key: string) => {
      const nextExpanded = toggleGroupKey(effectiveExpandedKeys, key);
      if (query.trim().length > 0) {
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
        isAllGroupsExpanded ? groups.map(group => group.key) : [],
      );
      return;
    }
    setExpandedGroupKeys(nextExpanded);
  }, [groups, isAllGroupsExpanded, query]);

  const imageCount = useMemo(
    () => selectedDetails.filter(detail => detail.attachments.some(entry => entry.relativePath.length > 0)).length,
    [selectedDetails],
  );
  const cleanImageCount = useMemo(
    () => selectedDetails.filter(detail => detail.attachments.some(entry => entry.role === 'handwriting-removed')).length,
    [selectedDetails],
  );
  const isOverLimit = selectedDetails.length > MAXIMUM_PRINT_PROBLEM_COUNT;

  const handlePrint = useCallback(async () => {
    if (selectedDetails.length === 0) {
      return;
    }
    setIsPrinting(true);
    setLocalMessage('正在排版…');
    try {
      const problems = await Promise.all(
        selectedDetails
          .slice(0, MAXIMUM_PRINT_PROBLEM_COUNT)
          .map(detail => toPrintProblem(detail, resolveSubjectName)),
      );
      const html = buildPrintDocument(problems, { ...options, generatedAt: Date.now() });
      await printHtmlDocument(html, options.title || '错题', ATTACHMENT_DIRECTORY);
      triggerHaptic('success');
      setLocalMessage('已打开系统打印。选择打印机直接打印，或在打印机列表里选「另存为 PDF」。');
    } catch (error) {
      triggerHaptic('warning');
      setLocalMessage(error instanceof Error ? error.message : '打开系统打印失败');
    } finally {
      setIsPrinting(false);
    }
  }, [options, resolveSubjectName, selectedDetails]);

  const templateDescription =
    TEMPLATE_CHOICES.find(choice => choice.key === options.template)?.description ?? '';
  const figureSizeDescription = useMemo(() => {
    if (options.figureSize === 'auto') {
      const maximum = AUTOMATIC_FIGURE_MAXIMUM_LIMITS_MM;
      const minimum = AUTOMATIC_FIGURE_MINIMUM_LIMITS_MM;
      return `自动档按题干与答案字数逐题调整：文字越多图越小，最大 ${maximum.maxWidth}×${maximum.maxHeight}mm、最小 ${minimum.maxWidth}×${minimum.maxHeight}mm；原图与空白题图都保留原始比例。`;
    }
    const limits = resolveFigureLimits(options.figureSize);
    return `题图约 ${limits.maxWidth}mm 宽、最高 ${limits.maxHeight}mm；小档让一页排下更多题。`;
  }, [options.figureSize]);

  const hasActiveFilters =
    query.trim().length > 0 ||
    filter !== 'all' ||
    errorCauseFilter !== 'all' ||
    timeRange !== 'all' ||
    sortOrder !== 'updated-desc';

  const clearFilters = useCallback(() => {
    setQuery('');
    setFilter('all');
    setErrorCauseFilter('all');
    setTimeRange('all');
    setSortOrder('updated-desc');
  }, []);

  /** 清单最多 60 题：把整段行渲染缓存起来，筛选外的状态变化不重建卡片。 */
  const problemRows = useMemo(
    () =>
      rows.map(row =>
        row.kind === 'group' ? (
          <GroupHeader
            key={row.key}
            title={row.title}
            count={row.count}
            isExpanded={row.isExpanded}
            isDarkMode={isDarkMode}
            onPress={() => handleToggleGroup(row.key)}
          />
        ) : (
          <ComposerProblemCard
            key={row.key}
            detail={row.problem.detail}
            printIndex={printIndexByIdentifier.get(row.problem.detail.identifier)}
            isDarkMode={isDarkMode}
            onPress={toggleProblemSelection}
          />
        ),
      ),
    [
      handleToggleGroup,
      isDarkMode,
      printIndexByIdentifier,
      rows,
      toggleProblemSelection,
    ],
  );

  return (
    <ScrollView
      style={[applicationStyles.container, { backgroundColor: palette.background }]}
      contentContainerStyle={applicationStyles.content}>
      <CircularPageHeader
        title="组卷打印"
        subtitle={`已选 ${selectedDetails.length} 题 · 筛选后 ${orderedDetails.length} 题可选 · 带入 ${details.length} 题`}
        backLabel={backLabel}
        onBack={onBack}
        isDarkMode={isDarkMode}
      />

      {!isDocumentPrinterAvailable() ? (
        <Banner tone="warning" icon="!" isDarkMode={isDarkMode}>
          当前设备不支持系统打印，请改用设置页的 Markdown 导出。
        </Banner>
      ) : null}
      {isOverLimit ? (
        <Banner tone="warning" icon="!" isDarkMode={isDarkMode}>
          {`单次最多排版 ${MAXIMUM_PRINT_PROBLEM_COUNT} 题，超出部分不会打印。可以分批组卷。`}
        </Banner>
      ) : null}

      <SectionTitle isDarkMode={isDarkMode}>模板</SectionTitle>
      <View style={applicationStyles.chipRow}>
        {TEMPLATE_CHOICES.map(choice => (
          <ChoiceChip
            key={choice.key}
            label={choice.label}
            isSelected={options.template === choice.key}
            onPress={() => handleTemplateChange(choice.key)}
            isDarkMode={isDarkMode}
          />
        ))}
      </View>
      <MessageText isDarkMode={isDarkMode}>{templateDescription}</MessageText>

      <Card isDarkMode={isDarkMode}>
        <TextField
          label="标题"
          value={options.title}
          onChangeText={value => updateOption('title', value)}
          isDarkMode={isDarkMode}
        />
        <TextField
          label="页眉说明（学生 / 学科）"
          value={options.subtitle}
          onChangeText={value => updateOption('subtitle', value)}
          placeholder="例如：小明 · 数学"
          isDarkMode={isDarkMode}
        />
        <ToggleRow
          label="附题目原图"
          description={`按题界裁切，只印本题区域；${imageCount} / ${selectedDetails.length} 题有原图`}
          value={options.includeImages}
          onValueChange={value => updateOption('includeImages', value)}
          isDarkMode={isDarkMode}
        />
        {options.includeImages ? (
          <>
            <Text style={[applicationStyles.label, { color: palette.textSubtle }]}>
              题图大小
            </Text>
            <View style={applicationStyles.chipRow}>
              {(Object.keys(FIGURE_SIZE_LABELS) as FigureSize[]).map(key => (
                <ChoiceChip
                  key={key}
                  label={FIGURE_SIZE_LABELS[key]}
                  isSelected={options.figureSize === key}
                  onPress={() => updateOption('figureSize', key)}
                  isDarkMode={isDarkMode}
                />
              ))}
            </View>
            <MessageText isDarkMode={isDarkMode}>{figureSizeDescription}</MessageText>
          </>
        ) : null}
        <ToggleRow
          label={options.template === 'practice' ? '附答案页' : '印出答案与解析'}
          description={
            options.template === 'practice'
              ? '答案与解析集中放在最后一页'
              : '关闭后只保留题目与错因，适合自测'
          }
          value={options.includeAnswers}
          onValueChange={value => updateOption('includeAnswers', value)}
          isDarkMode={isDarkMode}
        />
        {options.template === 'practice' ? (
          <>
            <ToggleRow
              label="优先使用去手写题图"
              description={`有空白题图时用它代替原图；当前 ${cleanImageCount} 题已生成`}
              value={options.preferCleanImage}
              onValueChange={value => updateOption('preferCleanImage', value)}
              isDarkMode={isDarkMode}
            />
            <Text style={[applicationStyles.label, { color: palette.textSubtle }]}>
              作答留白
            </Text>
            <View style={applicationStyles.chipRow}>
              {ANSWER_SPACE_CHOICES.map(choice => (
                <ChoiceChip
                  key={choice.key}
                  label={choice.label}
                  isSelected={options.answerSpace === choice.key}
                  onPress={() => updateOption('answerSpace', choice.key)}
                  isDarkMode={isDarkMode}
                />
              ))}
            </View>
          </>
        ) : null}
      </Card>

      <ActionButton
        label={isPrinting ? '正在排版…' : '打印 / 另存为 PDF'}
        icon="⎙"
        size="large"
        onPress={handlePrint}
        disabled={
          isPrinting || selectedDetails.length === 0 || !isDocumentPrinterAvailable()
        }
      />
      {localMessage !== null ? (
        <MessageText isDarkMode={isDarkMode}>{localMessage}</MessageText>
      ) : null}

      <SectionTitle
        isDarkMode={isDarkMode}
        trailing={
          <Pill
            label={`${selectedDetails.length} / ${orderedDetails.length} 题`}
            tone="neutral"
            isDarkMode={isDarkMode}
          />
        }>
        题目清单
      </SectionTitle>

      <View style={{ gap: SPACING.medium }}>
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
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <View style={{ flexDirection: 'row', gap: SPACING.small }}>
            {ERROR_CAUSE_FILTER_CHOICES.map(choice => (
              <ChoiceChip
                key={choice.key}
                label={
                  choice.key === 'all'
                    ? `全部错因 ${details.length}`
                    : `${choice.label} ${errorCauseCounts.get(choice.key) ?? 0}`
                }
                isSelected={errorCauseFilter === choice.key}
                onPress={() => setErrorCauseFilter(choice.key)}
                isDarkMode={isDarkMode}
              />
            ))}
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
        <MessageText isDarkMode={isDarkMode}>
          与错题库同款筛选和分组：筛掉的题不入卷；折叠只影响显示，收起的组仍按清单顺序参与打印。
        </MessageText>
      </View>

      <View style={applicationStyles.chipRow}>
        <CompactButton
          label={isAllSelected ? '全不选' : '全选'}
          onPress={handleToggleAll}
          isDarkMode={isDarkMode}
        />
        <Text style={[applicationStyles.listItemMeta, { color: palette.mutedText }]}>
          点题目卡片切换是否入卷，只打印勾选题且编号连续
        </Text>
      </View>
      {rows.length === 0 ? (
        <EmptyState
          icon="▤"
          title="没有符合条件的题目"
          description="调整上方筛选条件或时间范围；筛选条件与错题库一致，清空后回到带入的题目。"
          actionLabel={hasActiveFilters ? '清空筛选' : undefined}
          onAction={hasActiveFilters ? clearFilters : undefined}
          isDarkMode={isDarkMode}
        />
      ) : null}
      {problemRows}
    </ScrollView>
  );
}
