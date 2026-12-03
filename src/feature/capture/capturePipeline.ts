import {
  launchCamera,
  launchImageLibrary,
} from 'react-native-image-picker';
import { createHash } from 'react-native-quick-crypto';
import { writeAttachment } from '../../data/attachment_store';
import {
  getEnabledProviderConfiguration,
  insertProblem,
} from '../../data/database/repository';
import { readApiKey } from '../../data/secure_storage';
import { cloudClient } from '../artificial_intelligence/cloudClient';
import { PROMPT_VERSION } from '../artificial_intelligence/prompts';
import type { StructuredProblemResult } from '../artificial_intelligence/types';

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

export interface CaptureResult {
  problemIdentifier: string;
  attachmentRelativePath: string;
  structuredProblem: StructuredProblemResult;
}

const IMAGE_PICKER_OPTIONS = {
  mediaType: 'photo' as const,
  quality: 0.8 as const,
  includeBase64: true,
  maxWidth: 1600,
  maxHeight: 1600,
};

export async function captureAndStoreProblem(
  source: CaptureSource,
): Promise<CaptureResult> {
  const response =
    source === 'camera'
      ? await launchCamera(IMAGE_PICKER_OPTIONS)
      : await launchImageLibrary(IMAGE_PICKER_OPTIONS);

  if (response.didCancel) {
    throw new CaptureError('cancelled', '已取消录入');
  }
  if (response.errorCode === 'permission') {
    throw new CaptureError('permission-denied', '未获得相机或相册权限');
  }
  if (response.errorCode !== undefined) {
    throw new CaptureError('image-missing', response.errorMessage ?? '取图失败');
  }

  const asset = response.assets?.[0];
  if (asset?.base64 === undefined || asset.base64.length === 0) {
    throw new CaptureError('image-missing', '没有拿到图片数据');
  }

  const providerConfiguration = getEnabledProviderConfiguration();
  if (providerConfiguration === null) {
    throw new CaptureError('provider-not-configured', '尚未配置云端模型');
  }

  const apiKey = await readApiKey(providerConfiguration.identifier);
  if (apiKey === null) {
    throw new CaptureError('credential-missing', '尚未保存模型 API Key');
  }

  const mimeType = asset.type ?? 'image/jpeg';
  let structuredProblem: StructuredProblemResult;
  try {
    structuredProblem = await cloudClient.structureProblem(
      {
        baseUrl: providerConfiguration.baseUrl,
        modelName: providerConfiguration.modelName,
        apiKey,
        temperature: providerConfiguration.temperature,
        timeoutMilliseconds: 60_000,
      },
      {
        base64Data: asset.base64,
        mimeType,
        byteLength: asset.fileSize ?? 0,
      },
    );
  } catch (error) {
    throw new CaptureError(
      'cloud-failed',
      error instanceof Error ? error.message : '云端识别失败',
    );
  }

  const hash = createHash('sha256');
  hash.update(asset.base64, 'base64');
  const sha256 = hash.digest('hex');
  const attachmentRelativePath = await writeAttachment(
    sha256,
    mimeType,
    asset.base64,
  );

  const problemIdentifier = insertProblem({
    stemText: structuredProblem.stemText,
    stemLatex: structuredProblem.stemLatex,
    answer: structuredProblem.answer,
    analysis: structuredProblem.analysis,
    errorCause: structuredProblem.errorCause,
    knowledgePoints: structuredProblem.knowledgePoints,
    difficulty: structuredProblem.difficulty,
    source: mimeType,
    modelName: providerConfiguration.modelName,
    promptVersion: PROMPT_VERSION,
  });

  return { problemIdentifier, attachmentRelativePath, structuredProblem };
}
