import React, { useCallback, useRef, useState } from 'react';
import {
  Alert,
  Image,
  LayoutChangeEvent,
  PanResponder,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  commitProblemCandidates,
  createFullPageBoundingBox,
  createManualCandidate,
  splitEditableCandidate,
  type CaptureCandidateBatch,
  type EditableProblemCandidate,
} from '../../feature/capture/capturePipeline';
import { extractProblemItems } from '../../feature/capture/problemSplitting';
import { separateSectionRequirementLine } from '../../feature/capture/sectionRequirement';
import { computeImageDisplayLayout } from '../../feature/capture/imageDisplay';
import {
  describeBoundingBoxDrawMode,
  isBoundingBoxDrawingEnabled,
  isDrawnBoxLargeEnough,
  redrawTargetIdentifierOf,
  removeEditableCandidate,
  type BoundingBoxDrawMode,
} from '../../feature/capture/boundingBoxInteraction';
import {
  BOUNDING_BOX_NUDGE_STEP,
  formatBoundingBox,
  nudgeBoundingBox,
  type BoundingBoxDimension,
} from '../../feature/capture/boundingBox';
import type { NormalizedBoundingBox } from '../../feature/artificial_intelligence/types';
import { UNCLASSIFIED_SUBJECT_LABEL } from '../../feature/dimensions/dimensionConstants';
import {
  QUESTION_TYPES,
  QUESTION_TYPE_LABELS,
  UNLABELED_QUESTION_TYPE_LABEL,
  describeQuestionType,
} from '../../feature/artificial_intelligence/questionType';
import { useDimensions } from '../DimensionContext';
import { describeSkippedSections } from '../../feature/artificial_intelligence/recognitionFilters';
import { describeSubjectRecognition } from '../../feature/capture/subjectRecognition';
import { DimensionAssignmentPicker } from '../DimensionAssignmentPicker';
import {
  ActionButton,
  Card,
  ChoiceChip,
  CircularPageHeader,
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
  /** 由导航栈按真实来处生成。 */
  backLabel: string;
  onBack: () => void;
  onCancel: () => void;
  /** 用同一张照片重跑云端识别；返回失败原因，成功返回 null。 */
  onReRecognize: (batch: CaptureCandidateBatch) => Promise<string | null>;
  onCommitted: (problemCount: number) => void;
}

interface Point {
  x: number;
  y: number;
}

