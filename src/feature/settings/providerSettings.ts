import {
  getEnabledProviderConfiguration,
  getSetting,
  saveProviderConfiguration,
  setSetting,
} from '../../data/database/repository';
import { storeApiKey } from '../../data/secure_storage';
import { STRUCTURE_PROBLEM_SYSTEM_PROMPT } from '../artificial_intelligence/prompts';

export const DEFAULT_PROVIDER_IDENTIFIER = 'default-cloud-provider';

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

export function saveRepositorySettings(owner: string, repository: string): void {
  setSetting('github_repository_owner', owner.trim());
  setSetting('github_repository_name', repository.trim());
}

export function readRepositorySettings(): { owner: string; repository: string } {
  return {
    owner: getSetting('github_repository_owner') ?? '',
    repository: getSetting('github_repository_name') ?? 'error-workbench',
  };
}
