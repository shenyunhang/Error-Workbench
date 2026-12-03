import type { CloudRequestOptions } from './types';

/**
 * 大模型连通性测试的纯逻辑层。
 *
 * 这里刻意不 import React Native、SQLite 或钥匙串：配置读取由
 * cloudConfiguration.ts 负责，本文件只做一次最小的 chat/completions 探测。
 * 探测不上传图片、不写业务数据、不产生复习记录，也不要求模型返回 JSON。
 */

export type ConnectivityFailureReason =
  | 'configuration-missing'
  | 'network-unavailable'
  | 'timeout'
  | 'unauthorized'
  | 'forbidden'
  | 'rate-limited'
  | 'model-unavailable'
  | 'server-error'
  | 'response-shape-invalid'
  | 'unknown';

export interface ConnectivityTestResult {
  isSuccess: boolean;
  reason: ConnectivityFailureReason | null;
  message: string;
  httpStatus: number | null;
  durationMilliseconds: number;
  requestedModelName: string;
  respondedModelName: string | null;
  responsePreview: string | null;
  endpoint: string;
  testedAt: number;
}

export interface ConnectivityTestDependencies {
  fetchImplementation?: typeof fetch;
  now?: () => number;
}

export const CONNECTIVITY_TEST_TIMEOUT_MILLISECONDS = 15_000;
export const CONNECTIVITY_TEST_MAXIMUM_TOKENS = 16;
export const CONNECTIVITY_TEST_SYSTEM_PROMPT =
  'You are a connectivity probe for an OpenAI-compatible API. Reply with exactly the two lowercase letters: ok';
export const CONNECTIVITY_TEST_USER_PROMPT = 'ping';

interface ProbeChatCompletionResponse {
  model?: unknown;
  choices?: Array<{
    message?: { content?: unknown };
    delta?: { content?: unknown };
  }>;
}

interface FailureInput {
  reason: ConnectivityFailureReason;
  message: string;
  options: CloudRequestOptions;
  endpoint: string;
  testedAt: number;
  durationMilliseconds: number;
  httpStatus?: number | null;
  respondedModelName?: string | null;
}

function buildFailureResult(input: FailureInput): ConnectivityTestResult {
  return {
    isSuccess: false,
    reason: input.reason,
    message: input.message,
    httpStatus: input.httpStatus ?? null,
    durationMilliseconds: input.durationMilliseconds,
    requestedModelName: input.options.modelName,
    respondedModelName: input.respondedModelName ?? null,
    responsePreview: null,
    endpoint: input.endpoint,
    testedAt: input.testedAt,
  };
}

/** 与识别链路保持同一套地址兼容规则：既接受 /v1，也接受完整 chat/completions 地址。 */
export function normalizeChatCompletionsUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  return trimmed.endsWith('/chat/completions')
    ? trimmed
    : `${trimmed}/chat/completions`;
}

export function buildConnectivityRequestBody(
  options: CloudRequestOptions,
): string {
  return JSON.stringify({
    model: options.modelName,
    temperature: 0,
    max_tokens: CONNECTIVITY_TEST_MAXIMUM_TOKENS,
    stream: false,
    messages: [
      { role: 'system', content: CONNECTIVITY_TEST_SYSTEM_PROMPT },
      { role: 'user', content: CONNECTIVITY_TEST_USER_PROMPT },
    ],
  });
}

export function classifyHttpFailure(status: number): {
  reason: ConnectivityFailureReason;
  message: string;
} {
  if (status === 401) {
    return {
      reason: 'unauthorized',
      message: 'HTTP 401：API Key 无效或已过期，请到「设置 → 云端模型」重新填写',
    };
  }
  if (status === 403) {
    return {
      reason: 'forbidden',
      message: 'HTTP 403：服务拒绝了请求，请检查账户权限、模型白名单或网络代理',
    };
  }
  if (status === 404) {
    return {
      reason: 'model-unavailable',
      message: 'HTTP 404：接口地址或模型名称不存在，请检查服务地址是否以 /v1 结尾',
    };
  }
  if (status === 429) {
    return {
      reason: 'rate-limited',
      message: 'HTTP 429：触发限流或配额不足，请稍后重试',
    };
  }
  if (status >= 500) {
    return {
      reason: 'server-error',
      message: `HTTP ${status}：云端服务暂时不可用，请稍后重试`,
    };
  }
  return {
    reason: 'unknown',
    message: `HTTP ${status}：云端服务返回异常状态`,
  };
}

/** 兼容纯文本 content 与多模态数组 content，两种都只取文字部分。 */
export function extractConnectivityText(content: unknown): string {
  if (typeof content === 'string') {
    return content.trim();
  }
  if (Array.isArray(content)) {
    return content
      .map(part => {
        if (
          part !== null &&
          typeof part === 'object' &&
          typeof (part as { text?: unknown }).text === 'string'
        ) {
          return (part as { text: string }).text;
        }
        return '';
      })
      .join('')
      .trim();
  }
  return '';
}

