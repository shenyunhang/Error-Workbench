import {
  launchCamera,
  launchImageLibrary,
} from 'react-native-image-picker';
import { createHash } from 'react-native-quick-crypto';
import { writeAttachment } from '../../data/attachment_store';
import {
  generateIdentifier,
  insertProblem,
} from '../../data/database/repository';
import { buildPermissionGuidance } from '../../platform/permissions';
import { buildCloudRequestOptions } from '../artificial_intelligence/cloudConfiguration';
import { cloudClient } from '../artificial_intelligence/cloudClient';
import { PROMPT_VERSION } from '../artificial_intelligence/prompts';
import type { QuestionType } from '../artificial_intelligence/questionType';
import {
  CloudRequestError,
  type CloudRequestOptions,
  type NormalizedBoundingBox,
  type ProblemCandidateResult,
  type ProblemCaptureScope,
  type StructuredProblemResult,
} from '../artificial_intelligence/types';
import {
  describeSkippedSections,
  type SkippedSection,
} from '../artificial_intelligence/recognitionFilters';
import type { DimensionAssignment } from '../dimensions/dimensionConstants';
import {
  expandDenseBoundingBoxes,
  type StemSide,
} from './boundingBoxExpansion';
import { findSuspiciousBoundingBoxIndexes } from './boundingBoxValidation';
import { mergeNumberedRowFragments } from './numberedRowMerging';
import {
  splitCombinedResults,
  splitEditableCandidateText,
} from './problemSplitting';
import {
  attachSectionRequirements,
  separateSectionRequirementLine,
} from './sectionRequirement';
import {
  listSubjectNamesForPrompt,
  resolveRecognizedSubjectId,
  type SubjectChoice,
} from './subjectRecognition';

export type CaptureSource = 'camera' | 'library';
/** cloud = 云端识别后校对；manual = 未配置或云端失败时保留照片手工录入。 */
export type CaptureMode = 'cloud' | 'manual';
/** 只收答错的项目，或整页所有可独立判分的项目。 */
export type CaptureScope = ProblemCaptureScope;

export type CaptureFailureReason =
  | 'cancelled'
  | 'permission-denied'
  | 'image-missing'
  | 'provider-not-configured'
  | 'credential-missing'
  | 'cloud-failed';

export class CaptureError extends Error {
  readonly reason: CaptureFailureReason;

  constructor(reason: CaptureFailureReason, message: string) {
    super(message);
    this.name = 'CaptureError';
    this.reason = reason;
  }
}

export interface CapturedImageAsset {
  base64Data: string;
  mimeType: string;
  byteLength: number;
  sha256: string;
  source: CaptureSource;
  /** 原图像素尺寸，校对页按这个比例显示照片，题界才不会错位。 */
  width: number | null;
  height: number | null;
}

export interface EditableProblemCandidate {
  localIdentifier: string;
  boundingBox: NormalizedBoundingBox | null;
  stemText: string;
  stemLatex: string;
  answer: string;
  analysis: string;
  knowledgePoints: string[];
  difficulty: number;
  errorCause: string;
  isSelected: boolean;
  /** 手动框选出来的题目没有云端识别结果，需要用户自己填题干。 */
  isManuallyAdded: boolean;
  /** 云端判断是否答错；无法判断时为 null。 */
  isIncorrect: boolean | null;
  /** 云端录入时打的题型标签；手动补框与旧数据为 null。 */
  questionType: QuestionType | null;
  /** 题界来自自动拆分估算，校对页会提示重框。 */
  boundingBoxIsEstimated: boolean;
  /** 大题只作分组容器，不进入复习排程。 */
  isGroup: boolean;
  /** 同一批次里所属大题的 localIdentifier。 */
  parentLocalIdentifier: string | null;
}

export interface CaptureCandidateBatch {
  asset: CapturedImageAsset;
  candidates: EditableProblemCandidate[];
  modelName: string;
  promptVersion: string;
  mode: CaptureMode;
  scope: CaptureScope;
  /** 云端给出的整页/大题标题，用于自动建立分组。 */
  groupTitle: string | null;
  /** 手动录入的原因，界面上直接展示，避免「拍照后没反应」的错觉。 */
  notice: string | null;
  /** 整批题目的默认学科与学生归属，校对页可整批改；null 表示尚未分类/分配。 */
  subjectId: string | null;
  studentId: string | null;
  /** 云端按照片内容识别出的学科名称；对上档案时 subjectId 已改成该档案。 */
  recognizedSubjectName: string | null;
  /** 按规则跳过的听力 / 抄写大题，校对页逐条说明。 */
  skippedSections: SkippedSection[];
}

