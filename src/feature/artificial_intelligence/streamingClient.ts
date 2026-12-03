import type { CloudRequestOptions } from './types';
import {
  buildStreamingChatRequestBody,
  describeStreamingHttpError,
  extractStreamingDelta,
  normalizeStreamingChatUrl,
  parseServerSentEventBuffer,
  type ChatCompletionMessage,
} from './streamingChat';

/**
 * React Native 的真实流式请求。
 *
 * RN 的 fetch 底层是 XMLHttpRequest，不暴露 ReadableStream；但 RN 的
 * XMLHttpRequest 在设置了 onreadystatechange 后会启用
 * didReceiveNetworkIncrementalData，readyState === 3 时 responseText
 * 会持续累加。因此这里用 XHR 读增量文本，再交给纯逻辑层切 SSE 事件。
 *
 * 若服务端忽略 stream:true 直接返回完整 JSON，onload 会降级为一次性结果。
 */

export interface StreamingChatResult {
  content: string;
  /** true 表示确实收到过分块，false 表示降级为一次性返回。 */
  isStreaming: boolean;
}

export interface StreamingChatSession {
  promise: Promise<StreamingChatResult>;
  abort: () => void;
}

export interface StreamingXmlHttpRequest {
  readyState: number;
  responseText: string;
  status: number;
  timeout: number;
  open: (method: string, url: string) => void;
  setRequestHeader: (name: string, value: string) => void;
  send: (body: string) => void;
  abort: () => void;
  onreadystatechange: (() => void) | null;
  onload: (() => void) | null;
  onerror: (() => void) | null;
  ontimeout: (() => void) | null;
  onabort: (() => void) | null;
}

export interface StreamingClientDependencies {
  createXmlHttpRequest?: () => StreamingXmlHttpRequest;
}

function createDefaultXmlHttpRequest(): StreamingXmlHttpRequest {
  const factory = (
    globalThis as unknown as {
      XMLHttpRequest: new () => StreamingXmlHttpRequest;
    }
  ).XMLHttpRequest;
  return new factory();
}

function readResponseText(request: StreamingXmlHttpRequest): string {
  return typeof request.responseText === 'string' ? request.responseText : '';
}

export function startStreamingChatCompletion(
  options: CloudRequestOptions,
  messages: readonly ChatCompletionMessage[],
  onDelta: (accumulatedText: string, delta: string) => void,
  dependencies: StreamingClientDependencies = {},
): StreamingChatSession {
  const request =
    (dependencies.createXmlHttpRequest ?? createDefaultXmlHttpRequest)();
  const endpoint = normalizeStreamingChatUrl(options.baseUrl);
  const body = buildStreamingChatRequestBody(options, messages);

  let accumulatedText = '';
  let unconsumedText = '';
  let consumedLength = 0;
  let receivedIncrementalDelta = false;
  let isSettled = false;

  let resolvePromise: (result: StreamingChatResult) => void = () => undefined;
  let rejectPromise: (error: Error) => void = () => undefined;

  const promise = new Promise<StreamingChatResult>((resolve, reject) => {
    resolvePromise = resolve;
    rejectPromise = reject;
  });

  const settle = (error?: Error): void => {
    if (isSettled) {
      return;
    }
    isSettled = true;
    if (error !== undefined) {
      rejectPromise(error);
      return;
    }
    resolvePromise({
      content: accumulatedText,
      isStreaming: receivedIncrementalDelta,
    });
  };

  const consumeIncrementalText = (rawText: string): void => {
    unconsumedText += rawText;
    const parsed = parseServerSentEventBuffer(unconsumedText);
    unconsumedText = parsed.remainder;
    for (const event of parsed.events) {
      if (event.isDone) {
        continue;
      }
      const delta = extractStreamingDelta(event.data);
      if (delta.length === 0) {
        continue;
      }
      receivedIncrementalDelta = true;
      accumulatedText += delta;
      onDelta(accumulatedText, delta);
    }
  };

  request.onreadystatechange = () => {
    if (request.readyState !== 3 && request.readyState !== 4) {
      return;
    }
    const responseText = readResponseText(request);
    const addedText = responseText.slice(consumedLength);
    consumedLength = responseText.length;
    if (addedText.length > 0) {
      consumeIncrementalText(addedText);
    }
  };

  request.onload = () => {
    const responseText = readResponseText(request);
    // 结尾没有空行的最后一个 SSE 事件：补上空行后走同一套事件解析，
    // 不能直接把 `data: {...}` 原文喂给 JSON 解析器。
    if (unconsumedText.trim().length > 0) {
      const trailing = parseServerSentEventBuffer(`${unconsumedText}\n\n`);
      for (const event of trailing.events) {
        if (event.isDone) {
          continue;
        }
        const delta = extractStreamingDelta(event.data);
        if (delta.length === 0) {
          continue;
        }
        receivedIncrementalDelta = true;
        accumulatedText += delta;
        onDelta(accumulatedText, delta);
      }
      unconsumedText = '';
    }
    // 服务端忽略 stream:true 直接返回完整 JSON 时降级为一次性结果。
    if (!receivedIncrementalDelta && accumulatedText.length === 0) {
      const fullText = extractStreamingDelta(responseText);
      if (fullText.length > 0) {
        accumulatedText = fullText;
        onDelta(accumulatedText, fullText);
      }
    }
    if (request.status >= 400) {
      settle(
        new Error(
          describeStreamingHttpError(request.status, request.responseText),
        ),
      );
      return;
    }
    if (accumulatedText.length === 0) {
      settle(new Error('云端返回内容为空，请检查模型是否支持流式输出'));
      return;
    }
    settle();
  };

  request.onerror = () => settle(new Error('流式请求失败，请检查网络与服务地址'));
  request.ontimeout = () => settle(new Error('流式请求超时，请稍后重试'));
  request.onabort = () => settle(new Error('已停止生成'));

  request.open('POST', endpoint);
  request.setRequestHeader('Content-Type', 'application/json');
  request.setRequestHeader('Authorization', `Bearer ${options.apiKey}`);
  request.timeout = Math.max(5_000, options.timeoutMilliseconds);
  request.send(body);

  return {
    promise,
    abort: () => request.abort(),
  };
}
