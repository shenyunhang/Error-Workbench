import React, { useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import type { CaptureScope } from '../../feature/capture/capturePipeline';
import { inspectCloudConfiguration } from '../../feature/artificial_intelligence/cloudConfiguration';
import {
  readCaptureTimeoutSeconds,
  readLastCaptureMethod,
  readLastCaptureScope,
  saveLastCaptureMethod,
  saveLastCaptureScope,
} from '../../feature/settings/capturePreferences';
import {
  CAPTURE_ENTRY_METHODS,
  CAPTURE_SCOPE_CHOICES,
  computeCaptureProgress,
  describeCaptureElapsed,
  describeCapturePhase,
  describeCaptureScope,
  findCaptureEntryMethod,
  type CaptureEntryMethod,
  type CapturePhase,
} from '../captureEntry';
import { useDimensions } from '../DimensionContext';
import {
  ActionButton,
  Banner,
  Card,
  ChoiceChip,
  CircularBackButton,
  Pill,
  ProgressBar,
  SectionTitle,
  usePalette,
} from '../components';
import { applicationStyles } from '../styles';

interface CaptureScreenProps {
  isDarkMode: boolean;
  backLabel: string;
  onBack: () => void;
  isCapturing: boolean;
  captureElapsedSeconds: number;
  capturePhase: CapturePhase;
  canCancelCapture: boolean;
  onCancelCapture: () => void;
  onStart: (method: CaptureEntryMethod, scope: CaptureScope) => void;
  onOpenSettings: () => void;
}

/**
 * 录入错题页：首页唯一的录入入口进到这里。默认选中上次用的方式，
 * 在这里选方式与识别范围、开始拍照或选图、看识别进度、随时取消。
 * 识别成功后在本页之上打开校对页；从校对页返回会回到这里，可以直接重拍。
 */
export default function CaptureScreen({
  isDarkMode,
  backLabel,
  onBack,
  isCapturing,
  captureElapsedSeconds,
  capturePhase,
  canCancelCapture,
  onCancelCapture,
  onStart,
  onOpenSettings,
}: CaptureScreenProps) {
  const palette = usePalette(isDarkMode);
  const { captureAssignment, resolveStudentName, resolveSubjectName } =
    useDimensions();
  const [method, setMethod] = useState<CaptureEntryMethod>(() =>
    readLastCaptureMethod(),
  );
  const [scope, setScope] = useState<CaptureScope>(() => readLastCaptureScope());
  const [timeoutSeconds] = useState(() => readCaptureTimeoutSeconds());
  const [cloudIssue, setCloudIssue] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;
    inspectCloudConfiguration()
      .then(status => {
        if (isMounted) {
          setCloudIssue(status.isReady ? null : status.message);
        }
      })
      .catch(() => undefined);
    return () => {
      isMounted = false;
    };
  }, []);

  const definition = findCaptureEntryMethod(method);
  const assignmentText = `${resolveStudentName(
    captureAssignment.studentId,
  )} · ${resolveSubjectName(captureAssignment.subjectId)}`;

  const chooseMethod = (next: CaptureEntryMethod) => {
    if (isCapturing) {
      return;
    }
    setMethod(next);
    try {
      saveLastCaptureMethod(next);
    } catch {
      // 记不住上次方式只影响下次的默认选中项。
    }
  };

  const chooseScope = (next: CaptureScope) => {
    if (isCapturing) {
      return;
    }
    setScope(next);
    try {
      saveLastCaptureScope(next);
    } catch {
      // 记不住上次选择只影响下次的默认值，本次录入照常进行。
    }
  };

  return (
    <ScrollView
      style={[applicationStyles.container, { backgroundColor: palette.background }]}
      contentContainerStyle={applicationStyles.content}>
      <View style={applicationStyles.circularHeaderGroup}>
        <View style={applicationStyles.circularHeaderRow}>
          <CircularBackButton
            label={
              isCapturing && canCancelCapture
                ? `${backLabel}（取消识别）`
                : backLabel
            }
            onPress={onBack}
            isDarkMode={isDarkMode}
          />
          <Text
            style={[applicationStyles.circularHeaderTitle, { color: palette.text }]}
            numberOfLines={1}>
            录入错题
          </Text>
          <View style={applicationStyles.circularHeaderSpacer} />
        </View>
        <Text
          style={[
            applicationStyles.subtitle,
            applicationStyles.circularHeaderSubtitle,
            { color: palette.mutedText },
          ]}>
          {`录入到：${assignmentText}${
            isCapturing && canCancelCapture ? ' · 点左上角返回将取消识别' : ''
          }`}
        </Text>
      </View>

      <SectionTitle isDarkMode={isDarkMode}>录入方式</SectionTitle>
      <Card isDarkMode={isDarkMode}>
        <View style={applicationStyles.chipRow}>
          {CAPTURE_ENTRY_METHODS.map(choice => (
            <ChoiceChip
              key={choice.key}
              label={choice.label}
              isSelected={method === choice.key}
              onPress={() => chooseMethod(choice.key)}
              isDarkMode={isDarkMode}
            />
          ))}
        </View>
        <Text style={[applicationStyles.note, { color: palette.textSubtle }]}>
          {definition.description}
        </Text>
      </Card>

      {definition.usesCloudRecognition ? (
        <>
          <SectionTitle isDarkMode={isDarkMode}>识别范围</SectionTitle>
          <Card isDarkMode={isDarkMode}>
            <View style={applicationStyles.chipRow}>
              {CAPTURE_SCOPE_CHOICES.map(choice => (
                <ChoiceChip
                  key={choice.key}
                  label={choice.label}
                  isSelected={scope === choice.key}
                  onPress={() => chooseScope(choice.key)}
                  isDarkMode={isDarkMode}
                />
              ))}
            </View>
            <Banner tone="neutral" icon="✦" isDarkMode={isDarkMode}>
              {describeCaptureScope(scope)}
            </Banner>
          </Card>
          {cloudIssue !== null ? (
            <Banner tone="warning" icon="!" isDarkMode={isDarkMode}>
              {`${cloudIssue}。现在开始会先拍照，再进入手动录入（照片会保留）。`}
            </Banner>
          ) : null}
          {cloudIssue !== null ? (
            <ActionButton
              label="去设置云端模型"
              onPress={onOpenSettings}
              tone="ghost"
              size="small"
              isDarkMode={isDarkMode}
            />
          ) : null}
        </>
      ) : null}

      <ActionButton
        label={definition.startLabel}
        icon={definition.icon}
        size="large"
        onPress={() => onStart(method, scope)}
        disabled={isCapturing}
        isDarkMode={isDarkMode}
      />

      {isCapturing ? (
        <Card isDarkMode={isDarkMode} tone="primary">
          <View style={applicationStyles.statusLine}>
            <Text
              style={[
                applicationStyles.label,
                applicationStyles.flexFill,
                { color: palette.text },
              ]}>
              {describeCapturePhase(capturePhase, method)}
            </Text>
            <Pill label="进行中" tone="primary" isDarkMode={isDarkMode} />
          </View>
          <Text style={[applicationStyles.note, { color: palette.textSubtle }]}>
            {describeCaptureElapsed(capturePhase, captureElapsedSeconds, timeoutSeconds)}
          </Text>
          {capturePhase === 'cloud' ? (
            <ProgressBar
              progress={computeCaptureProgress(captureElapsedSeconds, timeoutSeconds)}
              tone="primary"
              isDarkMode={isDarkMode}
            />
          ) : null}
          {capturePhase === 'cloud' ? (
            <Text style={[applicationStyles.note, { color: palette.textSubtle }]}>
              推理型视觉模型可能较慢；超时后照片会保留并退回手动录入。不想等可以直接取消，返回上一页也会取消。
            </Text>
          ) : null}
          {canCancelCapture ? (
            <ActionButton
              label="取消识别（不写入任何题目）"
              onPress={onCancelCapture}
              tone="danger"
              size="small"
              isDarkMode={isDarkMode}
            />
          ) : null}
        </Card>
      ) : null}
    </ScrollView>
  );
}