export interface CaptureOptions {
  /** 云端识别失败时是否保留照片并退回手动录入。不经校对直接入库的调用方应关闭。 */
  allowManualFallback?: boolean;
  scope?: CaptureScope;
  /** 首页「取消识别」用的中止信号，取消后不再发起第二次请求。 */
  signal?: AbortSignal;
  /** 新题目的默认归属，来自当前学生 / 当前学科。 */
  assignment?: DimensionAssignment;
  /** 本机学科档案：名称列进提示词，识别出的学科按它对到档案标识。 */
  subjects?: readonly SubjectChoice[];
  /** 重新识别时复用校对页里已有的照片，不再打开相机 / 相册。 */
  asset?: CapturedImageAsset;
  /**
   * 照片拍完或从相册选完、云端请求发出之前触发，带出本次请求实际使用的
   * 识别超时。录入页用它启动已用时计时与进度，避免把相机 / 相册停留时间
   * 算进「上限」，也避免界面自己另读一次设置而和云端调用不同源。
   */
  onImageReady?: (details: { timeoutMilliseconds: number }) => void;
}

export interface CommitResult {
  problemIdentifiers: string[];
  groupProblemIdentifiers: string[];
  attachmentRelativePath: string;
}

// 密集田字格的边界在低分辨率下容易糊在一起，小模型给归一化题界时容易
// 框偏大或跨行；长边 1600、质量 0.8 保住格子边框，代价是上传体积与耗时上升。
// 宽高按原比例缩放，题界坐标是归一化的，不受影响。
const IMAGE_PICKER_OPTIONS = {
  mediaType: 'photo' as const,
  quality: 0.8 as const,
  includeBase64: true,
  maxWidth: 1600,
  maxHeight: 1600,
};

/** 题干在答题格上方（看拼音写词语）还是下方（看词语写拼音）。 */
function describeStemSide(sectionTitle: string | null | undefined): StemSide {
  // 云端没给 sectionTitle 时按两侧对称扩，不能让后处理把整批识别结果打回手动录入。
  const title = sectionTitle ?? '';
  if (title.includes('看拼音')) {
    return 'above';
  }
  if (title.includes('写拼音')) {
    return 'below';
  }
  return 'both';
}

/**
 * 题界后处理顺序：先按大题把密集格子里漏掉的题干补回框里，再用面积/重叠阈值
 * 标出跨行或过大的框。补全不了的一并标成需要复核，交给校对页提示重画。
 * 合并出来的编号行整行框也走这一步，因此照样会被提示复核。
 */
function markSuspiciousBoundingBoxes(
  results: readonly ProblemCandidateResult[],
): ProblemCandidateResult[] {
  const groups = new Map<StemSide, number[]>();
  results.forEach((result, index) => {
    const side = describeStemSide(result.sectionTitle);
    const indexes = groups.get(side) ?? [];
    indexes.push(index);
    groups.set(side, indexes);
  });

  const boxes = [...results.map(result => result.boundingBox)];
  const unfixable = new Set<number>();
  groups.forEach((indexes, side) => {
    const outcome = expandDenseBoundingBoxes(
      indexes.map(index => boxes[index]),
      side,
    );
    indexes.forEach((index, localIndex) => {
      boxes[index] = outcome.boxes[localIndex];
      if (outcome.unfixableIndexes.has(localIndex)) {
        unfixable.add(index);
      }
    });
  });

  const suspicious = findSuspiciousBoundingBoxIndexes(boxes);
  return results.map((result, index) => ({
    ...result,
    boundingBox: boxes[index],
    boundingBoxIsEstimated:
      result.boundingBoxIsEstimated || suspicious.has(index) || unfixable.has(index),
  }));
}

function createEditableCandidate(
  result: ProblemCandidateResult,
): EditableProblemCandidate {
  return {
    localIdentifier: generateIdentifier(),
    boundingBox: result.boundingBox,
    stemText: result.stemText,
    // 公式列保留只为兼容旧库与同步；新录入的候选一律不给 LaTeX。
    stemLatex: '',
    answer: result.answer,
    analysis: result.analysis,
    knowledgePoints: result.knowledgePoints,
    difficulty: result.difficulty,
    errorCause: result.errorCause,
    isSelected: result.stemText.trim().length > 0,
    isManuallyAdded: false,
    isIncorrect: result.isIncorrect,
    questionType: result.questionType,
    boundingBoxIsEstimated: result.boundingBoxIsEstimated,
    isGroup: false,
    parentLocalIdentifier: null,
  };
}

