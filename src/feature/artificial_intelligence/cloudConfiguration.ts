import { getEnabledProviderConfiguration } from '../../data/database/repository';
import { readApiKey } from '../../data/secure_storage';
import type { CloudRequestOptions } from './types';

export class CloudConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CloudConfigurationError';
  }
}

/** 云端调用的统一入口：配置从 SQLite 读，凭据从系统钥匙串读，凭据不落库。 */
export async function buildCloudRequestOptions(): Promise<CloudRequestOptions> {
  const configuration = getEnabledProviderConfiguration();
  if (configuration === null) {
    throw new CloudConfigurationError('尚未配置云端模型');
  }
  const apiKey = await readApiKey(configuration.identifier);
  if (apiKey === null) {
    throw new CloudConfigurationError('尚未保存模型 API Key');
  }
  return {
    baseUrl: configuration.baseUrl,
    modelName: configuration.modelName,
    apiKey,
    temperature: configuration.temperature,
    timeoutMilliseconds: 60_000,
  };
}
