import { clampProblemLevel } from '../../feature/library/numericField';
import { useCancellableCloudRequests } from '../useCancellableCloudRequests';
import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Image, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import {
  UNCLASSIFIED_STUDENT_LABEL,
  UNCLASSIFIED_SUBJECT_LABEL,
} from '../../feature/dimensions/dimensionConstants';
import { useDimensions } from '../DimensionContext';
import {
  getProblemById,
  insertGeneratedVariations,
  listAiConversations,
  listGeneratedVariations,
  listVariationAttempts,
  recordVariationAnswer,
  softDeleteProblem,
  updateProblemEditableFields,
  updateProblemErrorCause,
  updateProblemStepByStepSolution,
  type AiConversationRecord,
  type EditableProblemFields,
  type GeneratedVariationRecord,
  type ProblemDetail,
  type VariationAttemptRecord,
} from '../../data/database/repository';
import { resolveAttachmentAbsolutePath } from '../../data/attachment_store';
import { cloudClient } from '../../feature/artificial_intelligence/cloudClient';
import {
  ActionButton,
  Card,
  CircularPageHeader,
  CompactButton,
  MessageText,
  Pill,
  ProgressBar,
  SectionTitle,
  StatusLine,
  TextField,
  usePalette,
} from '../components';
import { ErrorCausePicker, ErrorCausePill } from '../ErrorCausePicker';
import { describeErrorCauseCategory } from '../../feature/error_cause/errorCauseCategory';
import {
  computeImageDisplayLayout,
  resolveAttachmentImageSize,
} from '../../feature/capture/imageDisplay';
import { parseNormalizedBoundingBox } from '../../feature/capture/boundingBox';
import { computeDetailImageCropLayout } from '../../feature/image_viewer/detailImageCrop';
import type { ImageViewerTarget } from '../navigationStack';
import { DimensionAssignmentPicker } from '../DimensionAssignmentPicker';
import { BlankProblemImageCard } from '../BlankProblemImageCard';
import { applicationStyles } from '../styles';

interface ProblemDetailScreenProps {
  isDarkMode: boolean;
  problemIdentifier: string;
  /** 由导航栈按真实来处生成的返回目标文案。 */
  backLabel: string;
  onBack: () => void;
  onDataChanged: () => void;
  onMessage: (message: string) => void;
  onOpenAiChat: (
    problemIdentifier: string,
    conversationIdentifier: string | null,
  ) => void;
  onOpenImageViewer: (target: ImageViewerTarget) => void;
}

function fieldsFromDetail(detail: ProblemDetail): EditableProblemFields {
  return {
    stemText: detail.stemText,
    // 编辑保存时一并把旧的题干公式列清空；公式不再显示也不再生成。
    stemLatex: '',
    answer: detail.answer,
    analysis: detail.analysis,
    errorCause: detail.errorCause,
    stepByStepSolution: detail.stepByStepSolution,
    knowledgePoints: detail.knowledgePoints,
    difficulty: detail.difficulty,
    masteryLevel: detail.masteryLevel,
    subjectId: detail.subjectId,
    studentId: detail.studentId,
    errorCauseCategory: detail.errorCauseCategory,
  };
}

function formatDueLabel(dueAt: number | null, now: number): string {
  if (dueAt === null) {
    return '无排程';
  }
  if (dueAt <= now) {
    return '今日待复习';
  }
  const days = Math.ceil((dueAt - now) / (24 * 60 * 60 * 1000));
  return days <= 1 ? '明天复习' : `${days} 天后复习`;
}

