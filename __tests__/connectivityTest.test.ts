import {
  CONNECTIVITY_TEST_EMPTY_VISIBLE_TEXT_NOTE,
  CONNECTIVITY_TEST_MAXIMUM_TOKENS,
  CONNECTIVITY_TEST_SYSTEM_PROMPT,
  buildConnectivityRequestBody,
  classifyHttpFailure,
  describeConnectivityResult,
  extractConnectivityText,
  normalizeChatCompletionsUrl,
  runConnectivityTest,
  type ConnectivityFailureReason,
} from '../src/feature/artificial_intelligence/connectivityTest';
import type { CloudRequestOptions } from '../src/feature/artificial_intelligence/types';

const OPTIONS: CloudRequestOptions = {
  baseUrl: 'https://api.example.com/v1',
  modelName: 'vision-model',
  apiKey: 'secret-key',
  temperature: 0.2,
  timeoutMilliseconds: 15_000,
};

interface MockResponse {
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}

function buildResponse(
  overrides: Partial<MockResponse> = {},
): MockResponse {
  return {
    ok: overrides.ok ?? true,
    status: overrides.status ?? 200,
    json:
      overrides.json ??
      (async () => ({
        model: 'vision-model-2026',
        choices: [{ message: { content: 'ok' } }],
      })),
  };
}

function buildFetch(response: MockResponse): {
  fetchImplementation: typeof fetch;
  calls: Array<{ url: string; init: RequestInit | undefined }>;
} {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const fetchImplementation = (async (
    url: string,
    init?: RequestInit,
  ): Promise<MockResponse> => {
    calls.push({ url, init });
    return response;
  }) as unknown as typeof fetch;
  return { fetchImplementation, calls };
}

describe('normalizeChatCompletionsUrl', () => {
  it('给 /v1 地址补上 chat/completions', () => {
    expect(normalizeChatCompletionsUrl('https://api.example.com/v1/')).toBe(
      'https://api.example.com/v1/chat/completions',
    );
  });

  it('不重复拼接完整地址', () => {
    expect(
      normalizeChatCompletionsUrl('https://api.example.com/v1/chat/completions'),
    ).toBe('https://api.example.com/v1/chat/completions');
  });
});

describe('buildConnectivityRequestBody', () => {
  it('不含图片与业务数据，关闭 stream，给推理留出足额 token', () => {
    const body = JSON.parse(buildConnectivityRequestBody(OPTIONS)) as Record<
      string,
      unknown
    >;
    expect(body.model).toBe('vision-model');
    expect(body.stream).toBe(false);
    expect(body.max_tokens).toBe(CONNECTIVITY_TEST_MAXIMUM_TOKENS);
    expect(CONNECTIVITY_TEST_MAXIMUM_TOKENS).toBeGreaterThan(16);
    expect(JSON.stringify(body)).not.toContain('image_url');
    expect(JSON.stringify(body)).not.toContain('data:image');
    const messages = body.messages as Array<Record<string, string>>;
    expect(messages[0].content).toBe(CONNECTIVITY_TEST_SYSTEM_PROMPT);
    expect(messages[1].content).toBe('ping');
  });

  it('不传 temperature，避免推理模型因参数不支持返回 400', () => {
    const body = JSON.parse(buildConnectivityRequestBody(OPTIONS)) as Record<
      string,
      unknown
    >;
    expect(body.temperature).toBeUndefined();
    expect('temperature' in body).toBe(false);
  });
});

describe('extractConnectivityText', () => {
  it('读取纯文本与数组 content', () => {
    expect(extractConnectivityText(' ok ')).toBe('ok');
    expect(extractConnectivityText([{ text: 'o' }, { text: 'k' }])).toBe('ok');
    expect(extractConnectivityText(undefined)).toBe('');
  });
});

