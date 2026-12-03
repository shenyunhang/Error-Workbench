import { cloudClient } from '../src/feature/artificial_intelligence/cloudClient';
import { CloudRequestError } from '../src/feature/artificial_intelligence/types';
import type { CloudRequestOptions } from '../src/feature/artificial_intelligence/types';

const OPTIONS: CloudRequestOptions = {
  baseUrl: 'https://api.example.com/v1',
  modelName: 'vision-model',
  apiKey: 'test-key',
  temperature: 0.2,
  timeoutMilliseconds: 5_000,
};

function mockChatCompletion(content: string): jest.Mock {
  const fetchMock = jest.fn().mockResolvedValue({
    ok: true,
    status: 200,
    async json() {
      return { choices: [{ message: { content } }] };
    },
  });
  (
    globalThis as unknown as { fetch: typeof fetch }
  ).fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe('举一反三变式题', () => {
  it('解析变式题数组并把难度夹在 1..5', async () => {
    mockChatCompletion(
      JSON.stringify({
        variations: [
          {
            stemText: '变式一',
            answer: '2',
            analysis: '换数值',
            knowledgePoints: ['方程'],
            difficulty: 99,
          },
          { stemText: '变式二', difficulty: -3 },
          { answer: '没有题干，应当被过滤' },
        ],
      }),
    );
    const result = await cloudClient.generateVariations(OPTIONS, {
      stemText: '求 x',
      answer: '1',
      analysis: '移项',
      knowledgePoints: ['方程'],
      count: 3,
    });
    expect(result.variations).toHaveLength(2);
    expect(result.variations[0].difficulty).toBe(5);
    expect(result.variations[0].knowledgePoints).toEqual(['方程']);
    expect(result.variations[1].difficulty).toBe(1);
    expect(result.variations[1].answer).toBe('');
  });

  it('没有可用变式题时抛出可诊断错误', async () => {
    mockChatCompletion(JSON.stringify({ variations: [] }));
    await expect(
      cloudClient.generateVariations(OPTIONS, {
        stemText: '求 x',
        answer: '1',
        analysis: '',
        knowledgePoints: [],
        count: 3,
      }),
    ).rejects.toBeInstanceOf(CloudRequestError);
  });

  it('薄弱点总结只发送聚合文本并返回小结', async () => {
    const fetchMock = mockChatCompletion(
      JSON.stringify({ summary: '方程是薄弱点，建议每天重做两题' }),
    );
    const result = await cloudClient.summarizeWeakPoints(OPTIONS, {
      statisticsText: '累计作答 10 次，正确率 40%',
    });
    expect(result.summary).toContain('方程是薄弱点');
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as {
      messages: Array<{ content: string }>;
    };
    expect(body.messages[1].content).toContain('累计作答 10 次');
    expect(body.messages[1].content).not.toContain('image_url');
  });

  it('薄弱点总结缺少 summary 字段时抛错', async () => {
    mockChatCompletion(JSON.stringify({ advice: '没有 summary' }));
    await expect(
      cloudClient.summarizeWeakPoints(OPTIONS, {
        statisticsText: '累计作答 0 次',
      }),
    ).rejects.toBeInstanceOf(CloudRequestError);
  });

  it('请求体包含原题上下文、数量限制，且不含图片', async () => {
    const fetchMock = mockChatCompletion(
      JSON.stringify({ variations: [{ stemText: '变式' }] }),
    );
    await cloudClient.generateVariations(OPTIONS, {
      stemText: '原题题干',
      answer: '参考答案',
      analysis: '原解析',
      knowledgePoints: ['几何', '面积'],
      count: 2,
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.example.com/v1/chat/completions');
    const body = JSON.parse(String(init.body)) as {
      messages: Array<{ role: string; content: string }>;
    };
    const userContent = body.messages[1].content;
    expect(userContent).toContain('原题题干');
    expect(userContent).toContain('几何、面积');
    expect(userContent).toContain('生成数量：2');
    expect(userContent).not.toContain('image_url');
  });
});