/** 整页图片的默认框：模型没给题界时至少保留一个可编辑的候选。 */
export function createFullPageBoundingBox(): NormalizedBoundingBox {
  return { x: 0, y: 0, width: 1, height: 1 };
}

/** 只有「返回内容格式不兼容」才值得再试一次单题提示词。 */
function isFormatOnlyCloudError(error: unknown): boolean {
  return (
    error instanceof CloudRequestError &&
    (error.reason === 'response-not-json' ||
      error.reason === 'response-shape-invalid')
  );
}

function isCancelledCloudError(error: unknown): boolean {
  return error instanceof CloudRequestError && error.reason === 'cancelled';
}

function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

export function createManualCandidate(
  boundingBox: NormalizedBoundingBox,
): EditableProblemCandidate {
  return {
    localIdentifier: generateIdentifier(),
    boundingBox,
    stemText: '',
    stemLatex: '',
    answer: '',
    analysis: '',
    knowledgePoints: [],
    difficulty: 1,
    errorCause: '',
    isSelected: true,
    isManuallyAdded: true,
    isIncorrect: null,
    questionType: null,
    boundingBoxIsEstimated: false,
    isGroup: false,
    parentLocalIdentifier: null,
  };
}

/** 不调用云端模型也能把照片变成可编辑、可入库的一批候选。 */
export function buildManualBatch(
  asset: CapturedImageAsset,
  notice: string,
  scope: CaptureScope = 'incorrect-only',
  assignment?: DimensionAssignment,
): CaptureCandidateBatch {
  return {
    asset,
    candidates: [createManualCandidate(createFullPageBoundingBox())],
    modelName: 'manual',
    promptVersion: PROMPT_VERSION,
    mode: 'manual',
    scope,
    groupTitle: null,
    notice,
    subjectId: assignment?.subjectId ?? null,
    studentId: assignment?.studentId ?? null,
    recognizedSubjectName: null,
    skippedSections: [],
  };
}

/**
 * 校对页「拆分此候选」：把合并了多个词语/小问的候选拆成多个独立候选。
 * 拆不出来时返回只含原候选的数组，调用方可以直接替换。
 */
export function splitEditableCandidate(
  candidate: EditableProblemCandidate,
): EditableProblemCandidate[] {
  // 先剥掉「大题要求」那一行，否则换行会被当成并列项，把要求拆成独立题目；
  // 真正拆出来后，要求行作为共同前缀补回每一道小题前面。
  const { requirement, body } = separateSectionRequirementLine(
    candidate.stemText,
  );
  // 用户主动点击拆分，允许按顿号切；自动兜底路径不允许，避免误拆选择题选项。
  const split = splitEditableCandidateText(
    {
      stemText: body,
      answer: candidate.answer,
      analysis: candidate.analysis,
      boundingBox: candidate.boundingBox,
    },
    true,
  );
  if (split.length < 2) {
    return [candidate];
  }
  return split.map((item, index) => ({
    ...candidate,
    // 带来源后缀，即使设备标识生成器返回重复值也不会撞 key。
    localIdentifier: `${candidate.localIdentifier}-split-${index + 1}`,
    // 拆分出来的都是可独立判分的小题，不能继承原候选的大题身份。
    isGroup: false,
    stemText:
      requirement !== null ? `${requirement}\n${item.stemText}` : item.stemText,
    answer: item.answer,
    analysis: item.analysis,
    boundingBox: item.boundingBox,
    boundingBoxIsEstimated: true,
    isSelected: true,
  }));
}

export async function pickProblemImage(
  source: CaptureSource,
): Promise<CapturedImageAsset> {
  const response =
    source === 'camera'
      ? await launchCamera(IMAGE_PICKER_OPTIONS)
      : await launchImageLibrary(IMAGE_PICKER_OPTIONS);

  if (response.didCancel) {
    throw new CaptureError('cancelled', '已取消录入');
  }
  if (response.errorCode === 'permission') {
    throw new CaptureError(
      'permission-denied',
      buildPermissionGuidance('camera'),
    );
  }
  if (response.errorCode !== undefined) {
    throw new CaptureError('image-missing', response.errorMessage ?? '取图失败');
  }

  const asset = response.assets?.[0];
  if (asset?.base64 === undefined || asset.base64.length === 0) {
    throw new CaptureError('image-missing', '没有拿到图片数据');
  }

  const hash = createHash('sha256');
  hash.update(asset.base64, 'base64');
  return {
    base64Data: asset.base64,
    mimeType: asset.type ?? 'image/jpeg',
    byteLength: asset.fileSize ?? 0,
    sha256: hash.digest('hex'),
    source,
    width: typeof asset.width === 'number' ? asset.width : null,
    height: typeof asset.height === 'number' ? asset.height : null,
  };
}

