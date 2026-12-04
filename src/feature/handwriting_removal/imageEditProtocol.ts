import type { NormalizedBoundingBox } from '../artificial_intelligence/types';

/**
 * 去手写（实验）：把一道题的原图交给 OpenAI 兼容的 images/edits 接口，
 * 让模型擦掉手写作答与批改痕迹，得到一张可重新作答的空白题图。
 * 本文件只放纯逻辑，便于单测；网络与文件读写在 handwritingRemoval.ts。
 */

export const HANDWRITING_REMOVAL_PROMPT = [
  '这是一道试卷或练习册上的题目照片。',
  '请去掉所有手写内容：学生的作答、草稿、涂改、圈画，以及老师的红笔批改、对错号和分数。',
  '保留全部印刷内容：题号、题干、选项、图形、表格与印刷线条，位置、字体和大小都不要改。',
  '原来写过字的空白处恢复成干净的纸面底色，不要补写任何答案，也不要添加新内容。',
  '输出与原图构图一致的清晰图片。',
].join('');

/** 设置项：模型名称为空表示未启用；服务地址与 API Key 为空时沿用识别用的云端模型配置。 */
export const IMAGE_EDIT_SETTING_KEYS = {
  baseUrl: 'image_edit_base_url',
  modelName: 'image_edit_model_name',
} as const;

/**
 * 单独填写的图像编辑 API Key 存在系统钥匙串里的这个标识下；
 * 与大模型凭据一样，会随局域网同步加密发送给已配对设备。
 */
export const IMAGE_EDIT_CREDENTIAL_IDENTIFIER = 'image-edit-provider';

/** 图像编辑通常比文字识别慢得多，单独给 3 分钟。 */
export const IMAGE_EDIT_TIMEOUT_MILLISECONDS = 180_000;

/** 上传前把裁剪结果缩到长边不超过这个像素数，控制上传体积与费用。 */
export const IMAGE_EDIT_MAXIMUM_LONG_SIDE = 1536;

/** 题界四周各外扩的比例，避免把贴边的题号或选项裁掉。 */
export const IMAGE_EDIT_CROP_MARGIN = 0.02;

export interface ImageEditSettings {
  baseUrl: string;
  modelName: string;
  apiKey: string;
}

export interface FallbackProvider {
  baseUrl: string;
  apiKey: string;
}

export interface ResolvedImageEditConfiguration {
  endpoint: string;
  modelName: string;
  apiKey: string;
  /** true 表示服务地址或 API Key 沿用了识别用的云端模型配置。 */
  usesRecognitionProvider: boolean;
}

export type ImageEditConfigurationResult =
  | { isReady: true; configuration: ResolvedImageEditConfiguration }
  | { isReady: false; message: string };

/** 把 /v1、/v1/ 或完整 images/edits 地址统一成 images/edits 端点。 */
export function buildImageEditEndpoint(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (trimmed.endsWith('/images/edits')) {
    return trimmed;
  }
  // 用户可能直接粘了识别用的 chat/completions 地址，去掉后缀再拼。
  const withoutChat = trimmed.replace(/\/chat\/completions$/, '');
  return `${withoutChat}/images/edits`;
}

export function resolveImageEditConfiguration(
  settings: ImageEditSettings,
  fallback: FallbackProvider | null,
): ImageEditConfigurationResult {
  const modelName = settings.modelName.trim();
  if (modelName.length === 0) {
    return {
      isReady: false,
      message: '尚未配置图像编辑模型：请到「设置 → 去手写（实验）」填写模型名称',
    };
  }
  const ownBaseUrl = settings.baseUrl.trim();
  const ownApiKey = settings.apiKey.trim();
  const baseUrl = ownBaseUrl.length > 0 ? ownBaseUrl : fallback?.baseUrl.trim() ?? '';
  const apiKey = ownApiKey.length > 0 ? ownApiKey : fallback?.apiKey.trim() ?? '';
  if (baseUrl.length === 0) {
    return {
      isReady: false,
      message: '图像编辑服务地址为空，且没有可沿用的云端模型配置',
    };
  }
  if (!/^https:\/\//.test(baseUrl)) {
    return { isReady: false, message: '图像编辑服务地址必须使用 HTTPS' };
  }
  if (apiKey.length === 0) {
    return {
      isReady: false,
      message: '图像编辑 API Key 为空，且没有可沿用的云端模型凭据',
    };
  }
  return {
    isReady: true,
    configuration: {
      endpoint: buildImageEditEndpoint(baseUrl),
      modelName,
      apiKey,
      usesRecognitionProvider: ownBaseUrl.length === 0 || ownApiKey.length === 0,
    },
  };
}

