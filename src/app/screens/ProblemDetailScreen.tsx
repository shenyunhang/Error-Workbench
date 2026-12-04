import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Image, ScrollView, Text, View } from 'react-native';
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
import { buildCloudRequestOptions } from '../../feature/artificial_intelligence/cloudConfiguration';
import { cloudClient } from '../../feature/artificial_intelligence/cloudClient';
import {
  ActionButton,
  Card,
  CompactButton,
  MessageText,
  PageHeader,
  SectionTitle,
  StatusLine,
  TextField,
  usePalette,
} from '../components';
import { computeImageDisplayHeight } from '../../feature/capture/imageDisplay';
import { DimensionAssignmentPicker } from '../DimensionAssignmentPicker';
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
}

interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

function parseBoundingBox(value: string | null): BoundingBox | null {
  if (value === null) {
    return null;
  }
  try {
    const parsed = JSON.parse(value) as BoundingBox;
    if (
      typeof parsed.x === 'number' &&
      typeof parsed.y === 'number' &&
      typeof parsed.width === 'number' &&
      typeof parsed.height === 'number'
    ) {
      return parsed;
    }
  } catch {
    return null;
  }
  return null;
}

function fieldsFromDetail(detail: ProblemDetail): EditableProblemFields {
  return {
    stemText: detail.stemText,
    stemLatex: detail.stemLatex,
    answer: detail.answer,
    analysis: detail.analysis,
    errorCause: detail.errorCause,
    stepByStepSolution: detail.stepByStepSolution,
    knowledgePoints: detail.knowledgePoints,
    difficulty: detail.difficulty,
    masteryLevel: detail.masteryLevel,
    subjectId: detail.subjectId,
    studentId: detail.studentId,
  };
}