/** 明确不走云端模型的录入入口：拍照后一定进入校对页，不会只留一行灰字。 */
export async function captureManualProblemCandidates(
  source: CaptureSource,
  scope: CaptureScope = 'incorrect-only',
  assignment?: DimensionAssignment,
): Promise<CaptureCandidateBatch> {
  const asset = await pickProblemImage(source);
  return buildManualBatch(
    asset,
    '手动录入模式：照片已保留，不调用云端模型。填好题干后即可勾选入库；配置模型后可使用自动识别。',
    scope,
    assignment,
  );
}

interface CloudRecognitionSummary {
  groupTitle: string | null;
  recognizedSubjectName: string | null;
  skippedSections: SkippedSection[];
}

/** 识别出的学科对上档案时用它，对不上保留当前划分里的学科。 */
function resolveBatchSubjectId(
  recognizedSubjectName: string | null,
  captureOptions: CaptureOptions,
): string | null {
  return (
    resolveRecognizedSubjectId(
      recognizedSubjectName,
      captureOptions.subjects ?? [],
    ) ??
    captureOptions.assignment?.subjectId ??
    null
  );
}

function buildCloudBatch(
  asset: CapturedImageAsset,
  results: readonly ProblemCandidateResult[],
  modelName: string,
  scope: CaptureScope,
  summary: CloudRecognitionSummary,
  captureOptions: CaptureOptions,
): CaptureCandidateBatch {
  return {
    asset,
    // 云端已给 sectionTitle，但它原本只用于过滤、扩框与编号行分组；这里在
    // 后处理之后把大题要求补进题干，出卷与复习才看得到完整题目。
    candidates: attachSectionRequirements(results, summary.groupTitle).map(
      createEditableCandidate,
    ),
    modelName,
    promptVersion: PROMPT_VERSION,
    mode: 'cloud',
    scope,
    groupTitle: summary.groupTitle,
    notice: null,
    subjectId: resolveBatchSubjectId(
      summary.recognizedSubjectName,
      captureOptions,
    ),
    studentId: captureOptions.assignment?.studentId ?? null,
    recognizedSubjectName: summary.recognizedSubjectName,
    skippedSections: summary.skippedSections,
  };
}

/**
 * 拍照/相册 → 云端多模态模型分割并结构化，返回「可编辑候选」而不是直接入库。
 *
 * 四个保证：
 * 1. 云端配置在「打开相机之前」检查，避免拍完照才发现没配置；
 * 2. 云端识别失败时默认保留照片并退回手动录入，不会把已拍的照片丢掉；
 * 3. 模型仍把多个词语合并成一道题时，解析层自动拆开并给出估算题界；把编号小题
 *    整行里的空格拆成碎题时，再按同一行的题界并回一道题；
 * 4. 超时或用户取消后不再发起第二次云端请求，避免等待翻倍。
 */
