import React, { useCallback, useRef, useState } from 'react';
import {
  Image,
  LayoutChangeEvent,
  PanResponder,
  ScrollView,
  Text,
  View,
} from 'react-native';
import {
  commitProblemCandidates,
  createFullPageBoundingBox,
  createManualCandidate,
  type CaptureCandidateBatch,
  type EditableProblemCandidate,
} from '../../feature/capture/capturePipeline';
import {
  BOUNDING_BOX_NUDGE_STEP,
  formatBoundingBox,
  nudgeBoundingBox,
  type BoundingBoxDimension,
} from '../../feature/capture/boundingBox';
import type { NormalizedBoundingBox } from '../../feature/artificial_intelligence/types';
import {
  ActionButton,
  Card,
  ChoiceChip,
  CompactButton,
  MessageText,
  SectionTitle,
  TextField,
  usePalette,
} from '../components';
import { applicationStyles } from '../styles';

interface CaptureReviewScreenProps {
  isDarkMode: boolean;
  batch: CaptureCandidateBatch;
  onCancel: () => void;
  onCommitted: (problemCount: number) => void;
}

interface Point {
  x: number;
  y: number;
}

function buildBox(start: Point, end: Point): NormalizedBoundingBox {
  const left = Math.min(start.x, end.x);
  const top = Math.min(start.y, end.y);
  return {
    x: left,
    y: top,
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y),
  };
}

