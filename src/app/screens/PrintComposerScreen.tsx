/* eslint-disable react-native/no-inline-styles -- 题目勾选态随主题色动态着色。 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Image, ScrollView, Text, View } from 'react-native';
import {
  getProblemsByIdentifiers,
  type ProblemDetail,
} from '../../data/database/repository';
import {
  ATTACHMENT_DIRECTORY,
  resolveAttachmentAbsolutePath,
} from '../../data/attachment_store';
import { parseNormalizedBoundingBox } from '../../feature/capture/boundingBox';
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
  MessageText,
  Pill,
  SectionTitle,
  TextField,
  ToggleRow,
  usePalette,
} from '../components';
import { useDimensions } from '../DimensionContext';
import { ErrorCausePill } from '../ErrorCausePicker';
import { applicationStyles } from '../styles';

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
    stemLatex: detail.stemLatex,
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

  /** 打印只吃勾选的题，顺序沿用清单顺序，编号由 buildPrintDocument 连续给出。 */
  const selectedDetails = useMemo(
    () => details.filter(detail => !excludedIdentifiers.has(detail.identifier)),
    [details, excludedIdentifiers],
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
    details.length > 0 && selectedDetails.length === details.length;
  const handleToggleAll = useCallback(() => {
    setExcludedIdentifiers(
      isAllSelected ? new Set(details.map(detail => detail.identifier)) : new Set(),
    );
  }, [details, isAllSelected]);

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

  return (
    <ScrollView
      style={[applicationStyles.container, { backgroundColor: palette.background }]}
      contentContainerStyle={applicationStyles.content}>
      <CircularPageHeader
        title="组卷打印"
        subtitle={`已选 ${selectedDetails.length} 题 · 共 ${details.length} 题可选`}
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
            label={`${selectedDetails.length} / ${details.length} 题`}
            tone="neutral"
            isDarkMode={isDarkMode}
          />
        }>
        题目清单
      </SectionTitle>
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
      {details.map(detail => {
        const printIndex = printIndexByIdentifier.get(detail.identifier);
        const isSelected = printIndex !== undefined;
        return (
          <Card
            key={detail.identifier}
            isDarkMode={isDarkMode}
            compact
            onPress={() => toggleProblemSelection(detail.identifier)}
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
                {isSelected ? (
                  <Text style={applicationStyles.selectionMarkText}>✓</Text>
                ) : null}
              </View>
              <Pill
                label={isSelected ? `第 ${printIndex + 1} 题` : '不入卷'}
                tone={isSelected ? 'primary' : 'neutral'}
                isDarkMode={isDarkMode}
              />
              <ErrorCausePill category={detail.errorCauseCategory} isDarkMode={isDarkMode} />
              {isSelected && printIndex >= MAXIMUM_PRINT_PROBLEM_COUNT ? (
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
      })}
    </ScrollView>
  );
}
