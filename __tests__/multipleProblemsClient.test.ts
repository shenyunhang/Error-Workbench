import { CloudRequestError } from '../src/feature/artificial_intelligence/types';
import { cloudClient } from '../src/feature/artificial_intelligence/cloudClient';
import type { CloudRequestOptions } from '../src/feature/artificial_intelligence/types';

const OPTIONS: CloudRequestOptions = {
  baseUrl: 'https://api.example.com/v1',
  modelName: 'vision-model',
  apiKey: 'test-key',
  temperature: 0.2,
  timeoutMilliseconds: 5_000,
};

const IMAGE = {
  base64Data: 'AAEC',
  mimeType: 'image/jpeg',
  byteLength: 3,
};

function setFetchMock(implementation: typeof fetch): void {
  (
    globalThis as unknown as { fetch: typeof fetch }
  ).fetch = implementation;
}

function mockChatCompletion(content: string, status = 200): void {
  setFetchMock(
    jest.fn().mockResolvedValue({
      ok: status === 200,
      status,
      async json() {
        return { choices: [{ message: { content } }] };
      },
    }) as unknown as typeof fetch,
  );
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe('整页多题识别', () => {
  test('解析题目数组并归一化边界框', async () => {
    mockChatCompletion(
      JSON.stringify({
        problems: [
          {
            boundingBox: { x: -0.2, y: 0.1, width: 1.8, height: 0.3 },
            stemText: '第一题',
            stemLatex: '$x^2$',
            answer: '1',
            analysis: '第一步',
            knowledgePoints: ['极限'],
            difficulty: 3,
            errorCause: '',
          },
          {
            boundingBox: { x: 0.05, y: 0.6, width: 0.9, height: 0.2 },
            stemText: '第二题',
          },
        ],
      }),
    );

    const result = await cloudClient.structureMultipleProblems(
      OPTIONS,
      IMAGE,
    );
    expect(result.problems).toHaveLength(2);
    expect(result.problems[0].boundingBox).toEqual({
      x: 0,
      y: 0.1,
      width: 1,
      height: 0.3,
    });
    expect(result.problems[0].knowledgePoints).toEqual(['极限']);
    expect(result.problems[1].boundingBox).toEqual({
      x: 0.05,
      y: 0.6,
      width: 0.9,
      height: 0.2,
    });
    expect(result.problems[1].answer).toBe('');
  });

  test('边界框缺字段或尺寸为零时返回 null', async () => {
    mockChatCompletion(
      JSON.stringify({
        problems: [
          { stemText: 'A', boundingBox: { x: 0, y: 0 } },
          { stemText: 'B', boundingBox: { x: 0, y: 0, width: 0, height: 0 } },
          { stemText: 'C' },
        ],
      }),
    );
    const result = await cloudClient.structureMultipleProblems(OPTIONS, IMAGE);
    expect(result.problems.map(problem => problem.boundingBox)).toEqual([
      null,
      null,
      null,
    ]);
  });

  test('没有识别出题目时抛出可诊断错误', async () => {
    mockChatCompletion(JSON.stringify({ problems: [] }));
    await expect(
      cloudClient.structureMultipleProblems(OPTIONS, IMAGE),
    ).rejects.toBeInstanceOf(CloudRequestError);
  });

  test('模型返回 Markdown 代码块时仍能解析', async () => {
    mockChatCompletion(
      '```json\n{"problems":[{"stemText":"题","boundingBox":{"x":0,"y":0,"width":1,"height":1}}]}\n```',
    );
    const result = await cloudClient.structureMultipleProblems(OPTIONS, IMAGE);
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0].stemText).toBe('题');
  });

  test('请求体带图片与系统提示词，且地址规范化到 chat/completions', async () => {
    mockChatCompletion(
      JSON.stringify({ problems: [{ stemText: '题' }] }),
    );
    await cloudClient.structureMultipleProblems(OPTIONS, IMAGE, '重点看第三题');
    const fetchMock = (
      globalThis as unknown as { fetch: jest.Mock }
    ).fetch;
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.example.com/v1/chat/completions');
    const body = JSON.parse(String(init.body)) as {
      messages: Array<{ role: string; content: unknown }>;
    };
    expect(body.messages[0].role).toBe('system');
    expect(body.messages[1].content).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'image_url' }),
      ]),
    );
    expect(JSON.stringify(body.messages[1])).toContain('重点看第三题');
  });

  test('解析整页标题与逐题答错标记', async () => {
    mockChatCompletion(
      JSON.stringify({
        groupTitle: '看词语，写拼音',
        problems: [
          {
            stemText: '站立',
            boundingBox: { x: 0.1, y: 0.2, width: 0.3, height: 0.1 },
            isIncorrect: true,
          },
          {
            stemText: '上山',
            boundingBox: { x: 0.6, y: 0.2, width: 0.3, height: 0.1 },
            isIncorrect: false,
          },
        ],
      }),
    );
    const result = await cloudClient.structureMultipleProblems(OPTIONS, IMAGE);
    expect(result.groupTitle).toBe('看词语，写拼音');
    expect(result.problems.map(problem => problem.isIncorrect)).toEqual([
      true,
      false,
    ]);
    expect(
      result.problems.every(
        problem => problem.boundingBoxIsEstimated === false,
      ),
    ).toBe(true);
  });

  test('缺失的整页标题与答错标记降级为 null', async () => {
    mockChatCompletion(
      JSON.stringify({ problems: [{ stemText: '题', isIncorrect: 'unknown' }] }),
    );
    const result = await cloudClient.structureMultipleProblems(OPTIONS, IMAGE);
    expect(result.groupTitle).toBeNull();
    expect(result.problems[0].isIncorrect).toBeNull();
    expect(result.problems[0].boundingBox).toBeNull();
  });

  test.each([
    ['incorrect-only', '答对的项目不要输出'],
    ['entire-page', '不要遗漏任何格子'],
  ] as const)('把 %s 口径指令写进请求体', async (scope, expectedText) => {
    mockChatCompletion(JSON.stringify({ problems: [{ stemText: '题' }] }));
    await cloudClient.structureMultipleProblems(
      OPTIONS,
      IMAGE,
      undefined,
      scope,
    );
    const fetchMock = (
      globalThis as unknown as { fetch: jest.Mock }
    ).fetch;
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as {
      messages: Array<{ content: unknown }>;
    };
    const textPart = (
      body.messages[1].content as Array<{ type: string; text?: string }>
    ).find(part => part.type === 'text');
    expect(textPart?.text).toContain(expectedText);
  });

  test('推理模型把业务 JSON 放在 reasoning_content 时仍能解析', async () => {
    setFetchMock(
      jest.fn().mockResolvedValue({
        ok: true,
        status: 200,
        async json() {
          return {
            choices: [
              {
                message: {
                  content: null,
                  reasoning_content: JSON.stringify({
                    problems: [{ stemText: '推理字段里的题目' }],
                  }),
                },
                finish_reason: 'stop',
              },
            ],
          };
        },
      }) as unknown as typeof fetch,
    );
    const result = await cloudClient.structureMultipleProblems(OPTIONS, IMAGE);
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0].stemText).toBe('推理字段里的题目');
  });

  test('content 为空且 finish_reason=length 时给出可诊断的错误', async () => {
    setFetchMock(
      jest.fn().mockResolvedValue({
        ok: true,
        status: 200,
        async json() {
          return {
            choices: [
              { message: { content: null }, finish_reason: 'length' },
            ],
          };
        },
      }) as unknown as typeof fetch,
    );
    await expect(
      cloudClient.structureMultipleProblems(OPTIONS, IMAGE),
    ).rejects.toMatchObject({
      message: expect.stringContaining('输出 token 上限'),
    });
  });

  test('HTTP 200 里包着 error 对象时不当作成功响应解析', async () => {
    setFetchMock(
      jest.fn().mockResolvedValue({
        ok: true,
        status: 200,
        async json() {
          return { error: { message: '模型配额不足' } };
        },
      }) as unknown as typeof fetch,
    );
    await expect(
      cloudClient.structureMultipleProblems(OPTIONS, IMAGE),
    ).rejects.toMatchObject({
      message: expect.stringContaining('模型配额不足'),
    });
  });

  test('响应不是 chat/completions 结构时给出明确错误', async () => {
    setFetchMock(
      jest.fn().mockResolvedValue({
        ok: true,
        status: 200,
        async json() {
          return { result: 'ok' };
        },
      }) as unknown as typeof fetch,
    );
    await expect(
      cloudClient.structureMultipleProblems(OPTIONS, IMAGE),
    ).rejects.toMatchObject({
      message: expect.stringContaining('choices[0]'),
    });
  });

  test.each([
    ['百分比', { x: 62, y: 57, width: 26, height: 15 }, null],
    ['0 到 1000 网格', { x: 620, y: 570, width: 260, height: 150 }, null],
    [
      '像素（带原图尺寸）',
      { x: 1984, y: 1368, width: 832, height: 360 },
      { width: 3200, height: 2400 },
    ],
  ] as const)('把%s坐标换算成归一化坐标', async (_label, box, dimensions) => {
    mockChatCompletion(
      JSON.stringify({ problems: [{ stemText: '题', boundingBox: box }] }),
    );
    const image = dimensions === null ? IMAGE : { ...IMAGE, ...dimensions };
    const result = await cloudClient.structureMultipleProblems(OPTIONS, image);
    expect(result.problems[0].boundingBox?.x).toBeCloseTo(0.62, 5);
    expect(result.problems[0].boundingBox?.width).toBeCloseTo(0.26, 5);
  });

  test('无法判断的像素坐标直接丢弃，不再画到右下角', async () => {
    mockChatCompletion(
      JSON.stringify({
        problems: [
          {
            stemText: '题',
            boundingBox: { x: 1984, y: 1368, width: 832, height: 360 },
          },
        ],
      }),
    );
    const result = await cloudClient.structureMultipleProblems(OPTIONS, IMAGE);
    expect(result.problems[0].boundingBox).toBeNull();
  });

  test('取消信号让在途请求立即失败，且失败原因可诊断', async () => {
    setFetchMock(
      jest.fn(
        (_url: string, init?: RequestInit) =>
          new Promise((_resolve, reject) => {
            const signal = init?.signal;
            if (signal?.aborted === true) {
              reject(new Error('aborted'));
              return;
            }
            signal?.addEventListener('abort', () => reject(new Error('aborted')));
          }),
      ) as unknown as typeof fetch,
    );
    const controller = new AbortController();
    controller.abort();
    await expect(
      cloudClient.structureMultipleProblems(
        { ...OPTIONS, signal: controller.signal },
        IMAGE,
      ),
    ).rejects.toMatchObject({ reason: 'cancelled' });
  });

  test('超时报 timeout，不再伪装成网络错误', async () => {
    setFetchMock(
      jest.fn(
        (_url: string, init?: RequestInit) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () =>
              reject(new Error('aborted')),
            );
          }),
      ) as unknown as typeof fetch,
    );
    await expect(
      cloudClient.structureMultipleProblems(
        { ...OPTIONS, timeoutMilliseconds: 5 },
        IMAGE,
      ),
    ).rejects.toMatchObject({
      reason: 'timeout',
      message: expect.stringContaining('识别超时'),
    });
  });
});
