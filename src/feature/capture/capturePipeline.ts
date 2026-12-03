import {
  launchCamera,
  launchImageLibrary,
} from 'react-native-image-picker';
import { createHash, randomUUIDv7 } from 'react-native-quick-crypto';
import { writeAttachment } from '../../data/attachment_store';
import { insertProblem } from '../../data/database/repository';
import { buildPermissionGuidance } from '../../platform/permissions';
import { buildCloudRequestOptions } from '../artificial_intelligence/cloudConfiguration';
import { cloudClient } from '../artificial_intelligence/cloudClient';
import { PROMPT_VERSION } from '../artificial_intelligence/prompts';
import type {
  CloudRequestOptions,
  NormalizedBoundingBox,
  ProblemCandidateResult,
  StructuredProblemResult,
} from '../artificial_intelligence/types';

export type CaptureSource = 'camera' | 'library';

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
}

export interface CaptureCandidateBatch {
  asset: CapturedImageAsset;
  candidates: EditableProblemCandidate[];
  modelName: string;
  promptVersion: string;
}

export interface CommitResult {
  problemIdentifiers: string[];
  attachmentRelativePath: string;
}

const IMAGE_PICKER_OPTIONS = {
  mediaType: 'photo' as const,
  quality: 0.8 as const,
  includeBase64: true,
  maxWidth: 1600,
  maxHeight: 1600,
};

function createEditableCandidate(
  result: ProblemCandidateResult,
): EditableProblemCandidate {
  return {
    localIdentifier: randomUUIDv7(),
    boundingBox: result.boundingBox,
    stemText: result.stemText,
    stemLatex: result.stemLatex,
    answer: result.answer,
    analysis: result.analysis,
    knowledgePoints: result.knowledgePoints,
    difficulty: result.difficulty,
    errorCause: result.errorCause,
    isSelected: result.stemText.trim().length > 0,
    isManuallyAdded: false,
  };
}

/** 整页图片的默认框：模型没给题界时至少保留一个可编辑的候选。 */
export function createFullPageBoundingBox(): NormalizedBoundingBox {
  return { x: 0, y: 0, width: 1, height: 1 };
}

export function createManualCandidate(
  boundingBox: NormalizedBoundingBox,
): EditableProblemCandidate {
  return {
    localIdentifier: randomUUIDv7(),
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
  };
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
  };
}

/**
 * 拍照/相册 → 云端多模态模型分割并结构化，返回「可编辑候选」而不是直接入库。
 * 人工校对、框选增删、勾选要保存的题目都在界面上完成，只有 commit 才落库。
 */
export async function captureProblemCandidates(
  source: CaptureSource,
  supplementaryText?: string,
): Promise<CaptureCandidateBatch> {
  const asset = await pickProblemImage(source);
  let options: CloudRequestOptions;
  try {
    options = await buildCloudRequestOptions();
  } catch (error) {
    throw new CaptureError(
      'provider-not-configured',
      error instanceof Error ? error.message : '云端模型配置不完整',
    );
  }

  const imageInput = {
    base64Data: asset.base64Data,
    mimeType: asset.mimeType,
    byteLength: asset.byteLength,
  };

  let results: ProblemCandidateResult[];
  try {
    const multiple = await cloudClient.structureMultipleProblems(
      options,
      imageInput,
      supplementaryText,
    );
    results = multiple.problems;
  } catch (multipleError) {
    // 部分兼容层不支持数组输出，退回单题提示词，保证录入链路不中断。
    try {
      const single: StructuredProblemResult =
        await cloudClient.structureProblem(
          options,
          imageInput,
          supplementaryText,
        );
      results = [
        { ...single, boundingBox: createFullPageBoundingBox() },
      ];
    } catch {
      throw new CaptureError(
        'cloud-failed',
        multipleError instanceof Error
          ? multipleError.message
          : '云端识别失败',
      );
    }
  }

  if (results.length === 0) {
    throw new CaptureError('cloud-failed', '云端未识别出任何题目');
  }

  return {
    asset,
    candidates: results.map(createEditableCandidate),
    modelName: options.modelName,
    promptVersion: PROMPT_VERSION,
  };
}

/** 校对完成后一次性写入：附件文件 + 题目 + 解析 + 复习排程在同一批事务里完成。 */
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

  const problemIdentifiers = selected.map(candidate =>
    insertProblem({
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
      },
    }),
  );

  return { problemIdentifiers, attachmentRelativePath };
}

/** 不做人工校对时的快速录入入口：整页识别结果全部入库。 */
export async function captureAndStoreAllProblems(
  source: CaptureSource,
): Promise<CommitResult> {
  const batch = await captureProblemCandidates(source);
  return commitProblemCandidates(batch, batch.candidates);
}