export default function ProblemDetailScreen({
  isDarkMode,
  problemIdentifier,
  backLabel,
  onBack,
  onDataChanged,
  onMessage,
  onOpenAiChat,
}: ProblemDetailScreenProps) {
  const palette = usePalette(isDarkMode);
  const { students, subjects, resolveStudentName, resolveSubjectName } =
    useDimensions();
  const [detail, setDetail] = useState<ProblemDetail | null>(null);
  const [fields, setFields] = useState<EditableProblemFields | null>(null);
  const [knowledgePointsText, setKnowledgePointsText] = useState('');
  const [isBusy, setIsBusy] = useState(false);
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
  const [imageSurfaceWidth, setImageSurfaceWidth] = useState(1);
  const attachmentPath = detail?.attachments.find(
    entry => entry.relativePath.length > 0,
  )?.relativePath;

  // 详情页也要按原图比例显示，否则框与照片会落在两套坐标系里。
  useEffect(() => {
    if (attachmentPath === undefined) {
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
  }, [attachmentPath]);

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

  useEffect(() => {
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
      onDataChanged();
    } catch (error) {
      setLocalMessage(error instanceof Error ? error.message : '保存失败');
    }
  }, [fields, knowledgePointsText, onDataChanged, problemIdentifier]);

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
      const options = await buildCloudRequestOptions();
      const result = await cloudClient.diagnoseMistake(options, {
        stemText: detail.stemText,
        studentAnswer: '',
        referenceAnswer: detail.answer,
      });
      const description = `${result.errorCause}\n${result.faultyStep}\n${result.suggestion}`.trim();
      updateProblemErrorCause(problemIdentifier, description);
      setLocalMessage('错因诊断已写入本题');
      onDataChanged();
      setDetail(getProblemById(problemIdentifier));
    } catch (error) {
      setLocalMessage(error instanceof Error ? error.message : '云端诊断失败');
    } finally {
      setIsBusy(false);
    }
  }, [detail, onDataChanged, problemIdentifier]);

  const handleExplain = useCallback(async () => {
    if (detail === null) {
      return;
    }
    setIsBusy(true);
    setLocalMessage('正在调用云端模型生成分步解析…');
    try {
      const options = await buildCloudRequestOptions();
      const result = await cloudClient.explainSolution(options, {
        stemText: detail.stemText,
        errorCause: detail.errorCause,
      });
      updateProblemStepByStepSolution(
        problemIdentifier,
        `${result.stepByStepSolution}\n关键思路：${result.keyIdea}`,
        options.modelName,
      );
      setLocalMessage('分步解析已写入本题');
      onDataChanged();
      setDetail(getProblemById(problemIdentifier));
    } catch (error) {
      setLocalMessage(error instanceof Error ? error.message : '云端解析失败');
    } finally {
      setIsBusy(false);
    }
  }, [detail, onDataChanged, problemIdentifier]);

  const handleGenerateVariations = useCallback(async () => {
    if (detail === null) {
      return;
    }
    setIsGeneratingVariations(true);
    setLocalMessage('正在调用云端模型生成变式题…');
    try {
      const options = await buildCloudRequestOptions();
      const result = await cloudClient.generateVariations(options, {
        stemText: detail.stemText,
        answer: detail.answer,
        analysis: detail.analysis,
        knowledgePoints: detail.knowledgePoints,
        count: 3,
      });
      insertGeneratedVariations(problemIdentifier, result.variations);
      setLocalMessage(`已生成 ${result.variations.length} 道变式题并关联本题`);
      refreshExtra();
      onDataChanged();
    } catch (error) {
      setLocalMessage(
        error instanceof Error ? error.message : '生成变式题失败',
      );
    } finally {
      setIsGeneratingVariations(false);
    }
  }, [detail, onDataChanged, problemIdentifier, refreshExtra]);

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
    entry => entry.relativePath.length > 0,
  );
  const boundingBox =
    attachment === undefined ? null : parseBoundingBox(attachment.boundingBox);
  const imageDisplayHeight = computeImageDisplayHeight(
    imageSurfaceWidth,
    attachmentDimensions?.width ?? null,
    attachmentDimensions?.height ?? null,
  );

  return (
    <ScrollView
      style={[applicationStyles.container, { backgroundColor: palette.background }]}
      contentContainerStyle={applicationStyles.content}>
      <ActionButton label={backLabel} onPress={onBack} tone="secondary" />
      <PageHeader title="题目详情" isDarkMode={isDarkMode} />

      {detail === null || fields === null ? (
        <MessageText isDarkMode={isDarkMode}>题目不存在或已删除</MessageText>
      ) : (
        <>
          <Card isDarkMode={isDarkMode}>
            <StatusLine label="掌握度" value={String(detail.masteryLevel)} isDarkMode={isDarkMode} />
            <StatusLine
              label="复习档位"
              value={`${detail.repetitionCount} 次 / ${detail.intervalDays} 天`}
              isDarkMode={isDarkMode}
            />
            <StatusLine
              label="识别模型"
              value={detail.modelName || '未记录'}
              isDarkMode={isDarkMode}
            />
            <StatusLine
              label="提示词版本"
              value={detail.promptVersion || '未记录'}
              isDarkMode={isDarkMode}
            />
            <StatusLine
              label="下次复习"
              value={
                detail.dueAt === null
                  ? '无排程'
                  : new Date(detail.dueAt).toLocaleString()
              }
              isDarkMode={isDarkMode}
            />
            <StatusLine
              label="学科"
              value={resolveSubjectName(detail.subjectId)}
              isDarkMode={isDarkMode}
            />
            <StatusLine
              label="学生"
              value={resolveStudentName(detail.studentId)}
              isDarkMode={isDarkMode}
            />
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

          {attachment !== undefined ? (
            <View
              style={[
                applicationStyles.cropSurface,
                { height: imageDisplayHeight },
              ]}
              onLayout={event =>
                setImageSurfaceWidth(event.nativeEvent.layout.width)
              }>
              <Image
                source={{
                  uri: `file://${resolveAttachmentAbsolutePath(attachment.relativePath)}`,
                }}
                style={applicationStyles.attachmentImage}
                resizeMode="stretch"
              />
              {boundingBox !== null ? (
                <View
                  style={[
                    applicationStyles.boundingBox,
                    {
                      left: `${boundingBox.x * 100}%`,
                      top: `${boundingBox.y * 100}%`,
                      width: `${boundingBox.width * 100}%`,
                      height: `${boundingBox.height * 100}%`,
                    },
                  ]}
                />
              ) : null}
            </View>
          ) : null}

          <SectionTitle isDarkMode={isDarkMode}>人工校对</SectionTitle>
          <TextField
            label="题干"
            value={fields.stemText}
            onChangeText={value => updateField('stemText', value)}
            multiline
            isDarkMode={isDarkMode}
          />
          <TextField
            label="题干公式（LaTeX）"
            value={fields.stemLatex}
            onChangeText={value => updateField('stemLatex', value)}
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
          <TextField
            label="错因"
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
                updateField('difficulty', Number(value) || 0)
              }
              keyboardType="numeric"
              isDarkMode={isDarkMode}
              style={applicationStyles.inputFlex}
            />
            <TextField
              label="掌握度 0-5"
              value={String(fields.masteryLevel)}
              onChangeText={value =>
                updateField('masteryLevel', Number(value) || 0)
              }
              keyboardType="numeric"
              isDarkMode={isDarkMode}
              style={applicationStyles.inputFlex}
            />
          </View>

          <SectionTitle isDarkMode={isDarkMode}>归属划分</SectionTitle>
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
          <ActionButton label="保存校对结果" onPress={handleSave} />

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
