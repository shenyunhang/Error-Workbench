import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Image, Text, TouchableOpacity, View } from 'react-native';
import { resolveAttachmentAbsolutePath } from '../data/attachment_store';
import {
  removeHandwritingRemovedAttachments,
  type ProblemAttachmentRecord,
} from '../data/database/repository';
import { computeImageDisplayHeight } from '../feature/capture/imageDisplay';
import {
  generateBlankProblemImage,
  inspectImageEditConfiguration,
} from '../feature/handwriting_removal/handwritingRemoval';
import type { ImageViewerTarget } from './navigationStack';
import { ActionButton, Card, Pill, usePalette } from './components';
import { applicationStyles } from './styles';

interface BlankProblemImageCardProps {
  isDarkMode: boolean;
  problemIdentifier: string;
  original: ProblemAttachmentRecord | undefined;
  blank: ProblemAttachmentRecord | undefined;
  /** 生成或删除后通知详情页重读，并让首页与题库刷新。 */
  onChanged: () => void;
  onOpenImageViewer: (target: ImageViewerTarget) => void;
}

/** 题目详情页的「空白题图（实验）」：生成、查看、重新生成与删除。 */
export function BlankProblemImageCard({
  isDarkMode,
  problemIdentifier,
  original,
  blank,
  onChanged,
  onOpenImageViewer,
}: BlankProblemImageCardProps) {
  const palette = usePalette(isDarkMode);
  const [configurationMessage, setConfigurationMessage] = useState<string | null>(null);
  const [isReady, setIsReady] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const [blankSize, setBlankSize] = useState<{ width: number; height: number } | null>(
    null,
  );
  const [surfaceWidth, setSurfaceWidth] = useState(1);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    let isMounted = true;
    inspectImageEditConfiguration().then(result => {
      if (isMounted) {
        setIsReady(result.isReady);
        setConfigurationMessage(result.isReady ? null : result.message);
      }
    });
    return () => {
      isMounted = false;
      abortControllerRef.current?.abort();
    };
  }, []);

  const blankPath = blank?.relativePath;
  useEffect(() => {
    if (blankPath === undefined || blankPath.length === 0) {
      setBlankSize(null);
      return undefined;
    }
    let isMounted = true;
    Image.getSize(
      `file://${resolveAttachmentAbsolutePath(blankPath)}`,
      (width, height) => isMounted && setBlankSize({ width, height }),
      () => isMounted && setBlankSize(null),
    );
    return () => {
      isMounted = false;
    };
  }, [blankPath]);

  useEffect(() => {
    if (!isGenerating) {
      return undefined;
    }
    const startedAt = Date.now();
    setElapsedSeconds(0);
    const timer = setInterval(
      () => setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000)),
      1000,
    );
    return () => clearInterval(timer);
  }, [isGenerating]);

  const handleGenerate = useCallback(async () => {
    if (original === undefined || original.relativePath.length === 0) {
      return;
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setIsGenerating(true);
    setMessage(null);
    try {
      const result = await generateBlankProblemImage(
        {
          problemIdentifier,
          relativePath: original.relativePath,
          boundingBox: original.boundingBox,
        },
        controller.signal,
      );
      setMessage(
        `空白题图已生成（用时 ${Math.round(result.durationMilliseconds / 1000)} 秒），打印前请核对印刷内容是否被改动`,
      );
      onChanged();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '生成空白题图失败');
    } finally {
      abortControllerRef.current = null;
      setIsGenerating(false);
    }
  }, [onChanged, original, problemIdentifier]);

  const handleCancel = useCallback(() => {
    abortControllerRef.current?.abort();
  }, []);

  const handleRemove = useCallback(() => {
    Alert.alert('删除空白题图？', '原图不受影响；删除会同步到已配对设备。', [
      { text: '取消', style: 'cancel' },
      {
        text: '删除',
        style: 'destructive',
        onPress: () => {
          try {
            removeHandwritingRemovedAttachments(problemIdentifier);
            setMessage('已删除空白题图');
            onChanged();
          } catch (error) {
            setMessage(error instanceof Error ? error.message : '删除空白题图失败');
          }
        },
      },
    ]);
  }, [onChanged, problemIdentifier]);

  if (original === undefined) {
    return null;
  }
  const hasBlank = blank !== undefined && blank.relativePath.length > 0;
  if (!hasBlank && !isReady) {
    return configurationMessage === null ? null : (
      <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
        去手写（实验）：在「设置 → 去手写（实验）」配置图像编辑模型后，可在这里生成擦掉作答的空白题图。
      </Text>
    );
  }

  return (
    <Card isDarkMode={isDarkMode}>
      <View style={applicationStyles.chipRow}>
        <Text style={[applicationStyles.label, { color: palette.text }]}>空白题图</Text>
        <Pill label="实验" tone="warning" isDarkMode={isDarkMode} />
      </View>
      {hasBlank ? (
        <TouchableOpacity
          activeOpacity={0.9}
          accessibilityRole="imagebutton"
          accessibilityLabel="查看空白题图"
          onPress={() =>
            onOpenImageViewer({
              relativePath: blank.relativePath,
              boundingBox: null,
              title: '空白题图',
            })
          }
          onLayout={event => setSurfaceWidth(event.nativeEvent.layout.width)}
          style={[
            applicationStyles.cropSurface,
            {
              height: computeImageDisplayHeight(
                surfaceWidth,
                blankSize?.width ?? null,
                blankSize?.height ?? null,
              ),
            },
          ]}>
          <Image
            source={{ uri: `file://${resolveAttachmentAbsolutePath(blank.relativePath)}` }}
            style={applicationStyles.attachmentImage}
            resizeMode="stretch"
          />
          <View pointerEvents="none" style={applicationStyles.imageZoomHint}>
            <Text style={applicationStyles.imageZoomHintText}>⤢ 点击放大</Text>
          </View>
        </TouchableOpacity>
      ) : (
        <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
          把本题按题界裁出来，交给图像编辑模型擦掉作答与批改痕迹，得到可以重新作答的空白题图。
        </Text>
      )}
      {isGenerating ? (
        <View style={applicationStyles.compactButtonRow}>
          <Text style={[applicationStyles.note, { color: palette.textSubtle }]}>
            {`正在生成… 已用 ${elapsedSeconds} 秒`}
          </Text>
          <ActionButton
            label="取消"
            onPress={handleCancel}
            tone="secondary"
            size="small"
            isDarkMode={isDarkMode}
          />
        </View>
      ) : (
        <View style={applicationStyles.compactButtonRow}>
          {isReady ? (
            <ActionButton
              label={hasBlank ? '重新生成' : '✨ 生成空白题图'}
              onPress={handleGenerate}
              tone={hasBlank ? 'secondary' : 'primary'}
              size="small"
              isDarkMode={isDarkMode}
            />
          ) : null}
          {hasBlank ? (
            <ActionButton
              label="删除空白题图"
              onPress={handleRemove}
              tone="secondary"
              size="small"
              isDarkMode={isDarkMode}
            />
          ) : null}
        </View>
      )}
      {message !== null ? (
        <Text style={[applicationStyles.note, { color: palette.textSubtle }]}>{message}</Text>
      ) : null}
    </Card>
  );
}
