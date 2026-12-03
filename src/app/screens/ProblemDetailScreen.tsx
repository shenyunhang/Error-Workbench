import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Image, ScrollView, Text, View } from 'react-native';
import {
  getProblemById,
  softDeleteProblem,
  updateProblemEditableFields,
  updateProblemErrorCause,
  updateProblemStepByStepSolution,
  type EditableProblemFields,
  type ProblemDetail,
} from '../../data/database/repository';
import { resolveAttachmentAbsolutePath } from '../../data/attachment_store';
import { buildCloudRequestOptions } from '../../feature/artificial_intelligence/cloudConfiguration';
import { cloudClient } from '../../feature/artificial_intelligence/cloudClient';
import {
  ActionButton,
  Card,
  MessageText,
  SectionTitle,
  StatusLine,
  TextField,
  usePalette,
} from '../components';
import { applicationStyles } from '../styles';

interface ProblemDetailScreenProps {
  isDarkMode: boolean;
  problemIdentifier: string;
  onBack: () => void;
  onDataChanged: () => void;
  onMessage: (message: string) => void;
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
  };
}

export default function ProblemDetailScreen({
  isDarkMode,
  problemIdentifier,
  onBack,
  onDataChanged,
  onMessage,
}: ProblemDetailScreenProps) {
  const palette = usePalette(isDarkMode);
  const [detail, setDetail] = useState<ProblemDetail | null>(null);
  const [fields, setFields] = useState<EditableProblemFields | null>(null);
  const [knowledgePointsText, setKnowledgePointsText] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const [localMessage, setLocalMessage] = useState<string | null>(null);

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

  const attachment = detail?.attachments.find(
    entry => entry.relativePath.length > 0,
  );
  const boundingBox =
    attachment === undefined ? null : parseBoundingBox(attachment.boundingBox);

  return (
    <ScrollView
      style={[applicationStyles.container, { backgroundColor: palette.background }]}
      contentContainerStyle={applicationStyles.content}>
      <ActionButton label="返回错题库" onPress={onBack} tone="secondary" />
      <Text style={[applicationStyles.title, { color: palette.text }]}>
        题目详情
      </Text>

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
          </Card>

          {attachment !== undefined ? (
            <View style={applicationStyles.cropSurface}>
              <Image
                source={{
                  uri: `file://${resolveAttachmentAbsolutePath(attachment.relativePath)}`,
                }}
                style={applicationStyles.attachmentImage}
                resizeMode="contain"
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
          <ActionButton label="删除本题" onPress={handleDelete} tone="danger" />
        </>
      )}

      {localMessage !== null ? (
        <MessageText isDarkMode={isDarkMode}>{localMessage}</MessageText>
      ) : null}
    </ScrollView>
  );
}
