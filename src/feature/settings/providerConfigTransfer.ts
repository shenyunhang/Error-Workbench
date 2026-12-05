/**
 * 大模型配置剪贴板交换格式。本文件不 import 任何原生模块，可在纯逻辑测试中直接使用。
 *
 * 导出内容只有服务地址、模型名称与 API Key 三项，温度、系统提示词等其余配置一律不导出：
 *   { "baseUrl": "https://…", "modelName": "…", "apiKey": "…" }
 * API Key 是明文：剪贴板是系统级共享区域，复制到其它应用即可读走，
 * 因此界面必须明确提示用户，且导入前要严格校验格式，避免把任意文本写进配置。
 */

/** 0.8.2 及更早版本导出的外层格式标识；导入时仍识别，只取其中三项。 */
export const LEGACY_PROVIDER_CONFIGURATION_TRANSFER_FORMAT =
  'error-workbench-provider-configuration';

export interface ProviderConfigurationTransfer {
  baseUrl: string;
  modelName: string;
  apiKey: string;
}

export const PROVIDER_CONFIGURATION_TRANSFER_FIELDS: ReadonlyArray<
  keyof ProviderConfigurationTransfer
> = ['baseUrl', 'modelName', 'apiKey'];

export class ProviderConfigurationTransferError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProviderConfigurationTransferError';
  }
}

function requireText(value: unknown, fieldName: string): string {
  if (typeof value !== 'string') {
    throw new ProviderConfigurationTransferError(`${fieldName} 必须是文本`);
  }
  return value;
}

export function serializeProviderConfiguration(
  input: ProviderConfigurationTransfer,
): string {
  const payload: ProviderConfigurationTransfer = {
    baseUrl: input.baseUrl.trim(),
    modelName: input.modelName.trim(),
    apiKey: input.apiKey,
  };
  return JSON.stringify(payload, null, 2);
}

/** 旧格式把三项包在 provider 里；新格式三项直接在顶层。 */
function unwrapLegacyPayload(
  candidate: Record<string, unknown>,
): Record<string, unknown> {
  if (candidate.format !== LEGACY_PROVIDER_CONFIGURATION_TRANSFER_FORMAT) {
    return candidate;
  }
  if (
    candidate.provider === null ||
    typeof candidate.provider !== 'object'
  ) {
    throw new ProviderConfigurationTransferError('缺少 provider 配置');
  }
  return candidate.provider as Record<string, unknown>;
}

export function parseProviderConfiguration(
  text: string,
): ProviderConfigurationTransfer {
  if (text.trim().length === 0) {
    throw new ProviderConfigurationTransferError('剪贴板为空');
  }

  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new ProviderConfigurationTransferError(
      '剪贴板内容不是合法的配置 JSON',
    );
  }

  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new ProviderConfigurationTransferError('配置内容不是一个对象');
  }
  const provider = unwrapLegacyPayload(payload as Record<string, unknown>);
  if (!('baseUrl' in provider) && !('modelName' in provider)) {
    throw new ProviderConfigurationTransferError(
      '剪贴板内容不是大模型配置（缺少 baseUrl 与 modelName）',
    );
  }

  const baseUrl = requireText(provider.baseUrl, '服务地址').trim();
  const modelName = requireText(provider.modelName, '模型名称').trim();
  const apiKey = requireText(provider.apiKey, 'API Key');

  if (!/^https:\/\//.test(baseUrl)) {
    throw new ProviderConfigurationTransferError('服务地址必须使用 HTTPS');
  }
  if (modelName.length === 0) {
    throw new ProviderConfigurationTransferError('模型名称不能为空');
  }

  return { baseUrl, modelName, apiKey };
}