export async function captureProblemCandidates(
  source: CaptureSource,
  supplementaryText?: string,
  captureOptions: CaptureOptions = {},
): Promise<CaptureCandidateBatch> {
  const allowManualFallback = captureOptions.allowManualFallback ?? true;
  const scope = captureOptions.scope ?? 'incorrect-only';
  const signal = captureOptions.signal;
  const assignment = captureOptions.assignment;
  if (isAborted(signal)) {
    throw new CaptureError('cancelled', '已取消识别');
  }
  let options: CloudRequestOptions;
  try {
    options = await buildCloudRequestOptions(signal);
  } catch (error) {
    throw new CaptureError(
      'provider-not-configured',
      `${error instanceof Error ? error.message : '云端模型配置不完整'}。请到「设置 → AI 设置」配置并测试连通性；也可以改用「手动录入」。`,
    );
  }

  const asset = captureOptions.asset ?? (await pickProblemImage(source));
  // 用户可能在系统相机里停留很久，期间点了取消：不要把照片再发到云端；
  // 复用已有照片时同样先检查一次，取消后不发起云端请求。
  if (isAborted(signal)) {
    throw new CaptureError('cancelled', '已取消识别，未写入任何题目');
  }
  // 计时从照片就绪开始，上限取即将发给云端的同一份 options.timeoutMilliseconds。
  captureOptions.onImageReady?.({
    timeoutMilliseconds: options.timeoutMilliseconds,
  });

  const imageInput = {
    base64Data: asset.base64Data,
    mimeType: asset.mimeType,
    byteLength: asset.byteLength,
    width: asset.width,
    height: asset.height,
  };

  let results: ProblemCandidateResult[];
  const summary: CloudRecognitionSummary = {
    groupTitle: null,
    recognizedSubjectName: null,
    skippedSections: [],
  };
  try {
    const multiple = await cloudClient.structureMultipleProblems(
      options,
      imageInput,
      supplementaryText,
      scope,
      listSubjectNamesForPrompt(captureOptions.subjects ?? []),
    );
    results = markSuspiciousBoundingBoxes(
      mergeNumberedRowFragments(splitCombinedResults(multiple.problems, scope)),
    );
    summary.groupTitle = multiple.groupTitle;
    summary.recognizedSubjectName = multiple.subject ?? null;
    summary.skippedSections = multiple.skippedSections ?? [];
  } catch (multipleError) {
    if (isAborted(signal) || isCancelledCloudError(multipleError)) {
      throw new CaptureError('cancelled', '已取消识别，未写入任何题目');
    }
    let single: StructuredProblemResult | null = null;
    // 只在「服务确实返回了内容但格式不兼容」时重试单题提示词。
    // 超时、网络中断、401/403、用户取消都不重试：以前这里会再发一次
    // 同样 60 秒的请求，是「等待时间很久」的主要来源。
    if (isFormatOnlyCloudError(multipleError)) {
      try {
        single = await cloudClient.structureProblem(
          {
            ...options,
            timeoutMilliseconds: Math.min(options.timeoutMilliseconds, 20_000),
          },
          imageInput,
          supplementaryText,
        );
      } catch {
        single = null;
      }
    }
    if (single !== null) {
      results = [
        {
          ...single,
          sectionTitle: '',
          boundingBox: createFullPageBoundingBox(),
          boundingBoxIsEstimated: false,
          isIncorrect: null,
        },
      ];
    } else {
      const reason =
        multipleError instanceof Error
          ? multipleError.message
          : '云端识别失败';
      if (allowManualFallback) {
        return buildManualBatch(
          asset,
          `云端识别失败（${reason}）。照片已保留，可手动填写题干后入库；也可到「设置 → AI 设置」测试连通性。`,
          scope,
          assignment,
        );
      }
      throw new CaptureError('cloud-failed', reason);
    }
  }

  if (results.length === 0 && summary.skippedSections.length > 0) {
    // 整页只有听力题或抄写题：不是识别失败，告诉用户跳过了什么。
    const skippedDescription = describeSkippedSections(summary.skippedSections);
    const notice = `${skippedDescription}。本页没有其它需要录入的题目；照片已保留，确需录入时可手动框选。`;
    if (allowManualFallback) {
      return {
        ...buildManualBatch(asset, notice, scope, assignment),
        subjectId: resolveBatchSubjectId(
          summary.recognizedSubjectName,
          captureOptions,
        ),
        recognizedSubjectName: summary.recognizedSubjectName,
        skippedSections: summary.skippedSections,
      };
    }
    throw new CaptureError('cloud-failed', notice);
  }

  if (results.length === 0) {
    // 「只收错题」口径下模型明确返回空数组，说明这一页没挑出错题，不是识别失败。
    const notice =
      scope === 'incorrect-only'
        ? '这一页没有找到答错或有批改标记的题目。照片已保留，确需录入时可手动框选，或改用「整页全部」重新识别。'
        : '云端未识别出题目，照片已保留，请手动框选或填写题干。';
    if (allowManualFallback) {
      return {
        ...buildManualBatch(asset, notice, scope, assignment),
        subjectId: resolveBatchSubjectId(
          summary.recognizedSubjectName,
          captureOptions,
        ),
        recognizedSubjectName: summary.recognizedSubjectName,
        skippedSections: summary.skippedSections,
      };
    }
    throw new CaptureError('cloud-failed', notice);
  }

  return buildCloudBatch(
    asset,
    results,
    options.modelName,
    scope,
    summary,
    captureOptions,
  );
}

/**
 * 校对页「重新识别」：用同一张照片再跑一次云端识别，不打开相机 / 相册。
 * 失败时抛错而不是退回手动批次：校对页当前已编辑的内容要原样留着，
 * 由调用方把失败原因显示出来；只有成功才替换整页候选题。
 */
