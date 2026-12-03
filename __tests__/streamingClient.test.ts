import {
  startStreamingChatCompletion,
  type StreamingXmlHttpRequest,
} from '../src/feature/artificial_intelligence/streamingClient';
import type { CloudRequestOptions } from '../src/feature/artificial_intelligence/types';
import type { ChatCompletionMessage } from '../src/feature/artificial_intelligence/streamingChat';

const OPTIONS: CloudRequestOptions = {
  baseUrl: 'https://api.example.com/v1',
  modelName: 'chat-model',
  apiKey: 'test-key',
  temperature: 0.2,
  timeoutMilliseconds: 30_000,
};

const MESSAGES: ChatCompletionMessage[] = [
  { role: 'system', content: '你是老师' },
  { role: 'user', content: '为什么' },
];

class FakeXmlHttpRequest implements StreamingXmlHttpRequest {
  readyState = 0;
  responseText = '';
  status = 200;
  timeout = 0;
  onreadystatechange: (() => void) | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  ontimeout: (() => void) | null = null;
  onabort: (() => void) | null = null;
  headers: Record<string, string> = {};
  method = '';
  url = '';
  body = '';
  wasAborted = false;

  open = jest.fn((method: string, url: string) => {
    this.method = method;
    this.url = url;
  });
  setRequestHeader = jest.fn((name: string, value: string) => {
    this.headers[name] = value;
  });
  send = jest.fn((body: string) => {
    this.body = body;
  });
  abort = jest.fn(() => {
    this.wasAborted = true;
    this.onabort?.();
  });

  pushChunk(chunk: string): void {
    this.readyState = 3;
    this.responseText += chunk;
    this.onreadystatechange?.();
  }

  finish(): void {
    this.readyState = 4;
    this.onreadystatechange?.();
    this.onload?.();
  }
}

function sseChunk(content: string): string {
  return `data: ${JSON.stringify({
    choices: [{ delta: { content } }],
  })}\n\n`;
}

describe('startStreamingChatCompletion', () => {
  it('增量 SSE 分块逐字追加，请求体开启 stream', async () => {
    const request = new FakeXmlHttpRequest();
    const deltas: string[] = [];
    const session = startStreamingChatCompletion(
      OPTIONS,
      MESSAGES,
      accumulated => deltas.push(accumulated),
      { createXmlHttpRequest: () => request },
    );

    expect(request.url).toBe('https://api.example.com/v1/chat/completions');
    expect(request.headers.Authorization).toBe('Bearer test-key');
    expect(JSON.parse(request.body).stream).toBe(true);
    expect(request.onreadystatechange).not.toBeNull();

    request.pushChunk(sseChunk('第一步'));
    request.pushChunk(sseChunk('，第二步'));
    request.pushChunk('data: [DONE]\n\n');
    request.finish();

    const result = await session.promise;
    expect(result.isStreaming).toBe(true);
    expect(result.content).toBe('第一步，第二步');
    expect(deltas).toEqual(['第一步', '第一步，第二步']);
  });

  it('服务端忽略 stream 返回完整 JSON 时降级为一次性结果', async () => {
    const request = new FakeXmlHttpRequest();
    const session = startStreamingChatCompletion(
      OPTIONS,
      MESSAGES,
      () => undefined,
      { createXmlHttpRequest: () => request },
    );
    request.responseText = JSON.stringify({
      choices: [{ message: { content: '完整讲解' } }],
    });
    request.finish();

    const result = await session.promise;
    expect(result.isStreaming).toBe(false);
    expect(result.content).toBe('完整讲解');
  });

  it('末尾没有空行的最后一个事件也会在 onload 时补上', async () => {
    const request = new FakeXmlHttpRequest();
    const session = startStreamingChatCompletion(
      OPTIONS,
      MESSAGES,
      () => undefined,
      { createXmlHttpRequest: () => request },
    );
    request.pushChunk(sseChunk('前半'));
    request.pushChunk(
      `data: ${JSON.stringify({ choices: [{ delta: { content: '后半' } }] })}`,
    );
    request.finish();

    const result = await session.promise;
    expect(result.content).toBe('前半后半');
  });

  it('HTTP 错误与空响应都给出可读错误', async () => {
    const errorRequest = new FakeXmlHttpRequest();
    const errorSession = startStreamingChatCompletion(
      OPTIONS,
      MESSAGES,
      () => undefined,
      { createXmlHttpRequest: () => errorRequest },
    );
    errorRequest.status = 401;
    errorRequest.finish();
    await expect(errorSession.promise).rejects.toThrow('HTTP 401');

    const emptyRequest = new FakeXmlHttpRequest();
    const emptySession = startStreamingChatCompletion(
      OPTIONS,
      MESSAGES,
      () => undefined,
      { createXmlHttpRequest: () => emptyRequest },
    );
    emptyRequest.finish();
    await expect(emptySession.promise).rejects.toThrow('内容为空');
  });

  it('HTTP 400 的错误体会带进错误信息，便于定位参数不兼容', async () => {
    const request = new FakeXmlHttpRequest();
    const session = startStreamingChatCompletion(
      OPTIONS,
      MESSAGES,
      () => undefined,
      { createXmlHttpRequest: () => request },
    );
    request.status = 400;
    request.responseText =
      '{"error":{"message":"temperature is not supported for this model"}}';
    request.finish();
    await expect(session.promise).rejects.toThrow(
      'temperature is not supported for this model',
    );
  });

  it('abort 会结束 promise 并报告已停止', async () => {
    const request = new FakeXmlHttpRequest();
    const session = startStreamingChatCompletion(
      OPTIONS,
      MESSAGES,
      () => undefined,
      { createXmlHttpRequest: () => request },
    );
    request.pushChunk(sseChunk('已生成的一半'));
    session.abort();
    expect(request.wasAborted).toBe(true);
    await expect(session.promise).rejects.toThrow('已停止生成');
  });
});
