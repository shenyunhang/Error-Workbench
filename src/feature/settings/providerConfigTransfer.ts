/**
 * 大模型配置剪贴板交换格式。本文件不 import 任何原生模块，可在纯逻辑测试中直接使用。
 *
 * 导出内容包含 API Key 明文：剪贴板是系统级共享区域，复制到其它应用即可读走，
 * 因此界面必须明确提示用户，且导入前要严格校验格式，避免把任意文本写进配置。
 */

export const PROVIDER_CONFIGURATION_TRANSFER_FORMAT =
  'error-workbench-provider-configuration';
export const PROVIDER_CONFIGURATION_TRANSFER_VERSION = 1;

export interface ProviderConfigurationTransfer {
  baseUrl: string;
  modelName: string;
  temperature: number;
  promptTemplate: string;
  apiKey: string;
}

export class ProviderConfigurationTransferError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProviderConfigurationTransferError';
  }
}

interface SerializedTransfer {
  format: string;
  version: number;
  provider: ProviderConfigurationTransfer;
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
  const payload: SerializedTransfer = {
    format: PROVIDER_CONFIGURATION_TRANSFER_FORMAT,
    version: PROVIDER_CONFIGURATION_TRANSFER_VERSION,
    provider: {
      baseUrl: input.baseUrl.trim(),
      modelName: input.modelName.trim(),
      temperature: Number(input.temperature),
      promptTemplate: input.promptTemplate,
      apiKey: input.apiKey,
    },
  };
  return JSON.stringify(payload, null, 2);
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

  if (payload === null || typeof payload !== 'object') {
    throw new ProviderConfigurationTransferError('配置内容不是一个对象');
  }
  const candidate = payload as Record<string, unknown>;
  if (candidate.format !== PROVIDER_CONFIGURATION_TRANSFER_FORMAT) {
    throw new ProviderConfigurationTransferError(
      '剪贴板内容不是本应用导出的大模型配置',
    );
  }
  if (candidate.version !== PROVIDER_CONFIGURATION_TRANSFER_VERSION) {
    throw new ProviderConfigurationTransferError(
      `配置格式版本不兼容（剪贴板 ${String(candidate.version)}，本应用 ${PROVIDER_CONFIGURATION_TRANSFER_VERSION}）`,
    );
  }
  if (
    candidate.provider === null ||
    typeof candidate.provider !== 'object'
  ) {
    throw new ProviderConfigurationTransferError('缺少 provider 配置');
  }

  const provider = candidate.provider as Record<string, unknown>;
  const baseUrl = requireText(provider.baseUrl, '服务地址').trim();
  const modelName = requireText(provider.modelName, '模型名称').trim();
  const promptTemplate = requireText(provider.promptTemplate, '系统提示词');
  const apiKey = requireText(provider.apiKey, 'API Key');
  const temperature = Number(provider.temperature);

  if (!/^https:\/\//.test(baseUrl)) {
    throw new ProviderConfigurationTransferError('服务地址必须使用 HTTPS');
  }
  if (modelName.length === 0) {
    throw new ProviderConfigurationTransferError('模型名称不能为空');
  }
  if (!Number.isFinite(temperature) || temperature < 0 || temperature > 2) {
    throw new ProviderConfigurationTransferError('温度必须在 0 到 2 之间');
  }

  return { baseUrl, modelName, temperature, promptTemplate, apiKey };
}