export function describeConnectivityResult(
  result: ConnectivityTestResult,
): string {
  const duration = `${(result.durationMilliseconds / 1000).toFixed(2)} 秒`;
  if (result.isSuccess) {
    return `连接成功 · 耗时 ${duration} · HTTP ${result.httpStatus ?? '未知'} · 模型 ${result.respondedModelName ?? result.requestedModelName}`;
  }
  return `连接失败 · ${result.reason ?? 'unknown'} · 耗时 ${duration}`;
}

/**
 * 发一次最小 chat/completions 请求，把失败原因归到可操作的类别。
 * 配置缺失不产生任何网络请求；超时用 AbortController 主动取消。
 */
export async function runConnectivityTest(
  options: CloudRequestOptions,
  dependencies: ConnectivityTestDependencies = {},
): Promise<ConnectivityTestResult> {
  const fetchImplementation = dependencies.fetchImplementation ?? fetch;
  const now = dependencies.now ?? Date.now;
  const endpoint = normalizeChatCompletionsUrl(options.baseUrl);
  const startedAt = now();

  const isConfigurationComplete =
    options.baseUrl.trim().length > 0 &&
    options.modelName.trim().length > 0 &&
    options.apiKey.trim().length > 0;

  if (!isConfigurationComplete) {
    return buildFailureResult({
      reason: 'configuration-missing',
      message: '服务地址、模型名称或 API Key 为空，请先在「设置 → 云端模型」里填好并保存',
      options,
      endpoint,
      testedAt: startedAt,
      durationMilliseconds: 0,
    });
  }

  const controller = new AbortController();
  const timeoutMilliseconds = Math.max(
    1_000,
    Math.min(options.timeoutMilliseconds, 60_000),
  );
  const timeout = setTimeout(() => controller.abort(), timeoutMilliseconds);

  try {
    const response = await fetchImplementation(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${options.apiKey}`,
      },
      body: buildConnectivityRequestBody(options),
      signal: controller.signal,
    });

    const elapsedMilliseconds = Math.max(0, now() - startedAt);
    if (!response.ok) {
      const classified = classifyHttpFailure(response.status);
      return buildFailureResult({
        reason: classified.reason,
        message: classified.message,
        options,
        endpoint,
        testedAt: startedAt,
        durationMilliseconds: elapsedMilliseconds,
        httpStatus: response.status,
      });
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      return buildFailureResult({
        reason: 'response-shape-invalid',
        message: 'HTTP 200，但返回内容不是合法 JSON；服务地址可能指向了网页而不是 API',
        options,
        endpoint,
        testedAt: startedAt,
        durationMilliseconds: elapsedMilliseconds,
        httpStatus: response.status,
      });
    }

    const parsed = payload as ProbeChatCompletionResponse;
    const firstChoice = Array.isArray(parsed.choices)
      ? parsed.choices[0]
      : undefined;
    const content =
      firstChoice?.message?.content ?? firstChoice?.delta?.content;
    const text = extractConnectivityText(content);
    if (text.length === 0) {
      return buildFailureResult({
        reason: 'response-shape-invalid',
        message: 'HTTP 200，但 choices[0] 里没有文字内容；请确认服务实现了 OpenAI 兼容格式',
        options,
        endpoint,
        testedAt: startedAt,
        durationMilliseconds: elapsedMilliseconds,
        httpStatus: response.status,
      });
    }

    return {
      isSuccess: true,
      reason: null,
      message: describeConnectivityResult({
        isSuccess: true,
        reason: null,
        message: '',
        httpStatus: response.status,
        durationMilliseconds: elapsedMilliseconds,
        requestedModelName: options.modelName,
        respondedModelName:
          typeof parsed.model === 'string' ? parsed.model : null,
        responsePreview: text.slice(0, 120),
        endpoint,
        testedAt: startedAt,
      }),
      httpStatus: response.status,
      durationMilliseconds: elapsedMilliseconds,
      requestedModelName: options.modelName,
      respondedModelName:
        typeof parsed.model === 'string' ? parsed.model : null,
      responsePreview: text.slice(0, 120),
      endpoint,
      testedAt: startedAt,
    };
  } catch (error) {
    const elapsedMilliseconds = Math.max(0, now() - startedAt);
    const isAbort =
      error instanceof Error && error.name === 'AbortError';
    const detail =
      error instanceof Error && error.message.length > 0
        ? `（${error.message}）`
        : '';
    return buildFailureResult({
      reason: isAbort ? 'timeout' : 'network-unavailable',
      message: isAbort
        ? `请求超过 ${Math.round(timeoutMilliseconds / 1000)} 秒未返回，已主动取消；请检查网络或换用更快的模型`
        : `无法连接云端服务${detail}；请检查网络、HTTPS 证书与服务地址`,
      options,
      endpoint,
      testedAt: startedAt,
      durationMilliseconds: elapsedMilliseconds,
    });
  } finally {
    clearTimeout(timeout);
  }
}
