import {
  getEnabledProviderConfiguration,
  getSetting,
  saveProviderConfiguration,
  setSetting,
} from '../../data/database/repository';
import { readApiKey, storeApiKey } from '../../data/secure_storage';
import { STRUCTURE_PROBLEM_SYSTEM_PROMPT } from '../artificial_intelligence/prompts';
import {
  parseProviderConfiguration,
  serializeProviderConfiguration,
  type ProviderConfigurationTransfer,
} from './providerConfigTransfer';

export const DEFAULT_PROVIDER_IDENTIFIER = 'default-cloud-provider';
export const DEFAULT_GITHUB_OWNER = 'shenyunhang';
/** 仓库已改名为 Error-Workbench；用规范大小写可避免 API 请求走 301 重定向。 */
export const DEFAULT_GITHUB_REPOSITORY = 'Error-Workbench';

export interface ProviderSettingsInput {
  baseUrl: string;
  modelName: string;
  apiKey: string;
}

export class ProviderSettingsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProviderSettingsError';
  }
}

export async function saveCloudProviderSettings(
  input: ProviderSettingsInput,
): Promise<void> {
  const baseUrl = input.baseUrl.trim();
  const modelName = input.modelName.trim();
  if (baseUrl.length === 0 || modelName.length === 0) {
    throw new ProviderSettingsError('服务地址与模型名称不能为空');
  }
  if (!/^https:\/\//.test(baseUrl)) {
    throw new ProviderSettingsError('服务地址必须使用 HTTPS');
  }

  const identifier =
    getEnabledProviderConfiguration()?.identifier ??
    DEFAULT_PROVIDER_IDENTIFIER;

  saveProviderConfiguration({
    identifier,
    providerName: 'OpenAI-compatible',
    baseUrl,
    modelName,
    temperature: 0.2,
    promptTemplate: STRUCTURE_PROBLEM_SYSTEM_PROMPT,
    isEnabled: true,
  });

  if (input.apiKey.trim().length > 0) {
    await storeApiKey(identifier, input.apiKey.trim());
  }
}

/** 读取当前生效的完整配置（含钥匙串里的 API Key 明文），用于剪贴板导出。 */
export async function readProviderConfigurationTransfer(): Promise<string> {
  const provider = getEnabledProviderConfiguration();
  const identifier = provider?.identifier ?? DEFAULT_PROVIDER_IDENTIFIER;
  let apiKey = '';
  try {
    apiKey = (await readApiKey(identifier)) ?? '';
  } catch {
    apiKey = '';
  }
  const transfer: ProviderConfigurationTransfer = {
    baseUrl: provider?.baseUrl ?? '',
    modelName: provider?.modelName ?? '',
    temperature: provider?.temperature ?? 0.2,
    promptTemplate:
      provider?.promptTemplate ?? STRUCTURE_PROBLEM_SYSTEM_PROMPT,
    apiKey,
  };
  return serializeProviderConfiguration(transfer);
}

/** 校验剪贴板文本后落库；API Key 为空时不覆盖已有凭据。 */
export async function applyProviderConfigurationTransfer(
  text: string,
): Promise<ProviderConfigurationTransfer> {
  const transfer = parseProviderConfiguration(text);
  const identifier =
    getEnabledProviderConfiguration()?.identifier ??
    DEFAULT_PROVIDER_IDENTIFIER;
  saveProviderConfiguration({
    identifier,
    providerName: 'OpenAI-compatible',
    baseUrl: transfer.baseUrl,
    modelName: transfer.modelName,
    temperature: transfer.temperature,
    promptTemplate: transfer.promptTemplate,
    isEnabled: true,
  });
  if (transfer.apiKey.trim().length > 0) {
    await storeApiKey(identifier, transfer.apiKey.trim());
  }
  return transfer;
}

export function saveRepositorySettings(owner: string, repository: string): void {
  setSetting('github_repository_owner', owner.trim());
  setSetting('github_repository_name', repository.trim());
}

export function readRepositorySettings(): { owner: string; repository: string } {
  return {
    owner:
      getSetting('github_repository_owner') ?? DEFAULT_GITHUB_OWNER,
    repository:
      getSetting('github_repository_name') ?? DEFAULT_GITHUB_REPOSITORY,
  };
}

/** 首个版本开箱即可检查更新：仓库默认值指向本项目，versionCode 从原生模块读取。 */
export async function readReleaseCheckConfiguration(): Promise<{
  owner: string;
  repository: string;
  currentVersionCode: number;
  cachedEtag: string | undefined;
}> {
  const { owner, repository } = readRepositorySettings();
  const storedVersionCode = Number(getSetting('current_version_code') ?? '0');
  return {
    owner,
    repository,
    currentVersionCode: storedVersionCode > 0 ? storedVersionCode : 1,
    cachedEtag: getSetting('release_etag') ?? undefined,
  };
}