export type ImageEditOutput =
  | { kind: 'base64'; base64Data: string }
  | { kind: 'url'; url: string };

export class ImageEditResponseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImageEditResponseError';
  }
}

function readErrorMessage(payload: Record<string, unknown>): string | null {
  const error = payload.error;
  if (typeof error === 'string' && error.length > 0) {
    return error;
  }
  if (error !== null && typeof error === 'object') {
    const message = (error as Record<string, unknown>).message;
    if (typeof message === 'string' && message.length > 0) {
      return message;
    }
  }
  return null;
}

/** 兼容 b64_json 与 url 两种返回；都没有时抛出可读错误。 */
export function parseImageEditResponse(payload: unknown): ImageEditOutput {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new ImageEditResponseError('图像编辑接口返回的不是 JSON 对象');
  }
  const record = payload as Record<string, unknown>;
  const errorMessage = readErrorMessage(record);
  if (errorMessage !== null) {
    throw new ImageEditResponseError(`图像编辑接口返回错误：${errorMessage}`);
  }
  const first = Array.isArray(record.data) ? record.data[0] : undefined;
  if (first === null || typeof first !== 'object') {
    throw new ImageEditResponseError('图像编辑接口没有返回图片（缺少 data[0]）');
  }
  const entry = first as Record<string, unknown>;
  if (typeof entry.b64_json === 'string' && entry.b64_json.length > 0) {
    return { kind: 'base64', base64Data: stripDataUrlPrefix(entry.b64_json) };
  }
  if (typeof entry.url === 'string' && /^https?:\/\//.test(entry.url)) {
    return { kind: 'url', url: entry.url };
  }
  if (typeof entry.url === 'string' && entry.url.startsWith('data:')) {
    return { kind: 'base64', base64Data: stripDataUrlPrefix(entry.url) };
  }
  throw new ImageEditResponseError('图像编辑接口返回的 data[0] 既没有 b64_json 也没有 url');
}

function stripDataUrlPrefix(value: string): string {
  const commaIndex = value.indexOf(',');
  return value.startsWith('data:') && commaIndex !== -1
    ? value.slice(commaIndex + 1)
    : value;
}

/** 按文件头魔数判断图片类型，识别不了时按 PNG 处理（gpt-image 系列默认输出 PNG）。 */
export function detectImageMimeType(base64Data: string): string {
  if (base64Data.startsWith('/9j/')) {
    return 'image/jpeg';
  }
  if (base64Data.startsWith('iVBOR')) {
    return 'image/png';
  }
  if (base64Data.startsWith('UklGR')) {
    return 'image/webp';
  }
  return 'image/png';
}

/** 由 base64 长度推出原始字节数，扣掉末尾的 = 填充。 */
export function computeBase64ByteLength(base64Data: string): number {
  const length = base64Data.length;
  if (length === 0) {
    return 0;
  }
  const padding = base64Data.endsWith('==') ? 2 : base64Data.endsWith('=') ? 1 : 0;
  return Math.floor((length * 3) / 4) - padding;
}

/** HTTP 失败时尽量把服务端的错误说明带给用户，取不到就只报状态码。 */
export function describeImageEditHttpFailure(status: number, body: unknown): string {
  const detail =
    body !== null && typeof body === 'object' && !Array.isArray(body)
      ? readErrorMessage(body as Record<string, unknown>)
      : null;
  const hint =
    status === 401 || status === 403
      ? '（API Key 无效或没有图像编辑权限）'
      : status === 404
        ? '（服务地址不支持 images/edits，或模型名称不存在）'
        : '';
  return detail === null
    ? `图像编辑接口返回 HTTP ${status}${hint}`
    : `图像编辑接口返回 HTTP ${status}${hint}：${detail}`;
}

/** 题界外扩一圈并裁到 [0,1]；没有题界时返回整张图。 */
export function expandCropRegion(
  boundingBox: NormalizedBoundingBox | null,
  margin: number = IMAGE_EDIT_CROP_MARGIN,
): NormalizedBoundingBox {
  if (boundingBox === null) {
    return { x: 0, y: 0, width: 1, height: 1 };
  }
  const left = Math.max(0, boundingBox.x - margin);
  const top = Math.max(0, boundingBox.y - margin);
  const right = Math.min(1, boundingBox.x + boundingBox.width + margin);
  const bottom = Math.min(1, boundingBox.y + boundingBox.height + margin);
  if (right - left <= 0 || bottom - top <= 0) {
    return { x: 0, y: 0, width: 1, height: 1 };
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}