describe('classifyHttpFailure', () => {
  const cases: Array<[number, ConnectivityFailureReason]> = [
    [401, 'unauthorized'],
    [403, 'forbidden'],
    [404, 'model-unavailable'],
    [429, 'rate-limited'],
    [500, 'server-error'],
    [418, 'unknown'],
  ];
  it.each(cases)('HTTP %s → %s', (status, reason) => {
    expect(classifyHttpFailure(status).reason).toBe(reason);
  });
});

describe('runConnectivityTest', () => {
  it('配置缺失时不发网络请求', async () => {
    const { fetchImplementation, calls } = buildFetch(buildResponse());
    const result = await runConnectivityTest(
      { ...OPTIONS, apiKey: '' },
      { fetchImplementation, now: () => 1000 },
    );
    expect(result.reason).toBe('configuration-missing');
    expect(result.isSuccess).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it('成功时记录耗时、HTTP 状态、返回模型与内容摘要', async () => {
    const { fetchImplementation, calls } = buildFetch(buildResponse());
    let tick = 1000;
    const result = await runConnectivityTest(OPTIONS, {
      fetchImplementation,
      now: () => {
        tick += 25;
        return tick;
      },
    });
    expect(result.isSuccess).toBe(true);
    expect(result.httpStatus).toBe(200);
    expect(result.respondedModelName).toBe('vision-model-2026');
    expect(result.responsePreview).toBe('ok');
    expect(result.durationMilliseconds).toBeGreaterThan(0);
    expect(result.endpoint).toBe('https://api.example.com/v1/chat/completions');
    expect(calls[0].url).toBe('https://api.example.com/v1/chat/completions');
    expect(calls[0].init?.headers).toMatchObject({
      Authorization: 'Bearer secret-key',
    });
    expect(describeConnectivityResult(result)).toContain('连接成功');
  });

  it.each([
    [401, 'unauthorized'],
    [403, 'forbidden'],
    [404, 'model-unavailable'],
    [429, 'rate-limited'],
    [503, 'server-error'],
  ])('HTTP %s 给出可操作的分类 %s', async (status, reason) => {
    const { fetchImplementation } = buildFetch(
      buildResponse({ ok: false, status }),
    );
    const result = await runConnectivityTest(OPTIONS, { fetchImplementation });
    expect(result.reason).toBe(reason);
    expect(result.httpStatus).toBe(status);
    expect(result.message).toContain(`HTTP ${status}`);
  });

  it('非法 JSON 归为响应格式异常', async () => {
    const { fetchImplementation } = buildFetch(
      buildResponse({ json: async () => 'not json' }),
    );
    const result = await runConnectivityTest(OPTIONS, { fetchImplementation });
    expect(result.reason).toBe('response-shape-invalid');
  });

  it('choices[0] 不是有效候选时归为响应格式异常', async () => {
    const { fetchImplementation } = buildFetch(
      buildResponse({ json: async () => ({ choices: [{}] }) }),
    );
    const result = await runConnectivityTest(OPTIONS, { fetchImplementation });
    expect(result.reason).toBe('response-shape-invalid');
    expect(result.message).toContain('chat/completions 结构');
  });

  it('响应体不是 chat/completions 结构时归为响应格式异常', async () => {
    const { fetchImplementation } = buildFetch(
      buildResponse({ json: async () => ({ status: 'ok', result: 'pong' }) }),
    );
    const result = await runConnectivityTest(OPTIONS, { fetchImplementation });
    expect(result.reason).toBe('response-shape-invalid');
  });

  it('HTTP 200 里带 error 时不算连接成功', async () => {
    const { fetchImplementation } = buildFetch(
      buildResponse({
        json: async () => ({
          error: { message: '模型配额不足', code: 429 },
        }),
      }),
    );
    const result = await runConnectivityTest(OPTIONS, { fetchImplementation });
    expect(result.isSuccess).toBe(false);
    expect(result.reason).toBe('response-shape-invalid');
    expect(result.message).toContain('模型配额不足');
  });

  it('推理模型 content 为 null、reasoning 耗尽 max_tokens 时判定连接成功', async () => {
    const { fetchImplementation } = buildFetch(
      buildResponse({
        json: async () => ({
          id: 'gen-1',
          object: 'chat.completion',
          model: 'deepseek/deepseek-v4.1-flash-1017',
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                content: null,
                reasoning: '先确认请求是否可达，再组织简短回答。',
              },
              finish_reason: 'length',
            },
          ],
          usage: { completion_tokens: 64, completion_tokens_details: { reasoning_tokens: 64 } },
        }),
      }),
    );
    const result = await runConnectivityTest(OPTIONS, { fetchImplementation });
    expect(result.isSuccess).toBe(true);
    expect(result.reason).toBeNull();
    expect(result.httpStatus).toBe(200);
    expect(result.respondedModelName).toBe(
      'deepseek/deepseek-v4.1-flash-1017',
    );
    expect(result.finishReason).toBe('length');
    expect(result.responsePreview).toContain('先确认请求是否可达');
    expect(result.message).toContain('连接成功');
    expect(result.message).toContain(CONNECTIVITY_TEST_EMPTY_VISIBLE_TEXT_NOTE);
    expect(result.message).toContain('finish_reason=length');
  });

  it('content 为 null 且完全没有文字时仍判定连接成功并说明原因', async () => {
    const { fetchImplementation } = buildFetch(
      buildResponse({
        json: async () => ({
          choices: [
            { message: { content: null }, finish_reason: 'stop' },
          ],
        }),
      }),
    );
    const result = await runConnectivityTest(OPTIONS, { fetchImplementation });
    expect(result.isSuccess).toBe(true);
    expect(result.responsePreview).toContain(
      CONNECTIVITY_TEST_EMPTY_VISIBLE_TEXT_NOTE,
    );
    expect(result.message).toContain('finish_reason=stop');
  });

  it('兼容 reasoning_content 字段与旧版 choices[0].text', async () => {
    const reasoningResponse = buildFetch(
      buildResponse({
        json: async () => ({
          choices: [
            { message: { content: '', reasoning_content: '推理摘要' } },
          ],
        }),
      }),
    );
    const reasoningResult = await runConnectivityTest(OPTIONS, {
      fetchImplementation: reasoningResponse.fetchImplementation,
    });
    expect(reasoningResult.isSuccess).toBe(true);
    expect(reasoningResult.responsePreview).toBe('推理摘要');

    const legacyResponse = buildFetch(
      buildResponse({
        json: async () => ({ choices: [{ text: 'ok' }] }),
      }),
    );
    const legacyResult = await runConnectivityTest(OPTIONS, {
      fetchImplementation: legacyResponse.fetchImplementation,
    });
    expect(legacyResult.isSuccess).toBe(true);
    expect(legacyResult.responsePreview).toBe('ok');
  });

  it('多模态数组 content 也能作为连接成功依据', async () => {
    const { fetchImplementation } = buildFetch(
      buildResponse({
        json: async () => ({
          choices: [
            {
              message: {
                content: [{ type: 'text', text: 'o' }, { type: 'text', text: 'k' }],
              },
            },
          ],
        }),
      }),
    );
    const result = await runConnectivityTest(OPTIONS, { fetchImplementation });
    expect(result.isSuccess).toBe(true);
    expect(result.responsePreview).toBe('ok');
  });

  it('网络异常归为 network-unavailable 并保留原始错误', async () => {
    const fetchImplementation = (async () => {
      throw new Error('Network request failed');
    }) as unknown as typeof fetch;
    const result = await runConnectivityTest(OPTIONS, { fetchImplementation });
    expect(result.reason).toBe('network-unavailable');
    expect(result.message).toContain('Network request failed');
  });

  it('主动取消归为 timeout', async () => {
    const fetchImplementation = (async () => {
      const error = new Error('Aborted');
      error.name = 'AbortError';
      throw error;
    }) as unknown as typeof fetch;
    const result = await runConnectivityTest(OPTIONS, { fetchImplementation });
    expect(result.reason).toBe('timeout');
  });
});