export async function reRecognizeCapturedImage(
  asset: CapturedImageAsset,
  captureOptions: CaptureOptions = {},
): Promise<CaptureCandidateBatch> {
  return captureProblemCandidates(asset.source, undefined, {
    ...captureOptions,
    asset,
    allowManualFallback: false,
  });
}

function insertSelectedProblem(
  candidate: EditableProblemCandidate,
  batch: CaptureCandidateBatch,
  parentProblemIdentifier: string | null,
): string {
  return insertProblem({
    stemText: candidate.stemText.trim(),
    stemLatex: candidate.stemLatex,
    answer: candidate.answer,
    analysis: candidate.analysis,
    errorCause: candidate.errorCause,
    knowledgePoints: candidate.knowledgePoints,
    difficulty: candidate.difficulty,
    source: batch.asset.source,
    modelName: batch.modelName,
    promptVersion: batch.promptVersion,
    parentProblemIdentifier,
    isGroup: candidate.isGroup,
    questionType: candidate.questionType,
    subjectId: batch.subjectId,
    studentId: batch.studentId,
    attachment: {
      sha256: batch.asset.sha256,
      mimeType: batch.asset.mimeType,
      byteLength: batch.asset.byteLength,
      sourceType: batch.asset.source,
      boundingBox:
        candidate.boundingBox === null
          ? null
          : JSON.stringify(candidate.boundingBox),
      pageIndex: null,
      // 与云端输入、校对页显示同一份像素尺寸，详情页不用再从文件猜 EXIF 方向。
      width: batch.asset.width,
      height: batch.asset.height,
    },
  });
}

/**
 * 校对完成后一次性写入：附件文件 + 大题 + 小题 + 复习排程。
 *
 * 大题先入库，拿到真实 id 后再写子题的 parent_problem_id；
 * 云端给了整页标题且有多道小题时，自动创建一个大题分组。
 */
export async function commitProblemCandidates(
  batch: CaptureCandidateBatch,
  candidates: readonly EditableProblemCandidate[],
): Promise<CommitResult> {
  const selected = candidates.filter(
    candidate => candidate.isSelected && candidate.stemText.trim().length > 0,
  );
  if (selected.length === 0) {
    throw new CaptureError('image-missing', '没有勾选任何可保存的题目');
  }

  const attachmentRelativePath = await writeAttachment(
    batch.asset.sha256,
    batch.asset.mimeType,
    batch.asset.base64Data,
  );

  const groupCandidates = selected.filter(candidate => candidate.isGroup);
  const leafCandidates = selected.filter(candidate => !candidate.isGroup);
  const groupIdentifiers = new Map<string, string>();
  const groupProblemIdentifiers: string[] = [];

  for (const groupCandidate of groupCandidates) {
    const identifier = insertSelectedProblem(groupCandidate, batch, null);
    groupIdentifiers.set(groupCandidate.localIdentifier, identifier);
    groupProblemIdentifiers.push(identifier);
  }

  let automaticGroupIdentifier: string | null = null;
  if (
    groupCandidates.length === 0 &&
    batch.groupTitle !== null &&
    leafCandidates.length >= 2
  ) {
    automaticGroupIdentifier = insertSelectedProblem(
      {
        ...createManualCandidate(createFullPageBoundingBox()),
        stemText: batch.groupTitle,
        isGroup: true,
      },
      batch,
      null,
    );
    groupProblemIdentifiers.push(automaticGroupIdentifier);
  }

  const problemIdentifiers = leafCandidates.map(candidate => {
    const explicitParent =
      candidate.parentLocalIdentifier === null
        ? null
        : (groupIdentifiers.get(candidate.parentLocalIdentifier) ?? null);
    return insertSelectedProblem(
      candidate,
      batch,
      explicitParent ?? automaticGroupIdentifier,
    );
  });

  return { problemIdentifiers, groupProblemIdentifiers, attachmentRelativePath };
}

/** 不做人工校对时的快速录入入口：整页识别结果全部入库，不允许退回手动模式。 */
export async function captureAndStoreAllProblems(
  source: CaptureSource,
  scope: CaptureScope = 'incorrect-only',
  signal?: AbortSignal,
  assignment?: DimensionAssignment,
): Promise<CommitResult> {
  const batch = await captureProblemCandidates(source, undefined, {
    allowManualFallback: false,
    scope,
    signal,
    assignment,
  });
  return commitProblemCandidates(batch, batch.candidates);
}
