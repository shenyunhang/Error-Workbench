import RNFS from 'react-native-fs';
import { createHash } from 'react-native-quick-crypto';
import {
  resolveAttachmentAbsolutePath,
  writeAttachment,
} from '../../data/attachment_store';
import {
  getEnabledProviderConfiguration,
  getSetting,
  saveHandwritingRemovedAttachment,
  setSetting,
} from '../../data/database/repository';
import { readApiKey, removeApiKey, storeApiKey } from '../../data/secure_storage';
import { cropImageToJpeg, isImageCropAvailable } from '../../platform/imageCrop';
import { parseNormalizedBoundingBox } from '../capture/boundingBox';
import {
  HANDWRITING_REMOVAL_PROMPT,
  IMAGE_EDIT_CREDENTIAL_IDENTIFIER,
  IMAGE_EDIT_MAXIMUM_LONG_SIDE,
  IMAGE_EDIT_SETTING_KEYS,
  IMAGE_EDIT_TIMEOUT_MILLISECONDS,
  ImageEditResponseError,
  computeBase64ByteLength,
  describeImageEditHttpFailure,
  detectImageMimeType,
  expandCropRegion,
  parseImageEditResponse,
  resolveImageEditConfiguration,
  type ImageEditConfigurationResult,
  type ImageEditSettings,
} from './imageEditProtocol';

const WORKING_DIRECTORY = `${RNFS.CachesDirectoryPath}/handwriting-removal`;

export async function readImageEditSettings(): Promise<ImageEditSettings> {
  let apiKey = '';
  try {
    apiKey = (await readApiKey(IMAGE_EDIT_CREDENTIAL_IDENTIFIER)) ?? '';
  } catch {
    apiKey = '';
  }
  return {
    baseUrl: getSetting(IMAGE_EDIT_SETTING_KEYS.baseUrl) ?? '',
    modelName: getSetting(IMAGE_EDIT_SETTING_KEYS.modelName) ?? '',
    apiKey,
  };
}

/** 服务地址与模型名称进 app_setting（随同步传播）；API Key 进钥匙串，留空则删除并沿用识别模型的凭据。 */
export async function saveImageEditSettings(settings: ImageEditSettings): Promise<void> {
  const baseUrl = settings.baseUrl.trim();
  if (baseUrl.length > 0 && !/^https:\/\//.test(baseUrl)) {
    throw new ImageEditResponseError('图像编辑服务地址必须使用 HTTPS');
  }
  setSetting(IMAGE_EDIT_SETTING_KEYS.baseUrl, baseUrl);
  setSetting(IMAGE_EDIT_SETTING_KEYS.modelName, settings.modelName.trim());
  const apiKey = settings.apiKey.trim();
  if (apiKey.length > 0) {
    await storeApiKey(IMAGE_EDIT_CREDENTIAL_IDENTIFIER, apiKey);
  } else {
    await removeApiKey(IMAGE_EDIT_CREDENTIAL_IDENTIFIER).catch(() => undefined);
  }
}

export async function inspectImageEditConfiguration(): Promise<ImageEditConfigurationResult> {
  try {
    const settings = await readImageEditSettings();
    const provider = getEnabledProviderConfiguration();
    const fallbackApiKey =
      provider === null ? null : await readApiKey(provider.identifier).catch(() => null);
    return resolveImageEditConfiguration(
      settings,
      provider === null
        ? null
        : { baseUrl: provider.baseUrl, apiKey: fallbackApiKey ?? '' },
    );
  } catch (error) {
    return {
      isReady: false,
      message: `读取去手写配置失败：${error instanceof Error ? error.message : '未知原因'}`,
    };
  }
}

export interface HandwritingRemovalSource {
  problemIdentifier: string;
  /** 原图在附件目录下的相对路径。 */
  relativePath: string;
  /** 原图上的归一化题界 JSON；整页单题时为 null。 */
  boundingBox: string | null;
}

export interface HandwritingRemovalResult {
  sha256: string;
  relativePath: string;
  durationMilliseconds: number;
}

