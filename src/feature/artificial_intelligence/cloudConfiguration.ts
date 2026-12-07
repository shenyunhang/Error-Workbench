import { getEnabledProviderConfiguration } from '../../data/database/repository';
import { readApiKey } from '../../data/secure_storage';
import { readCaptureTimeoutMilliseconds } from '../settings/capturePreferences';
import {
  CONNECTIVITY_TEST_TIMEOUT_MILLISECONDS,
  runConnectivityTest,
  type ConnectivityTestResult,
} from './connectivityTest';
import type { CloudRequestOptions } from './types';

export class CloudConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CloudConfigurationError';
  }
}

/** 云端调用的统一入口：配置从 SQLite 读，凭据从系统钥匙串读，凭据不落库。 */
export async function buildCloudRequestOptions(
  signal?: AbortSignal,
  timeoutMilliseconds?: number,
): Promise<CloudRequestOptions> {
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
    timeoutMilliseconds:
      timeoutMilliseconds ?? readCaptureTimeoutMilliseconds(),
    signal,
  };
}

export type CloudConfigurationIssue =
  | 'provider-missing'
  | 'base-url-invalid'
  | 'model-name-missing'
  | 'credential-missing'
  | 'storage-unavailable'
  | null;

export interface CloudConfigurationStatus {
  isReady: boolean;
  issue: CloudConfigurationIssue;
  message: string;
  modelName: string | null;
  baseUrl: string | null;
  hasCredential: boolean;
}

function readyStatus(
  modelName: string,
  baseUrl: string,
): CloudConfigurationStatus {
  return {
    isReady: true,
    issue: null,
    message: `云端模型已就绪：${modelName}`,
    modelName,
    baseUrl,
    hasCredential: true,
  };
}

/**
 * 打开相机之前用的只读检查。不弹权限框、不访问网络、不写任何数据，
 * 任何原生异常都转成可读的状态，绝不让首屏或录入入口抛未捕获异常。
 */
export async function inspectCloudConfiguration(): Promise<CloudConfigurationStatus> {
  try {
    const configuration = getEnabledProviderConfiguration();
    if (configuration === null) {
      return {
        isReady: false,
        issue: 'provider-missing',
        message: '尚未配置云端模型：请到「设置 → AI 设置」填写服务地址、模型名称与 API Key',
        modelName: null,
        baseUrl: null,
        hasCredential: false,
      };
    }
    const baseUrl = configuration.baseUrl.trim();
    const modelName = configuration.modelName.trim();
    if (baseUrl.length === 0 || !/^https:\/\//.test(baseUrl)) {
      return {
        isReady: false,
        issue: 'base-url-invalid',
        message: '服务地址为空或不是 HTTPS：请到「设置 → AI 设置」修正',
        modelName,
        baseUrl,
        hasCredential: false,
      };
    }
    if (modelName.length === 0) {
      return {
        isReady: false,
        issue: 'model-name-missing',
        message: '模型名称为空：请到「设置 → AI 设置」填写',
        modelName: null,
        baseUrl,
        hasCredential: false,
      };
    }
    const apiKey = await readApiKey(configuration.identifier);
    if (apiKey === null || apiKey.trim().length === 0) {
      return {
        isReady: false,
        issue: 'credential-missing',
        message: '尚未保存模型 API Key：请到「设置 → AI 设置」重新填写并保存',
        modelName,
        baseUrl,
        hasCredential: false,
      };
    }
    return readyStatus(modelName, baseUrl);
  } catch (error) {
    return {
      isReady: false,
      issue: 'storage-unavailable',
      message: `读取本机配置失败：${error instanceof Error ? error.message : '未知原因'}`,
      modelName: null,
      baseUrl: null,
      hasCredential: false,
    };
  }
}

/** 设置页「测试模型连通性」的编排：配置不就绪时不产生任何网络请求。 */
export async function testConfiguredCloudModel(): Promise<ConnectivityTestResult> {
  const status = await inspectCloudConfiguration();
  if (!status.isReady) {
    return {
      isSuccess: false,
      reason: 'configuration-missing',
      message: status.message,
      httpStatus: null,
      durationMilliseconds: 0,
      requestedModelName: status.modelName ?? '',
      respondedModelName: null,
      finishReason: null,
      responsePreview: null,
      endpoint: status.baseUrl ?? '',
      testedAt: Date.now(),
    };
  }
  const options = await buildCloudRequestOptions();
  return runConnectivityTest({
    ...options,
    timeoutMilliseconds: CONNECTIVITY_TEST_TIMEOUT_MILLISECONDS,
  });
}