/** 只读模式的分块：标题 + 正文，正文为空时显示占位文字。 */
function ReadingBlock({
  title,
  body,
  placeholder,
  isDarkMode,
  muted = false,
}: {
  title: string;
  body: string;
  placeholder: string;
  isDarkMode: boolean;
  muted?: boolean;
}) {
  const palette = usePalette(isDarkMode);
  const hasBody = body.trim().length > 0;
  return (
    <View style={applicationStyles.stackCompact}>
      <Text style={[applicationStyles.label, { color: palette.mutedText }]}>
        {title}
      </Text>
      <Text
        selectable
        style={[
          applicationStyles.message,
          { color: hasBody && !muted ? palette.text : palette.mutedText },
        ]}>
        {hasBody ? body : placeholder}
      </Text>
    </View>
  );
}

export default function ProblemDetailScreen({
  isDarkMode,
  problemIdentifier,
  backLabel,
  onBack,
  onDataChanged,
  onMessage,
  onOpenAiChat,
  onOpenImageViewer,
}: ProblemDetailScreenProps) {
  const palette = usePalette(isDarkMode);
  const { students, subjects, resolveStudentName, resolveSubjectName } =
    useDimensions();
  const [detail, setDetail] = useState<ProblemDetail | null>(null);
  const [fields, setFields] = useState<EditableProblemFields | null>(null);
  const [knowledgePointsText, setKnowledgePointsText] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const { runTextCloudRequest, isMounted: isScreenMounted } =
    useCancellableCloudRequests();
  const [isEditing, setIsEditing] = useState(false);
  const [localMessage, setLocalMessage] = useState<string | null>(null);
  const [variations, setVariations] = useState<GeneratedVariationRecord[]>([]);
  const [variationAttempts, setVariationAttempts] = useState<
    VariationAttemptRecord[]
  >([]);
  const [variationAnswers, setVariationAnswers] = useState<
    Record<string, string>
  >({});
  const [isGeneratingVariations, setIsGeneratingVariations] = useState(false);
  const [conversations, setConversations] = useState<AiConversationRecord[]>(
    [],
  );
  const [attachmentDimensions, setAttachmentDimensions] = useState<{
    width: number;
    height: number;
  } | null>(null);
  /** 外层可用宽度；图片容器按它算出等比布局后可能更窄并居中。 */
  const [availableWidth, setAvailableWidth] = useState(1);
  /** 整页原图是可选的回退视图，默认显示带上下文的本题裁切。 */
  const [showEntireImage, setShowEntireImage] = useState(false);
  const attachmentPath = detail?.attachments.find(
    entry => entry.role === 'original' && entry.relativePath.length > 0,
  )?.relativePath;

  // 旧附件没有入库尺寸时才从文件读一次，避免 EXIF 方向不同的尺寸干扰。
  useEffect(() => {
    const recorded = detail?.attachments.find(
      entry => entry.role === 'original' && entry.relativePath.length > 0,
    );
    const hasRecordedSize =
      recorded !== undefined &&
      typeof recorded.width === 'number' &&
      recorded.width > 0 &&
      typeof recorded.height === 'number' &&
      recorded.height > 0;
    if (attachmentPath === undefined || hasRecordedSize) {
      setAttachmentDimensions(null);
      return undefined;
    }
    let isMounted = true;
    Image.getSize(
      `file://${resolveAttachmentAbsolutePath(attachmentPath)}`,
      (width, height) => {
        if (isMounted) {
          setAttachmentDimensions({ width, height });
        }
      },
      () => {
        if (isMounted) {
          setAttachmentDimensions(null);
        }
      },
    );
    return () => {
      isMounted = false;
    };
  }, [attachmentPath, detail]);

  // 换一道题时回到默认的本题裁切视图，不把「查看整页」带到下一题。
  useEffect(() => {
    setShowEntireImage(false);
  }, [problemIdentifier]);

  const refreshExtra = useCallback(() => {
    try {
      setVariations(listGeneratedVariations(problemIdentifier));
      setVariationAttempts(listVariationAttempts(problemIdentifier));
      setConversations(listAiConversations(problemIdentifier));
    } catch (error) {
      onMessage(error instanceof Error ? error.message : '读取扩展数据失败');
    }
  }, [onMessage, problemIdentifier]);

  useEffect(() => {
    refreshExtra();
  }, [refreshExtra]);

  const reloadDetail = useCallback(() => {
    try {
      const loaded = getProblemById(problemIdentifier);
      setDetail(loaded);
      setFields(loaded === null ? null : fieldsFromDetail(loaded));
      setKnowledgePointsText(
        loaded === null ? '' : loaded.knowledgePoints.join('、'),
      );
    } catch (error) {
      onMessage(error instanceof Error ? error.message : '读取题目详情失败');
    }
  }, [onMessage, problemIdentifier]);

  useEffect(() => {
    reloadDetail();
  }, [reloadDetail]);

  // 空白题图变化只影响附件列表，不覆盖可能正在编辑的表单。
  const handleBlankImageChanged = useCallback(() => {
    try {
      setDetail(getProblemById(problemIdentifier));
    } catch (error) {
      onMessage(error instanceof Error ? error.message : '读取题目详情失败');
    }
    onDataChanged();
  }, [onDataChanged, onMessage, problemIdentifier]);

  const updateField = useCallback(
    <Key extends keyof EditableProblemFields>(
      key: Key,
      value: EditableProblemFields[Key],
    ) => {
      setFields(current =>
        current === null ? current : { ...current, [key]: value },
      );
    },
    [],
  );

  const handleSave = useCallback(() => {
    if (fields === null) {
      return;
    }
    try {
      updateProblemEditableFields(problemIdentifier, {
        ...fields,
        knowledgePoints: knowledgePointsText
          .split(/[、,，;；]/)
          .map(item => item.trim())
          .filter(item => item.length > 0),
      });
      setLocalMessage('校对结果已保存到本机');
      setIsEditing(false);
      reloadDetail();
      onDataChanged();
    } catch (error) {
      setLocalMessage(error instanceof Error ? error.message : '保存失败');
    }
  }, [fields, knowledgePointsText, onDataChanged, problemIdentifier, reloadDetail]);

  const handleCancelEditing = useCallback(() => {
    if (detail !== null) {
      setFields(fieldsFromDetail(detail));
      setKnowledgePointsText(detail.knowledgePoints.join('、'));
    }
    setIsEditing(false);
  }, [detail]);

  const handleDelete = useCallback(() => {
    Alert.alert('删除这道错题？', '删除会保留墓碑并同步到其它设备，不立即清除原图。', [
      { text: '取消', style: 'cancel' },
      {
        text: '删除',
        style: 'destructive',
        onPress: () => {
          softDeleteProblem(problemIdentifier);
          onDataChanged();
          onBack();
        },
      },
    ]);
  }, [onBack, onDataChanged, problemIdentifier]);

  const handleDiagnose = useCallback(async () => {
    if (detail === null) {
      return;
    }
    setIsBusy(true);
    setLocalMessage('正在调用云端模型诊断错因…');
    try {
      const result = await runTextCloudRequest(options =>
        cloudClient.diagnoseMistake(options, {
          stemText: detail.stemText,
          studentAnswer: '',
          referenceAnswer: detail.answer,
        }),
      );
      if (!isScreenMounted()) {
        return;
      }
      const description = `${result.errorCause}\n${result.faultyStep}\n${result.suggestion}`.trim();
      const category = updateProblemErrorCause(problemIdentifier, description);
      setLocalMessage(
        `错因诊断已写入本题（分类：${describeErrorCauseCategory(category)}）`,
      );
      onDataChanged();
      reloadDetail();
    } catch (error) {
      if (isScreenMounted()) {
        setLocalMessage(error instanceof Error ? error.message : '云端诊断失败');
      }
    } finally {
      if (isScreenMounted()) {
        setIsBusy(false);
      }
    }
  }, [detail, isScreenMounted, onDataChanged, problemIdentifier, reloadDetail, runTextCloudRequest]);

  const handleExplain = useCallback(async () => {
    if (detail === null) {
      return;
    }
    setIsBusy(true);
    setLocalMessage('正在调用云端模型生成分步解析…');
    try {
      await runTextCloudRequest(async options => {
        const result = await cloudClient.explainSolution(options, {
          stemText: detail.stemText,
          errorCause: detail.errorCause,
        });
        updateProblemStepByStepSolution(
          problemIdentifier,
          `${result.stepByStepSolution}\n关键思路：${result.keyIdea}`,
          options.modelName,
        );
      });
      if (!isScreenMounted()) {
        return;
      }
      setLocalMessage('分步解析已写入本题');
      onDataChanged();
      reloadDetail();
    } catch (error) {
      if (isScreenMounted()) {
        setLocalMessage(error instanceof Error ? error.message : '云端解析失败');
      }
    } finally {
      if (isScreenMounted()) {
        setIsBusy(false);
      }
    }
  }, [detail, isScreenMounted, onDataChanged, problemIdentifier, reloadDetail, runTextCloudRequest]);

  const handleGenerateVariations = useCallback(async () => {
    if (detail === null) {
      return;
    }
    setIsGeneratingVariations(true);
    setLocalMessage('正在调用云端模型生成变式题…');
    try {
      const result = await runTextCloudRequest(options =>
        cloudClient.generateVariations(options, {
          stemText: detail.stemText,
          answer: detail.answer,
          analysis: detail.analysis,
          knowledgePoints: detail.knowledgePoints,
          count: 3,
        }),
      );
      if (!isScreenMounted()) {
        return;
      }
      insertGeneratedVariations(problemIdentifier, result.variations);
      setLocalMessage(`已生成 ${result.variations.length} 道变式题并关联本题`);
      refreshExtra();
      onDataChanged();
    } catch (error) {
      if (isScreenMounted()) {
        setLocalMessage(
          error instanceof Error ? error.message : '生成变式题失败',
        );
      }
    } finally {
      if (isScreenMounted()) {
        setIsGeneratingVariations(false);
      }
    }
  }, [detail, isScreenMounted, onDataChanged, problemIdentifier, refreshExtra, runTextCloudRequest]);

  const handleRecordVariationAnswer = useCallback(
    (variationIdentifier: string, isCorrect: boolean | null) => {
      try {
        recordVariationAnswer(
          variationIdentifier,
          variationAnswers[variationIdentifier] ?? '',
          isCorrect,
        );
        setLocalMessage('变式题作答已记录');
        refreshExtra();
        onDataChanged();
      } catch (error) {
        setLocalMessage(
          error instanceof Error ? error.message : '记录作答失败',
        );
      }
    },
    [onDataChanged, refreshExtra, variationAnswers],
  );

  const attachment = detail?.attachments.find(
    entry => entry.role === 'original' && entry.relativePath.length > 0,
  );
  const blankAttachment = detail?.attachments.find(
    entry => entry.role === 'handwriting-removed' && entry.relativePath.length > 0,
  );
  const boundingBox =
    attachment === undefined ? null : parseNormalizedBoundingBox(attachment.boundingBox);
  // 优先用入库时与校对页同源的 asset 尺寸；旧附件才回退到从文件读到的尺寸。
  const imageSize = resolveAttachmentImageSize(
    attachment === undefined
      ? null
      : { width: attachment.width, height: attachment.height },
    attachmentDimensions,
  );
  const imageDisplayLayout = computeImageDisplayLayout(
    availableWidth,
    imageSize?.width ?? null,
    imageSize?.height ?? null,
  );
  // 没有题界或读不到原图尺寸时自然回落到整页等比显示，旧的附件不至于空白。
  const detailImageCrop = computeDetailImageCropLayout({
    naturalSize: imageSize,
    boundingBox,
    availableWidth,
  });
  const isShowingCroppedImage = !showEntireImage && detailImageCrop !== null;
  const surfaceLayout = isShowingCroppedImage
    ? detailImageCrop.frame
    : imageDisplayLayout;
  const boxPosition = isShowingCroppedImage
    ? detailImageCrop.boundingBoxPosition
    : boundingBox === null
      ? null
      : {
          left: boundingBox.x * 100,
          top: boundingBox.y * 100,
          width: boundingBox.width * 100,
          height: boundingBox.height * 100,
        };

  return (
    <ScrollView
      style={[applicationStyles.container, { backgroundColor: palette.background }]}
      contentContainerStyle={applicationStyles.content}>
      <CircularPageHeader
        title="题目详情"
        backLabel={backLabel}
        onBack={onBack}
        isDarkMode={isDarkMode}
      />

      {detail === null || fields === null ? (
        <MessageText isDarkMode={isDarkMode}>题目不存在或已删除</MessageText>
      ) : (
        <>
          <Card isDarkMode={isDarkMode}>
            <View style={applicationStyles.chipRow}>
              {detail.isGroup ? (
                <Pill label="大题分组" tone="info" isDarkMode={isDarkMode} />
              ) : (
                <>
                  <Pill
                    label={formatDueLabel(detail.dueAt, Date.now())}
                    tone={
                      detail.dueAt !== null && detail.dueAt <= Date.now()
                        ? 'danger'
                        : 'primary'
                    }
                    isDarkMode={isDarkMode}
                  />
                  <ErrorCausePill
                    category={detail.errorCauseCategory}
                    isDarkMode={isDarkMode}
                  />
                </>
              )}
              <Pill
                label={resolveSubjectName(detail.subjectId)}
                tone="info"
                isDarkMode={isDarkMode}
              />
              <Pill
                label={resolveStudentName(detail.studentId)}
                tone="neutral"
                isDarkMode={isDarkMode}
              />
              {detail.difficulty > 0 ? (
                <Pill
                  label={`难度 ${detail.difficulty}`}
                  tone="neutral"
                  isDarkMode={isDarkMode}
                />
              ) : null}
            </View>
            {detail.isGroup ? null : (
              <>
                <StatusLine
                  label="掌握度"
                  value={`${detail.masteryLevel} / 5`}
                  isDarkMode={isDarkMode}
                />
                <ProgressBar
                  progress={detail.masteryLevel / 5}
                  tone={
                    detail.masteryLevel >= 4
                      ? 'success'
                      : detail.masteryLevel <= 1
                        ? 'danger'
                        : 'warning'
                  }
                  isDarkMode={isDarkMode}
                />
                <StatusLine
                  label="复习档位"
                  value={`连续答对 ${detail.repetitionCount} 次 · 间隔 ${detail.intervalDays} 天`}
                  isDarkMode={isDarkMode}
                />
              </>
            )}
          </Card>

          {detail.isGroup ||
          detail.parentProblemIdentifier !== null ||
          detail.childProblems.length > 0 ? (
            <Card isDarkMode={isDarkMode}>
              <StatusLine
                label="题目层级"
                value={detail.isGroup ? '大题（不参与复习排程）' : '小题'}
                isDarkMode={isDarkMode}
              />
              {detail.parentGroupTitle !== null ? (
                <StatusLine
                  label="所属大题"
                  value={detail.parentGroupTitle}
                  isDarkMode={isDarkMode}
                />
              ) : null}
              {detail.childProblems.length > 0 ? (
                <>
                  <Text
                    style={[
                      applicationStyles.note,
                      { color: palette.mutedText },
                    ]}>
                    {`包含 ${detail.childProblems.length} 道小题：`}
                  </Text>
                  {detail.childProblems.map(child => (
                    <Text
                      key={child.identifier}
                      style={[
                        applicationStyles.note,
                        { color: palette.mutedText },
                      ]}>
                      {`· ${child.stemText.slice(0, 60)}`}
                    </Text>
                  ))}
                </>
              ) : null}
            </Card>
          ) : null}

          {detailImageCrop !== null ? (
            <View style={applicationStyles.detailImageModeRow}>
              <CompactButton
                label={showEntireImage ? '◎ 只看本题' : '▣ 查看整页'}
                onPress={() => setShowEntireImage(current => !current)}
                isDarkMode={isDarkMode}
              />
            </View>
          ) : null}

          {attachment !== undefined ? (
            <View
              style={applicationStyles.imageSurfaceFrame}
              onLayout={event =>
                setAvailableWidth(event.nativeEvent.layout.width)
              }>
              <TouchableOpacity
                activeOpacity={0.9}
                accessibilityRole="imagebutton"
                accessibilityLabel="查看原图"
                onPress={() =>
                  onOpenImageViewer({
                    relativePath: attachment.relativePath,
                    boundingBox: attachment.boundingBox,
                    title: '题目原图',
                    focusProblemOnOpen: true,
                  })
                }
                style={[
                  applicationStyles.cropSurface,
                  {
                    width: surfaceLayout.width,
                    height: surfaceLayout.height,
                  },
                ]}>
                <Image
                  source={{
                    uri: `file://${resolveAttachmentAbsolutePath(attachment.relativePath)}`,
                  }}
                  style={
                    isShowingCroppedImage
                      ? [
                          applicationStyles.detailCropImage,
                          {
                            width: detailImageCrop.image.width,
                            height: detailImageCrop.image.height,
                            left: detailImageCrop.image.left,
                            top: detailImageCrop.image.top,
                          },
                        ]
                      : applicationStyles.attachmentImage
                  }
                  resizeMode="stretch"
                />
                {boxPosition !== null ? (
                  <View
                    pointerEvents="none"
                    style={[
                      applicationStyles.boundingBox,
                      {
                        left: `${boxPosition.left}%`,
                        top: `${boxPosition.top}%`,
                        width: `${boxPosition.width}%`,
                        height: `${boxPosition.height}%`,
                      },
                    ]}
                  />
                ) : null}
                <View pointerEvents="none" style={applicationStyles.imageZoomHint}>
                  <Text style={applicationStyles.imageZoomHintText}>⤢ 点击放大</Text>
                </View>
              </TouchableOpacity>
            </View>
          ) : null}

          {detail.isGroup ? null : (
            <BlankProblemImageCard
              isDarkMode={isDarkMode}
              problemIdentifier={problemIdentifier}
              original={attachment}
              blank={blankAttachment}
              onChanged={handleBlankImageChanged}
              onOpenImageViewer={onOpenImageViewer}
            />
          )}

          <SectionTitle
            isDarkMode={isDarkMode}
            trailing={
              isEditing ? null : (
                <CompactButton
                  label="✎ 编辑"
                  onPress={() => setIsEditing(true)}
                  isDarkMode={isDarkMode}
                />
              )
            }>
            {isEditing ? '编辑题目' : '题目内容'}
          </SectionTitle>

          {isEditing ? (
            <>
              <TextField
                label="题干"
                value={fields.stemText}
                onChangeText={value => updateField('stemText', value)}
                multiline
                isDarkMode={isDarkMode}
              />
              <TextField
                label="答案"
                value={fields.answer}
                onChangeText={value => updateField('answer', value)}
                multiline
                isDarkMode={isDarkMode}
              />
              <TextField
                label="解析"
                value={fields.analysis}
                onChangeText={value => updateField('analysis', value)}
                multiline
                isDarkMode={isDarkMode}
              />
              <TextField
                label="分步解析（云端生成后可编辑）"
                value={fields.stepByStepSolution}
                onChangeText={value => updateField('stepByStepSolution', value)}
                multiline
                isDarkMode={isDarkMode}
              />
              <ErrorCausePicker
                value={fields.errorCauseCategory}
                onChange={value => updateField('errorCauseCategory', value)}
                isDarkMode={isDarkMode}
              />
              <TextField
                label="错因说明"
                value={fields.errorCause}
                onChangeText={value => updateField('errorCause', value)}
                multiline
                isDarkMode={isDarkMode}
              />
              <TextField
                label="知识点（用顿号或逗号分隔）"
                value={knowledgePointsText}
                onChangeText={setKnowledgePointsText}
                isDarkMode={isDarkMode}
              />
              <View style={applicationStyles.inputRow}>
                <TextField
                  label="难度 1-5"
                  value={String(fields.difficulty)}
                  onChangeText={value =>
                    updateField('difficulty', clampProblemLevel(value))
                  }
                  keyboardType="numeric"
                  isDarkMode={isDarkMode}
                  style={applicationStyles.inputFlex}
                />
                <TextField
                  label="掌握度 0-5"
                  value={String(fields.masteryLevel)}
                  onChangeText={value =>
                    updateField('masteryLevel', clampProblemLevel(value))
                  }
                  keyboardType="numeric"
                  isDarkMode={isDarkMode}
                  style={applicationStyles.inputFlex}
                />
              </View>

              <DimensionAssignmentPicker
                heading="学科"
                choices={[
                  ...subjects.map(profile => ({
                    identifier: profile.id,
                    label: profile.name,
                  })),
                  { identifier: null, label: UNCLASSIFIED_SUBJECT_LABEL },
                ]}
                activeIdentifier={fields.subjectId}
                onSelect={identifier => updateField('subjectId', identifier)}
                isDarkMode={isDarkMode}
              />
              <DimensionAssignmentPicker
                heading="学生"
                choices={[
                  ...students.map(profile => ({
                    identifier: profile.id,
                    label: profile.name,
                  })),
                  { identifier: null, label: UNCLASSIFIED_STUDENT_LABEL },
                ]}
                activeIdentifier={fields.studentId}
                onSelect={identifier => updateField('studentId', identifier)}
                isDarkMode={isDarkMode}
              />
              <View style={applicationStyles.inputRow}>
                <ActionButton
                  label="取消"
                  onPress={handleCancelEditing}
                  tone="secondary"
                  style={applicationStyles.inputFlex}
                />
                <ActionButton
                  label="保存修改"
                  onPress={handleSave}
                  style={applicationStyles.inputFlex}
                />
              </View>
            </>
          ) : (
            <Card isDarkMode={isDarkMode}>
              <ReadingBlock
                title="题干"
                body={detail.stemText}
                placeholder="（题干为空）"
                isDarkMode={isDarkMode}
              />
              <View style={[applicationStyles.divider, { backgroundColor: palette.border }]} />
              <ReadingBlock
                title="正确答案"
                body={detail.answer}
                placeholder="未记录答案"
                isDarkMode={isDarkMode}
              />
              <ReadingBlock
                title="解析"
                body={detail.analysis}
                placeholder="未记录解析"
                isDarkMode={isDarkMode}
              />
              {detail.stepByStepSolution.trim().length > 0 ? (
                <ReadingBlock
                  title="分步解析"
                  body={detail.stepByStepSolution}
                  placeholder=""
                  isDarkMode={isDarkMode}
                />
              ) : null}
              <View style={[applicationStyles.divider, { backgroundColor: palette.border }]} />
              <ReadingBlock
                title={`错因 · ${describeErrorCauseCategory(detail.errorCauseCategory)}`}
                body={detail.errorCause}
                placeholder="还没有错因说明，可点「诊断错因」让云端模型分析"
                isDarkMode={isDarkMode}
              />
              {detail.knowledgePoints.length > 0 ? (
                <View style={applicationStyles.chipRow}>
                  {detail.knowledgePoints.map(point => (
                    <Pill key={point} label={`# ${point}`} tone="primary" isDarkMode={isDarkMode} />
                  ))}
                </View>
              ) : null}
            </Card>
          )}

          <SectionTitle isDarkMode={isDarkMode}>云端辅助</SectionTitle>
          <ActionButton
            label={isBusy ? '处理中…' : '诊断错因'}
            onPress={handleDiagnose}
            disabled={isBusy}
            tone="secondary"
          />
          <ActionButton
            label={isBusy ? '处理中…' : '生成分步解析'}
            onPress={handleExplain}
            disabled={isBusy}
            tone="secondary"
          />
          <SectionTitle isDarkMode={isDarkMode}>举一反三变式题</SectionTitle>
          <ActionButton
            label={
              isGeneratingVariations
                ? '正在生成…'
                : '生成 3 道变式题（云端模型）'
            }
            onPress={handleGenerateVariations}
            disabled={isGeneratingVariations || isBusy}
            tone="secondary"
          />
          {variations.length === 0 ? (
            <MessageText isDarkMode={isDarkMode}>
              还没有变式题。生成结果会关联本题并可在两端同步。
            </MessageText>
          ) : (
            variations.map((variation, index) => {
              const attemptCount = variationAttempts.filter(
                attempt => attempt.variationIdentifier === variation.identifier,
              ).length;
              return (
                <Card key={variation.identifier} isDarkMode={isDarkMode}>
                  <Text style={[applicationStyles.label, { color: palette.text }]}>
                    变式 {index + 1}
                  </Text>
                  <Text style={[applicationStyles.message, { color: palette.text }]}>
                    {variation.stemText}
                  </Text>
                  <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
                    参考答案：{variation.answer || '未给出'}
                  </Text>
                  <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
                    解析：{variation.analysis || '未给出'}
                  </Text>
                  <TextField
                    label="你的作答"
                    value={variationAnswers[variation.identifier] ?? ''}
                    onChangeText={value =>
                      setVariationAnswers(current => ({
                        ...current,
                        [variation.identifier]: value,
                      }))
                    }
                    multiline
                    isDarkMode={isDarkMode}
                  />
                  <View style={applicationStyles.compactButtonRow}>
                    <CompactButton
                      label="答对"
                      onPress={() =>
                        handleRecordVariationAnswer(variation.identifier, true)
                      }
                      isDarkMode={isDarkMode}
                    />
                    <CompactButton
                      label="答错"
                      onPress={() =>
                        handleRecordVariationAnswer(variation.identifier, false)
                      }
                      isDarkMode={isDarkMode}
                    />
                    <CompactButton
                      label="仅记录"
                      onPress={() =>
                        handleRecordVariationAnswer(variation.identifier, null)
                      }
                      isDarkMode={isDarkMode}
                    />
                  </View>
                  <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
                    已有 {attemptCount} 次作答记录
                  </Text>
                </Card>
              );
            })
          )}

          <SectionTitle isDarkMode={isDarkMode}>AI 流式讲解对话</SectionTitle>
          <ActionButton
            label="新建讲解会话"
            onPress={() => onOpenAiChat(problemIdentifier, null)}
            tone="secondary"
          />
          <View style={applicationStyles.compactButtonRow}>
            {conversations.map(conversation => (
              <CompactButton
                key={conversation.identifier}
                label={`继续：${conversation.title}`}
                onPress={() =>
                  onOpenAiChat(problemIdentifier, conversation.identifier)
                }
                isDarkMode={isDarkMode}
              />
            ))}
          </View>
          <MessageText isDarkMode={isDarkMode}>
            会话按题目上下文绑定，SSE 流式返回；中断后已生成文字会保留在历史会话里。
          </MessageText>

          <ActionButton label="删除本题" onPress={handleDelete} tone="danger" />
        </>
      )}

      {localMessage !== null ? (
        <MessageText isDarkMode={isDarkMode}>{localMessage}</MessageText>
      ) : null}
    </ScrollView>
  );
}