export default function CaptureReviewScreen({
  isDarkMode,
  batch,
  onCancel,
  onCommitted,
}: CaptureReviewScreenProps) {
  const palette = usePalette(isDarkMode);
  const [candidates, setCandidates] = useState<EditableProblemCandidate[]>(
    batch.candidates,
  );
  const [message, setMessage] = useState<string | null>(null);
  const [isCommitting, setIsCommitting] = useState(false);
  const [draftBox, setDraftBox] = useState<NormalizedBoundingBox | null>(null);
  const [surfaceSize, setSurfaceSize] = useState({ width: 1, height: 1 });
  const startPoint = useRef<Point | null>(null);
  const surfaceSizeRef = useRef(surfaceSize);
  const draftBoxRef = useRef<NormalizedBoundingBox | null>(null);
  surfaceSizeRef.current = surfaceSize;

  const assignDraftBox = useCallback((box: NormalizedBoundingBox | null) => {
    draftBoxRef.current = box;
    setDraftBox(box);
  }, []);

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: event => {
        const size = surfaceSizeRef.current;
        const point = {
          x: event.nativeEvent.locationX / size.width,
          y: event.nativeEvent.locationY / size.height,
        };
        startPoint.current = point;
        assignDraftBox({ ...point, width: 0, height: 0 });
      },
      onPanResponderMove: event => {
        if (startPoint.current === null) {
          return;
        }
        const size = surfaceSizeRef.current;
        const point = {
          x: event.nativeEvent.locationX / size.width,
          y: event.nativeEvent.locationY / size.height,
        };
        assignDraftBox(buildBox(startPoint.current, point));
      },
      onPanResponderRelease: () => {
        const box = draftBoxRef.current;
        startPoint.current = null;
        assignDraftBox(null);
        if (box === null || box.width < 0.03 || box.height < 0.02) {
          return;
        }
        setCandidates(current => [...current, createManualCandidate(box)]);
      },
      onPanResponderTerminate: () => {
        startPoint.current = null;
        assignDraftBox(null);
      },
    }),
  ).current;

  const handleSurfaceLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    if (width > 0 && height > 0) {
      setSurfaceSize({ width, height });
    }
  }, []);

  const updateCandidate = useCallback(
    (
      identifier: string,
      changes: Partial<EditableProblemCandidate>,
    ) => {
      setCandidates(current =>
        current.map(candidate =>
          candidate.localIdentifier === identifier
            ? { ...candidate, ...changes }
            : candidate,
        ),
      );
    },
    [],
  );

  const nudgeCandidateBox = useCallback(
    (
      identifier: string,
      dimension: BoundingBoxDimension,
      direction: 1 | -1,
    ) => {
      setCandidates(current =>
        current.map(candidate => {
          if (
            candidate.localIdentifier !== identifier ||
            candidate.boundingBox === null
          ) {
            return candidate;
          }
          return {
            ...candidate,
            boundingBox: nudgeBoundingBox(
              candidate.boundingBox,
              dimension,
              direction * BOUNDING_BOX_NUDGE_STEP,
            ),
          };
        }),
      );
    },
    [],
  );

  const handleCommit = useCallback(async () => {
    setIsCommitting(true);
    setMessage('正在写入本地数据库…');
    try {
      const result = await commitProblemCandidates(batch, candidates);
      onCommitted(result.problemIdentifiers.length);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '入库失败');
    } finally {
      setIsCommitting(false);
    }
  }, [batch, candidates, onCommitted]);

  const renderBox = (
    box: NormalizedBoundingBox,
    key: string,
    isDraft: boolean,
  ) => {
    const boxStyle = [
      applicationStyles.boundingBox,
      {
        left: `${box.x * 100}%`,
        top: `${box.y * 100}%`,
        width: `${box.width * 100}%`,
        height: `${box.height * 100}%`,
        borderColor: isDraft ? '#185FA5' : '#F59E0B',
        backgroundColor: isDraft
          ? 'rgba(24, 95, 165, 0.14)'
          : 'rgba(245, 158, 11, 0.12)',
      },
    ];
    return <View key={key} pointerEvents="none" style={boxStyle} />;
  };

  const selectedCount = candidates.filter(
    candidate => candidate.isSelected && candidate.stemText.trim().length > 0,
  ).length;

  return (
    <ScrollView
      style={[applicationStyles.container, { backgroundColor: palette.background }]}
      contentContainerStyle={applicationStyles.content}>
      <Text style={[applicationStyles.title, { color: palette.text }]}>
        {batch.mode === 'manual' ? '手动录入校对' : '识别结果校对'}
      </Text>
      {batch.notice !== null ? (
        <Card isDarkMode={isDarkMode}>
          <MessageText isDarkMode={isDarkMode} tone="error">
            {batch.notice}
          </MessageText>
        </Card>
      ) : null}
      <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
        {batch.mode === 'manual'
          ? '照片已保留。填好题干后勾选入库，也可以在图片上拖动画矩形补充题界。'
          : `模型返回了 ${batch.candidates.length} 个题目区域。`}
        勾选并填好题干后才会入库。图片按拉伸方式铺满，框位置为归一化坐标，可用下面的按钮做 0.01 精度微调。
      </Text>

      <View
        style={applicationStyles.cropSurface}
        onLayout={handleSurfaceLayout}>
        <Image
          source={{
            uri: `data:${batch.asset.mimeType};base64,${batch.asset.base64Data}`,
          }}
          style={applicationStyles.attachmentImage}
          resizeMode="stretch"
        />
        {candidates.map(candidate =>
          candidate.boundingBox === null
            ? null
            : renderBox(candidate.boundingBox, candidate.localIdentifier, false),
        )}
        {draftBox === null ? null : renderBox(draftBox, 'draft', true)}
        <View
          style={applicationStyles.absoluteFill}
          {...panResponder.panHandlers}
        />
      </View>

      <SectionTitle isDarkMode={isDarkMode}>
        {`候选题目（${candidates.length}）· 可保存 ${selectedCount}`}
      </SectionTitle>

      {candidates.map((candidate, index) => (
        <Card key={candidate.localIdentifier} isDarkMode={isDarkMode}>
          <View style={applicationStyles.statusLine}>
            <Text style={[applicationStyles.label, { color: palette.text }]}>
              {`第 ${index + 1} 题${candidate.isManuallyAdded ? ' · 手动框选' : ''}`}
            </Text>
            <ChoiceChip
              label={candidate.isSelected ? '已勾选' : '不入库'}
              isSelected={candidate.isSelected}
              onPress={() =>
                updateCandidate(candidate.localIdentifier, {
                  isSelected: !candidate.isSelected,
                })
              }
              isDarkMode={isDarkMode}
            />
          </View>
          <TextField
            label="题干（必填）"
            value={candidate.stemText}
            onChangeText={value =>
              updateCandidate(candidate.localIdentifier, { stemText: value })
            }
            multiline
            isDarkMode={isDarkMode}
          />
          <TextField
            label="答案"
            value={candidate.answer}
            onChangeText={value =>
              updateCandidate(candidate.localIdentifier, { answer: value })
            }
            multiline
            isDarkMode={isDarkMode}
          />
          <TextField
            label="解析"
            value={candidate.analysis}
            onChangeText={value =>
              updateCandidate(candidate.localIdentifier, { analysis: value })
            }
            multiline
            isDarkMode={isDarkMode}
          />
          <TextField
            label="知识点（顿号或逗号分隔）"
            value={candidate.knowledgePoints.join('、')}
            onChangeText={value =>
              updateCandidate(candidate.localIdentifier, {
                knowledgePoints: value
                  .split(/[、,，;；]/)
                  .map(item => item.trim())
                  .filter(item => item.length > 0),
              })
            }
            isDarkMode={isDarkMode}
          />
          <TextField
            label="难度 1-5"
            value={String(candidate.difficulty)}
            onChangeText={value =>
              updateCandidate(candidate.localIdentifier, {
                difficulty: Number(value) || 0,
              })
            }
            keyboardType="numeric"
            isDarkMode={isDarkMode}
          />
          {candidate.boundingBox === null ? (
            <CompactButton
              label="添加整页题界"
              onPress={() =>
                updateCandidate(candidate.localIdentifier, {
                  boundingBox: createFullPageBoundingBox(),
                })
              }
              isDarkMode={isDarkMode}
            />
          ) : (
            <>
              <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
                题界微调：{formatBoundingBox(candidate.boundingBox)}
              </Text>
              <View style={applicationStyles.compactButtonRow}>
                {(['x', 'y', 'width', 'height'] as BoundingBoxDimension[]).map(
                  dimension => (
                    <React.Fragment key={dimension}>
                      <CompactButton
                        label={`${dimension} −`}
                        onPress={() =>
                          nudgeCandidateBox(
                            candidate.localIdentifier,
                            dimension,
                            -1,
                          )
                        }
                        isDarkMode={isDarkMode}
                      />
                      <CompactButton
                        label={`${dimension} +`}
                        onPress={() =>
                          nudgeCandidateBox(
                            candidate.localIdentifier,
                            dimension,
                            1,
                          )
                        }
                        isDarkMode={isDarkMode}
                      />
                    </React.Fragment>
                  ),
                )}
                <CompactButton
                  label="重置整页"
                  onPress={() =>
                    updateCandidate(candidate.localIdentifier, {
                      boundingBox: createFullPageBoundingBox(),
                    })
                  }
                  isDarkMode={isDarkMode}
                />
                <CompactButton
                  label="清除题界"
                  onPress={() =>
                    updateCandidate(candidate.localIdentifier, {
                      boundingBox: null,
                    })
                  }
                  isDarkMode={isDarkMode}
                />
              </View>
            </>
          )}
          <ActionButton
            label="移除这个框"
            tone="danger"
            onPress={() =>
              setCandidates(current =>
                current.filter(
                  item => item.localIdentifier !== candidate.localIdentifier,
                ),
              )
            }
          />
        </Card>
      ))}

      <ActionButton
        label={isCommitting ? '正在入库…' : `保存选中的 ${selectedCount} 道题`}
        onPress={handleCommit}
        disabled={isCommitting || selectedCount === 0}
      />
      <ActionButton label="取消录入" onPress={onCancel} tone="secondary" />
      {message !== null ? (
        <MessageText isDarkMode={isDarkMode}>{message}</MessageText>
      ) : null}
    </ScrollView>
  );
}
