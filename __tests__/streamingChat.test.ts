import {
  buildExplanationConversation,
  buildStreamingChatRequestBody,
  describeStreamingHttpError,
  extractStreamingDelta,
  normalizeStreamingChatUrl,
  parseServerSentEventBuffer,
  type ChatCompletionMessage,
} from '../src/feature/artificial_intelligence/streamingChat';
import type { CloudRequestOptions } from '../src/feature/artificial_intelligence/types';

const OPTIONS: CloudRequestOptions = {
  baseUrl: 'https://api.example.com/v1',
  modelName: 'chat-model',
  apiKey: 'secret',
  temperature: 0.2,
  timeoutMilliseconds: 60_000,
};

describe('parseServerSentEventBuffer', () => {
  it('切出完整事件并把不完整片段留给下一批', () => {
    const result = parseServerSentEventBuffer(
      'data: {"a":1}\n\ndata: [DONE]\n\ndata: {"b":',
    );
    expect(result.events).toHaveLength(2);
    expect(result.events[0].data).toBe('{"a":1}');
    expect(result.events[1].isDone).toBe(true);
    expect(result.remainder).toBe('data: {"b":');
  });

  it('兼容 CRLF 与多行 data', () => {
    const result = parseServerSentEventBuffer(
      'data: first\r\ndata: second\r\n\r\n',
    );
    expect(result.events[0].data).toBe('first\nsecond');
  });

  it('忽略注释行与空事件', () => {
    const result = parseServerSentEventBuffer(': keepalive\n\ndata: ok\n\n');
    expect(result.events).toHaveLength(1);
    expect(result.events[0].data).toBe('ok');
  });
});

describe('extractStreamingDelta', () => {
  it('读取流式 delta.content', () => {
    expect(
      extractStreamingDelta(
        JSON.stringify({ choices: [{ delta: { content: '第一步' } }] }),
      ),
    ).toBe('第一步');
  });

  it('读取非流式 message.content，作为降级回退', () => {
    expect(
      extractStreamingDelta(
        JSON.stringify({ choices: [{ message: { content: '完整讲解' } }] }),
      ),
    ).toBe('完整讲解');
  });

  it('推理型模型只给 delta.reasoning 时也能拿到文字', () => {
    expect(
      extractStreamingDelta(
        JSON.stringify({
          choices: [{ delta: { content: null, reasoning: '先分析题意' } }],
        }),
      ),
    ).toBe('先分析题意');
    expect(
      extractStreamingDelta(
        JSON.stringify({
          choices: [{ delta: { reasoning_content: '推理增量' } }],
        }),
      ),
    ).toBe('推理增量');
  });

  it('兼容旧版 choices[0].text 与数组 content', () => {
    expect(
      extractStreamingDelta(
        JSON.stringify({ choices: [{ text: '旧版增量' }] }),
      ),
    ).toBe('旧版增量');
    expect(
      extractStreamingDelta(
        JSON.stringify({
          choices: [
            { delta: { content: [{ text: '第' }, { text: '一步' }] } },
          ],
        }),
      ),
    ).toBe('第一步');
  });

  it('[DONE]、空负载与非法 JSON 都返回空字符串', () => {
    expect(extractStreamingDelta('[DONE]')).toBe('');
    expect(extractStreamingDelta('')).toBe('');
    expect(extractStreamingDelta('not json')).toBe('');
    expect(extractStreamingDelta('{}')).toBe('');
  });
});

describe('describeStreamingHttpError', () => {
  it('从 error.message 提取可读原因', () => {
    expect(
      describeStreamingHttpError(
        400,
        '{"error":{"message":"temperature is not supported for this model","code":400}}',
      ),
    ).toBe(
      '云端服务返回 HTTP 400：temperature is not supported for this model',
    );
  });

  it('响应体不是 JSON 时保留原文，空响应只给状态码', () => {
    expect(describeStreamingHttpError(502, 'Bad Gateway')).toBe(
      '云端服务返回 HTTP 502：Bad Gateway',
    );
    expect(describeStreamingHttpError(401, '  ')).toBe(
      '云端服务返回 HTTP 401',
    );
  });
});

describe('buildStreamingChatRequestBody', () => {
  it('开启 stream 并保留完整消息历史', () => {
    const body = JSON.parse(
      buildStreamingChatRequestBody(OPTIONS, [
        { role: 'user', content: '为什么' },
        { role: 'assistant', content: '因为…' },
        { role: 'user', content: '再讲一步' },
      ]),
    ) as { stream: boolean; messages: ChatCompletionMessage[] };
    expect(body.stream).toBe(true);
    expect(body.messages).toHaveLength(3);
    expect(body.messages[2].content).toBe('再讲一步');
  });
});

describe('buildExplanationConversation', () => {
  const context = {
    stemText: '求 x',
    answer: 'x=1',
    analysis: '移项',
    errorCause: '符号错误',
    stepByStepSolution: '第一步…',
    knowledgePoints: ['一元一次方程'],
  };

  it('把题目上下文、历史与新追问按顺序拼接', () => {
    const history: ChatCompletionMessage[] = [
      { role: 'user', content: '第一问' },
      { role: 'assistant', content: '第一答' },
    ];
    const messages = buildExplanationConversation(context, history, '第二问');
    expect(messages[0].role).toBe('system');
    expect(messages[1].content).toContain('求 x');
    expect(messages[1].content).toContain('一元一次方程');
    expect(messages).toHaveLength(6);
    expect(messages[messages.length - 1]).toEqual({
      role: 'user',
      content: '第二问',
    });
    expect(messages[3].content).toBe('第一问');
  });

  it('地址归一化与识别链路一致', () => {
    expect(normalizeStreamingChatUrl('https://api.example.com/v1/')).toBe(
      'https://api.example.com/v1/chat/completions',
    );
  });
});
