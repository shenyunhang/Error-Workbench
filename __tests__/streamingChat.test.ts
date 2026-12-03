import {
  buildExplanationConversation,
  buildStreamingChatRequestBody,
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

  it('[DONE]、空负载与非法 JSON 都返回空字符串', () => {
    expect(extractStreamingDelta('[DONE]')).toBe('');
    expect(extractStreamingDelta('')).toBe('');
    expect(extractStreamingDelta('not json')).toBe('');
    expect(extractStreamingDelta('{}')).toBe('');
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