/** 手指移出照片容器后 RN 仍会上报 locationX/Y，先夹回容器内再算归一化坐标。 */
function clampPointerCoordinate(value: number, extent: number): number {
  if (extent <= 0) {
    return 0;
  }
  return Math.min(1, Math.max(0, value / extent));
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
  backLabel,
  onBack,
  onCancel,
  onReRecognize,
  onCommitted,
}: CaptureReviewScreenProps) {
  const palette = usePalette(isDarkMode);
  const { students, subjects } = useDimensions();
  const [candidates, setCandidates] = useState<EditableProblemCandidate[]>(
    batch.candidates,
  );
  const [batchSubjectId, setBatchSubjectId] = useState<string | null>(
    batch.subjectId,
  );
  const [batchStudentId, setBatchStudentId] = useState<string | null>(
    batch.studentId,
  );
  const [message, setMessage] = useState<string | null>(null);
  const [isCommitting, setIsCommitting] = useState(false);
  const [isReRecognizing, setIsReRecognizing] = useState(false);
  const [reRecognizeError, setReRecognizeError] = useState<string | null>(null);
  const [draftBox, setDraftBox] = useState<NormalizedBoundingBox | null>(null);
  const [surfaceSize, setSurfaceSize] = useState({ width: 1, height: 1 });
  /** 外层可用宽度；等比布局可能比它窄，测量与画框容器分开避免互相反馈。 */
  const [availableWidth, setAvailableWidth] = useState(1);
  const [drawMode, setDrawMode] = useState<BoundingBoxDrawMode>({ kind: 'off' });
  /** 候选题默认折叠成一行，只展开正在编辑的那几道，避免整页题目拉出很长的表单。 */
  const [expandedIdentifiers, setExpandedIdentifiers] = useState<
    readonly string[]
  >([]);
  const startPoint = useRef<Point | null>(null);
  const surfaceSizeRef = useRef(surfaceSize);
  const draftBoxRef = useRef<NormalizedBoundingBox | null>(null);
  const drawModeRef = useRef(drawMode);
  surfaceSizeRef.current = surfaceSize;
  drawModeRef.current = drawMode;

  const assignDraftBox = useCallback((box: NormalizedBoundingBox | null) => {
    draftBoxRef.current = box;
    setDraftBox(box);
  }, []);

  const panResponder = useRef(
    PanResponder.create({
      // 默认完全不接管：照片上的滑动交回 ScrollView，不会误加新框。
      // 只有显式进入「添加 / 重画」模式才在 touch down 时成为 responder。
      onStartShouldSetPanResponder: () =>
        isBoundingBoxDrawingEnabled(drawModeRef.current),
      onMoveShouldSetPanResponder: () => false,
      // 编辑态的一次拖拽不被 ScrollView 中途夺走，避免画到一半被 terminate。
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: event => {
        if (!isBoundingBoxDrawingEnabled(drawModeRef.current)) {
          return;
        }
        const size = surfaceSizeRef.current;
        const point = {
          x: clampPointerCoordinate(event.nativeEvent.locationX, size.width),
          y: clampPointerCoordinate(event.nativeEvent.locationY, size.height),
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
          x: clampPointerCoordinate(event.nativeEvent.locationX, size.width),
          y: clampPointerCoordinate(event.nativeEvent.locationY, size.height),
        };
        assignDraftBox(buildBox(startPoint.current, point));
      },
      onPanResponderRelease: () => {
        const box = draftBoxRef.current;
        const mode = drawModeRef.current;
        startPoint.current = null;
        assignDraftBox(null);
        if (mode.kind === 'off') {
          return;
        }
        if (!isDrawnBoxLargeEnough(box)) {
          // 框太小不算一次操作，保持模式让用户再拖一次，不悄悄退出也不加题。
          setMessage('框太小了，请在照片上再拖一次，或点「取消框选」退出');
          return;
        }
        if (mode.kind === 'redraw') {
          // 云端给的框位置不对时，直接在图片上拖一个新框替换，不用重填题干。
          setCandidates(current =>
            current.map(candidate =>
              candidate.localIdentifier === mode.targetIdentifier
                ? {
                    ...candidate,
                    boundingBox: box,
                    boundingBoxIsEstimated: false,
                    isSelected: true,
                  }
                : candidate,
            ),
          );
          setDrawMode({ kind: 'off' });
          setMessage('已更新这道题的题界');
          return;
        }
        setCandidates(current => [...current, createManualCandidate(box)]);
        setDrawMode({ kind: 'off' });
        setMessage('已添加一道题，填好题干后才会入库');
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
      setSurfaceSize(current =>
        current.width === width && current.height === height
          ? current
          : { width, height },
      );
    }
  }, []);

  // 与详情页共用同一套等比布局与原图尺寸：图片、题界、拖拽手势共用一个容器。
  const displayLayout = computeImageDisplayLayout(
    availableWidth,
    batch.asset.width,
    batch.asset.height,
  );

  const updateCandidate = useCallback(
    (
      identifier: string,
      changes: Partial<EditableProblemCandidate>,
    ) => {
      setCandidates(current =>
        current.map(candidate => {
          if (candidate.localIdentifier !== identifier) {
            return candidate;
          }
          const next = { ...candidate, ...changes };
          // 用户主动改过题界（清除、微调、重置整页、补整页框）就算已复核，
          // 不再挂着「题界可能不准」的提示；redraw 自己也会显式清标记。
          if (
            'boundingBox' in changes &&
            !('boundingBoxIsEstimated' in changes)
          ) {
            next.boundingBoxIsEstimated = false;
          }
          return next;
        }),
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
            boundingBoxIsEstimated: false,
          };
        }),
      );
    },
    [],
  );

  const handleStartAddBox = useCallback(() => {
    setDrawMode({ kind: 'add' });
    setMessage(null);
  }, []);

  const handleStartRedraw = useCallback((identifier: string) => {
    setDrawMode({ kind: 'redraw', targetIdentifier: identifier });
    setMessage(null);
  }, []);

  const handleCancelDrawMode = useCallback(() => {
    setDrawMode({ kind: 'off' });
    setMessage(null);
  }, []);

  const toggleCandidateExpanded = useCallback((identifier: string) => {
    setExpandedIdentifiers(current =>
      current.includes(identifier)
        ? current.filter(item => item !== identifier)
        : [...current, identifier],
    );
  }, []);

  /** 图片上的 ✕ 与候选卡底部按钮共用：删整道候选题，并解除挂在它下面的子题。 */
  const handleDeleteCandidate = useCallback(
    (identifier: string, displayIndex: number) => {
      setCandidates(current => removeEditableCandidate(current, identifier));
      setExpandedIdentifiers(current =>
        current.filter(item => item !== identifier),
      );
      if (redrawTargetIdentifierOf(drawModeRef.current) === identifier) {
        setDrawMode({ kind: 'off' });
      }
      setMessage(`已删除第 ${displayIndex} 题，可点「＋ 添加题界」重新框选`);
    },
    [],
  );

  const handleClearBoundingBox = useCallback(
    (identifier: string) => {
      updateCandidate(identifier, {
        boundingBox: null,
        boundingBoxIsEstimated: false,
      });
      setMessage('已清除这道题的题界，题干与答案仍保留');
    },
    [updateCandidate],
  );

  const handleSplitCandidate = useCallback((identifier: string) => {
    setCandidates(current => {
      const index = current.findIndex(
        item => item.localIdentifier === identifier,
      );
      if (index < 0) {
        return current;
      }
      const split = splitEditableCandidate(current[index]);
      if (split.length < 2) {
        return current;
      }
      return [
        ...current.slice(0, index),
        ...split,
        ...current.slice(index + 1),
      ];
    });
    setMessage(null);
  }, []);

  const handleToggleGroup = useCallback((identifier: string) => {
    setCandidates(current => {
      const target = current.find(item => item.localIdentifier === identifier);
      if (target === undefined) {
        return current;
      }
      const willBeGroup = !target.isGroup;
      return current.map(candidate => {
        if (candidate.localIdentifier === identifier) {
          return {
            ...candidate,
            isGroup: willBeGroup,
            parentLocalIdentifier: willBeGroup
              ? null
              : candidate.parentLocalIdentifier,
          };
        }
        // 取消大题时，把挂在它下面的小题一并解除关联。
        if (
          !willBeGroup &&
          candidate.parentLocalIdentifier === identifier
        ) {
          return { ...candidate, parentLocalIdentifier: null };
        }
        return candidate;
      });
    });
  }, []);

  const handleAssignParent = useCallback(
    (identifier: string, parentIdentifier: string | null) => {
      setCandidates(current =>
        current.map(candidate =>
          candidate.localIdentifier === identifier
            ? { ...candidate, parentLocalIdentifier: parentIdentifier }
            : candidate,
        ),
      );
    },
    [],
  );

  const skippedDescription = describeSkippedSections(batch.skippedSections);
  const subjectDescription = describeSubjectRecognition(
    batch.recognizedSubjectName,
    batch.subjectId,
  );

  /** 成功时顶层会换掉本页的批次与 key，失败时保留当前编辑内容并显示原因。 */
  const runReRecognize = useCallback(async () => {
    setIsReRecognizing(true);
    setReRecognizeError(null);
    try {
      const failure = await onReRecognize(batch);
      if (failure !== null) {
        setReRecognizeError(`重新识别失败：${failure}`);
      }
    } catch (error) {
      setReRecognizeError(
        error instanceof Error ? error.message : '重新识别失败',
      );
    } finally {
      setIsReRecognizing(false);
    }
  }, [batch, onReRecognize]);

  const handleReRecognize = useCallback(() => {
    if (isReRecognizing || isCommitting) {
      return;
    }
    Alert.alert(
      '重新识别这张照片？',
      '会重新调用云端模型，当前校对页里还没写入的题干、答案与题界修改会被新的识别结果替换。已保存到错题库的题目不受影响。',
      [
        { text: '取消', style: 'cancel' },
        { text: '重新识别', onPress: runReRecognize },
      ],
    );
  }, [isCommitting, isReRecognizing, runReRecognize]);

  const handleCommit = useCallback(async () => {
    setIsCommitting(true);
    setMessage('正在写入本地数据库…');
    try {
      const result = await commitProblemCandidates(
        {
          ...batch,
          subjectId: batchSubjectId,
          studentId: batchStudentId,
        },
        candidates,
      );
      onCommitted(result.problemIdentifiers.length);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '入库失败');
    } finally {
      setIsCommitting(false);
    }
  }, [batch, batchStudentId, batchSubjectId, candidates, onCommitted]);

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
        borderColor: isDraft ? palette.primary : '#F59E0B',
        backgroundColor: isDraft
          ? 'rgba(108, 76, 241, 0.14)'
          : 'rgba(245, 158, 11, 0.12)',
      },
    ];
    return <View key={key} pointerEvents="none" style={boxStyle} />;
  };

  const drawModeHint = describeBoundingBoxDrawMode(drawMode);
  const activeRedrawIdentifier = redrawTargetIdentifierOf(drawMode);
  const selectedCandidates = candidates.filter(
    candidate => candidate.isSelected && candidate.stemText.trim().length > 0,
  );
  const selectedLeafCount = selectedCandidates.filter(
    candidate => !candidate.isGroup,
  ).length;
  const selectedGroupCount = selectedCandidates.length - selectedLeafCount;
  const groupCandidates = candidates
    .map((candidate, index) => ({ candidate, index }))
    .filter(entry => entry.candidate.isGroup);

  return (
    <ScrollView
      style={[applicationStyles.container, { backgroundColor: palette.background }]}
      contentContainerStyle={applicationStyles.content}>
      <CircularPageHeader
        title={batch.mode === 'manual' ? '手动录入校对' : '识别结果校对'}
        subtitle="逐题确认题干、答案与题界后再入库"
        backLabel={backLabel}
        onBack={onBack}
        isDarkMode={isDarkMode}
      />
      {/* 不管上次云端识别成功还是失败，都能用同一张照片再识别一次。 */}
      <ActionButton
        label={isReRecognizing ? '正在重新识别…' : '重新识别'}
        onPress={handleReRecognize}
        disabled={isReRecognizing || isCommitting}
        tone="secondary"
        isDarkMode={isDarkMode}
      />
      <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
        用同一张照片再调一次云端模型；成功后用新结果替换当前候选题，还没入库的修改会丢失，失败则保留当前内容。
      </Text>
      {reRecognizeError !== null ? (
        <MessageText isDarkMode={isDarkMode} tone="error">
          {reRecognizeError}
        </MessageText>
      ) : null}
      {batch.notice !== null ? (
        <Card isDarkMode={isDarkMode}>
          <MessageText isDarkMode={isDarkMode} tone="error">
            {batch.notice}
          </MessageText>
        </Card>
      ) : null}
      {skippedDescription !== null && batch.notice === null ? (
        <Card isDarkMode={isDarkMode}>
          <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
            {skippedDescription}
          </Text>
        </Card>
      ) : null}
      <Card isDarkMode={isDarkMode}>
        <Text style={[applicationStyles.label, { color: palette.text }]}>
          识别范围：{batch.scope === 'incorrect-only' ? '只收错题' : '整页全部'}
        </Text>
        <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
          {batch.scope === 'incorrect-only'
            ? '每个可独立判分的格子或填空各算一道题，带编号的小题整行算一道；答对的项目不会入库。'
            : '每个格子或填空各算一道题，带编号的小题整行算一道，答对的也会入库。'}
          {batch.groupTitle !== null
            ? ` 云端给出大题标题「${batch.groupTitle}」，保存 2 道以上小题时会自动建立大题分组。`
            : ''}
          {batch.mode === 'cloud' ? ' 每道题的题干已补上所属大题的要求，不只是编号那一行。' : ''}
        </Text>
        {batch.mode === 'cloud' ? (
          <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
            模型返回 {batch.candidates.length} 个题目区域；若仍有合并的题目，用每张卡片上的「拆分此候选」手工拆开。大题只作分组，不进入复习排程。
          </Text>
        ) : null}
      </Card>
      <Card isDarkMode={isDarkMode}>
        <Text style={[applicationStyles.label, { color: palette.text }]}>
          整批归属
        </Text>
        <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
          本批题目统一归入所选学科与学生；学生只列已有档案，需要新增可到「学科与学生」。保存后仍可在题目详情里逐题修改。
        </Text>
        {subjectDescription !== null ? (
          <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
            {subjectDescription}
          </Text>
        ) : null}
        <DimensionAssignmentPicker
          heading="学科"
          choices={[
            ...subjects.map(profile => ({
              identifier: profile.id,
              label: profile.name,
            })),
            { identifier: null, label: UNCLASSIFIED_SUBJECT_LABEL },
          ]}
          activeIdentifier={batchSubjectId}
          onSelect={setBatchSubjectId}
          isDarkMode={isDarkMode}
        />
        <DimensionAssignmentPicker
          heading="学生"
          choices={students.map(profile => ({
            identifier: profile.id,
            label: profile.name,
          }))}
          activeIdentifier={batchStudentId}
          onSelect={setBatchStudentId}
          isDarkMode={isDarkMode}
        />
      </Card>
      <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
        候选题默认折叠成一行，点一下展开编辑，右侧「已勾选 / 不入库」在折叠时也能直接切换；勾选并填好题干后才会入库。照片按原图比例显示，橙框是云端给出的归一化题界。默认在照片上滑动只会滚动页面；点「＋ 添加题界」后拖一次才新增一道题，拖完自动退出。橙框右上角的 ✕ 会删除整道题；点「重画题界」可替换框的位置。
      </Text>
      <View style={applicationStyles.compactButtonRow}>
        <CompactButton
          label={drawMode.kind === 'add' ? '正在添加…' : '＋ 添加题界'}
          onPress={handleStartAddBox}
          isActive={drawMode.kind === 'add'}
          isDarkMode={isDarkMode}
        />
        {drawMode.kind !== 'off' ? (
          <CompactButton
            label="取消框选"
            onPress={handleCancelDrawMode}
            isDarkMode={isDarkMode}
          />
        ) : null}
      </View>
      {drawModeHint !== null ? (
        <MessageText isDarkMode={isDarkMode} tone="error">
          {drawModeHint}
        </MessageText>
      ) : null}
      {message !== null ? (
        <MessageText isDarkMode={isDarkMode}>{message}</MessageText>
      ) : null}

      <View
        style={applicationStyles.imageSurfaceFrame}
        onLayout={event => setAvailableWidth(event.nativeEvent.layout.width)}>
        <View
          style={[
            applicationStyles.cropSurface,
            { width: displayLayout.width, height: displayLayout.height },
          ]}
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
          {/* 删除按钮放在手势层之上：外层 box-none 把其它位置的触摸透传回去。 */}
          {drawMode.kind === 'off' ? (
            <View
              style={applicationStyles.absoluteFill}
              pointerEvents="box-none">
              {candidates.map((candidate, index) => {
                const box = candidate.boundingBox;
                if (box === null) {
                  return null;
                }
                return (
                  <TouchableOpacity
                    key={`delete-${candidate.localIdentifier}`}
                    style={[
                      applicationStyles.boundingBoxDelete,
                      {
                        left: `${(box.x + box.width) * 100}%`,
                        top: `${box.y * 100}%`,
                      },
                    ]}
                    onPress={() =>
                      handleDeleteCandidate(candidate.localIdentifier, index + 1)
                    }
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    activeOpacity={0.8}
                    accessibilityRole="button"
                    accessibilityLabel={`删除第 ${index + 1} 题的题界`}>
                    <Text style={applicationStyles.boundingBoxDeleteText}>
                      ✕
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          ) : null}
        </View>
      </View>

      <SectionTitle isDarkMode={isDarkMode}>
        {`候选题目（${candidates.length}）· 可保存 ${selectedCandidates.length}`}
      </SectionTitle>

      {candidates.map((candidate, index) => {
        const identifier = candidate.localIdentifier;
        const isExpanded = expandedIdentifiers.includes(identifier);
        const stemSummary =
          candidate.stemText.trim().slice(0, 20) || '未填写题干';
        if (!isExpanded) {
          return (
            <Card key={identifier} isDarkMode={isDarkMode}>
              <View style={applicationStyles.statusLine}>
                <TouchableOpacity
                  style={applicationStyles.candidateCollapseTarget}
                  onPress={() => toggleCandidateExpanded(identifier)}
                  accessibilityRole="button"
                  accessibilityLabel={`展开第 ${index + 1} 题`}
                  activeOpacity={0.75}>
                  <Text
                    style={[
                      applicationStyles.label,
                      applicationStyles.candidateCollapseLabel,
                      { color: palette.text },
                    ]}
                    numberOfLines={1}>
                    {`第 ${index + 1} 题 · ${stemSummary}`}
                  </Text>
                  <Text
                    style={[applicationStyles.note, { color: palette.mutedText }]}>
                    {`${describeQuestionType(candidate.questionType)} · ▸ 展开编辑题干、答案与题界`}
                  </Text>
                </TouchableOpacity>
                <ChoiceChip
                  label={candidate.isSelected ? '已勾选' : '不入库'}
                  isSelected={candidate.isSelected}
                  onPress={() =>
                    updateCandidate(identifier, {
                      isSelected: !candidate.isSelected,
                    })
                  }
                  isDarkMode={isDarkMode}
                />
              </View>
              {candidate.boundingBoxIsEstimated ? (
                <MessageText isDarkMode={isDarkMode} tone="error">
                  题界需要复核，展开后可重画
                </MessageText>
              ) : null}
            </Card>
          );
        }
        // 大题要求单独占一行时不算并列项，避免每道云端候选都亮「拆分此候选」。
        const canSplit =
          extractProblemItems(
            separateSectionRequirementLine(candidate.stemText).body,
            true,
          ).items.length >= 2;
        return (
        <Card key={candidate.localIdentifier} isDarkMode={isDarkMode}>
          <View style={applicationStyles.statusLine}>
            <Text style={[applicationStyles.label, { color: palette.text }]}>
              {`第 ${index + 1} 题${candidate.isManuallyAdded ? ' · 手动框选' : ''}${candidate.isGroup ? ' · 大题' : ''}`}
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
          {candidate.isIncorrect !== null ? (
            <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
              云端判断：{candidate.isIncorrect ? '答错' : '答对'}
            </Text>
          ) : null}
          <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
            题型（云端录入时打的标签，可改）
          </Text>
          <View style={applicationStyles.chipRow}>
            {QUESTION_TYPES.map(type => (
              <ChoiceChip
                key={type}
                label={QUESTION_TYPE_LABELS[type]}
                isSelected={candidate.questionType === type}
                onPress={() => updateCandidate(identifier, { questionType: type })}
                isDarkMode={isDarkMode}
              />
            ))}
            <ChoiceChip
              label={UNLABELED_QUESTION_TYPE_LABEL}
              isSelected={candidate.questionType === null}
              onPress={() => updateCandidate(identifier, { questionType: null })}
              isDarkMode={isDarkMode}
            />
          </View>
          {candidate.boundingBoxIsEstimated ? (
            <MessageText isDarkMode={isDarkMode} tone="error">
              题界需要复核（自动拆分估算、云端给的框跨行重叠、坐标制式无法识别而丢框，或密集格子里只框到答题格没框到题干）；点「重画题界」在照片上拖一次即可修正。
            </MessageText>
          ) : null}
          <View style={applicationStyles.compactButtonRow}>
            <CompactButton
              label="收起"
              onPress={() => toggleCandidateExpanded(identifier)}
              isDarkMode={isDarkMode}
            />
            <CompactButton
              label={
                activeRedrawIdentifier === candidate.localIdentifier
                  ? '正在重画…'
                  : '重画题界'
              }
              onPress={() => handleStartRedraw(candidate.localIdentifier)}
              isActive={activeRedrawIdentifier === candidate.localIdentifier}
              isDarkMode={isDarkMode}
            />
            <CompactButton
              label="清除题界"
              onPress={() => handleClearBoundingBox(candidate.localIdentifier)}
              disabled={candidate.boundingBox === null}
              isDarkMode={isDarkMode}
            />
            {activeRedrawIdentifier === candidate.localIdentifier ? (
              <CompactButton
                label="取消框选"
                onPress={handleCancelDrawMode}
                isDarkMode={isDarkMode}
              />
            ) : null}
          </View>
          <View style={applicationStyles.compactButtonRow}>
            <CompactButton
              label="拆分此候选"
              onPress={() =>
                handleSplitCandidate(candidate.localIdentifier)
              }
              disabled={!canSplit}
              isDarkMode={isDarkMode}
            />
            <CompactButton
              label={candidate.isGroup ? '取消大题' : '设为大题'}
              onPress={() => handleToggleGroup(candidate.localIdentifier)}
              isActive={candidate.isGroup}
              isDarkMode={isDarkMode}
            />
          </View>
          {groupCandidates.length > 0 && !candidate.isGroup ? (
            <>
              <Text
                style={[applicationStyles.note, { color: palette.mutedText }]}>
                所属大题
              </Text>
              <View style={applicationStyles.chipRow}>
                <ChoiceChip
                  label="不归属"
                  isSelected={candidate.parentLocalIdentifier === null}
                  onPress={() =>
                    handleAssignParent(candidate.localIdentifier, null)
                  }
                  isDarkMode={isDarkMode}
                />
                {groupCandidates.map(entry => (
                  <ChoiceChip
                    key={entry.candidate.localIdentifier}
                    label={`第 ${entry.index + 1} 题：${entry.candidate.stemText.slice(0, 12) || '未填写'}`}
                    isSelected={
                      candidate.parentLocalIdentifier ===
                      entry.candidate.localIdentifier
                    }
                    onPress={() =>
                      handleAssignParent(
                        candidate.localIdentifier,
                        entry.candidate.localIdentifier,
                      )
                    }
                    isDarkMode={isDarkMode}
                  />
                ))}
              </View>
            </>
          ) : null}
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
            label="删除这道题"
            tone="danger"
            isDarkMode={isDarkMode}
            onPress={() =>
              handleDeleteCandidate(candidate.localIdentifier, index + 1)
            }
          />
        </Card>
        );
      })}

      <ActionButton
        label={
          isCommitting
            ? '正在入库…'
            : `保存 ${selectedLeafCount} 道小题${selectedGroupCount > 0 ? ` · ${selectedGroupCount} 个大题` : ''}`
        }
        onPress={handleCommit}
        disabled={isCommitting || selectedCandidates.length === 0}
      />
      <ActionButton label="取消录入" onPress={onCancel} tone="secondary" />
    </ScrollView>
  );
}