async function prepareUploadImage(
  source: HandwritingRemovalSource,
): Promise<{ uri: string; cleanup: () => Promise<void> }> {
  const sourcePath = resolveAttachmentAbsolutePath(source.relativePath);
  if (!isImageCropAvailable()) {
    // 没有原生裁剪时直接上传整张原图，题界之外的内容也会一起处理。
    return { uri: `file://${sourcePath}`, cleanup: async () => undefined };
  }
  await RNFS.mkdir(WORKING_DIRECTORY);
  const destinationPath = `${WORKING_DIRECTORY}/${source.problemIdentifier}-${Date.now()}.jpg`;
  await cropImageToJpeg(
    sourcePath,
    expandCropRegion(parseNormalizedBoundingBox(source.boundingBox)),
    IMAGE_EDIT_MAXIMUM_LONG_SIDE,
    destinationPath,
  );
  return {
    uri: `file://${destinationPath}`,
    cleanup: async () => {
      await RNFS.unlink(destinationPath).catch(() => undefined);
    },
  };
}

async function downloadImageAsBase64(url: string): Promise<string> {
  await RNFS.mkdir(WORKING_DIRECTORY);
  const destinationPath = `${WORKING_DIRECTORY}/download-${Date.now()}`;
  try {
    const result = await RNFS.downloadFile({ fromUrl: url, toFile: destinationPath })
      .promise;
    if (result.statusCode < 200 || result.statusCode >= 300) {
      throw new ImageEditResponseError(`下载生成图片失败：HTTP ${result.statusCode}`);
    }
    return await RNFS.readFile(destinationPath, 'base64');
  } finally {
    await RNFS.unlink(destinationPath).catch(() => undefined);
  }
}

/**
 * 生成空白题图：裁出单题 → 调 images/edits → 落盘 → 以 handwriting-removed
 * 角色关联到本题。外部 signal 用于「取消」，超时 3 分钟。
 */
export async function generateBlankProblemImage(
  source: HandwritingRemovalSource,
  signal?: AbortSignal,
): Promise<HandwritingRemovalResult> {
  const status = await inspectImageEditConfiguration();
  if (!status.isReady) {
    throw new ImageEditResponseError(status.message);
  }
  const { configuration } = status;
  const startedAt = Date.now();
  const upload = await prepareUploadImage(source);
  const controller = new AbortController();
  let timedOut = false;
  let cancelled = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, IMAGE_EDIT_TIMEOUT_MILLISECONDS);
  const handleAbort = () => {
    cancelled = true;
    controller.abort();
  };
  if (signal?.aborted === true) {
    handleAbort();
  } else {
    try {
      signal?.addEventListener('abort', handleAbort, { once: true });
    } catch {
      // 运行环境不支持事件监听时退化为不可中途取消，由超时兜底。
    }
  }

  try {
    const form = new FormData();
    form.append('model', configuration.modelName);
    form.append('prompt', HANDWRITING_REMOVAL_PROMPT);
    form.append('n', '1');
    form.append('image', {
      uri: upload.uri,
      type: 'image/jpeg',
      name: 'problem.jpg',
    } as unknown as Blob);
    const response = await fetch(configuration.endpoint, {
      method: 'POST',
      headers: { Authorization: `Bearer ${configuration.apiKey}` },
      body: form,
      signal: controller.signal,
    });
    const payload: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      throw new ImageEditResponseError(
        describeImageEditHttpFailure(response.status, payload),
      );
    }
    const output = parseImageEditResponse(payload);
    const base64Data =
      output.kind === 'base64' ? output.base64Data : await downloadImageAsBase64(output.url);
    const mimeType = detectImageMimeType(base64Data);
    const hash = createHash('sha256');
    hash.update(base64Data, 'base64');
    const sha256 = hash.digest('hex');
    const relativePath = await writeAttachment(sha256, mimeType, base64Data);
    saveHandwritingRemovedAttachment(source.problemIdentifier, {
      sha256,
      mimeType,
      byteLength: computeBase64ByteLength(base64Data),
      sourceType: 'handwriting-removal',
    });
    return { sha256, relativePath, durationMilliseconds: Date.now() - startedAt };
  } catch (error) {
    if (cancelled) {
      throw new ImageEditResponseError('已取消生成空白题图');
    }
    if (timedOut) {
      throw new ImageEditResponseError(
        `生成超时（${Math.round(IMAGE_EDIT_TIMEOUT_MILLISECONDS / 1000)} 秒），可稍后重试或换用更快的模型`,
      );
    }
    if (error instanceof ImageEditResponseError) {
      throw error;
    }
    throw new ImageEditResponseError(
      error instanceof Error ? `生成空白题图失败：${error.message}` : '生成空白题图失败',
    );
  } finally {
    clearTimeout(timeout);
    try {
      signal?.removeEventListener('abort', handleAbort);
    } catch {
      // 与 addEventListener 对称。
    }
    await upload.cleanup();
  }
}
