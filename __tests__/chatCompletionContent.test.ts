import {
  extractChatCompletionTextContent,
  hasChatCompletionResponseShape,
  readChatCompletionError,
  readChoiceAnyText,
  readChoiceReasoningText,
  readChoiceVisibleText,
  readFinishReason,
  readFirstChatCompletionChoice,
  readRespondedModelName,
} from '../src/feature/artificial_intelligence/chatCompletionContent';

describe('extractChatCompletionTextContent', () => {
  it('读取字符串与多模态数组里的文字', () => {
    expect(extractChatCompletionTextContent(' 第一步 ')).toBe(' 第一步 ');
    expect(
      extractChatCompletionTextContent([
        { type: 'text', text: '第一' },
        { type: 'text', text: '步' },
      ]),
    ).toBe('第一步');
  });

  it('content 为 null、非文字元素与非法结构都返回空串', () => {
    expect(extractChatCompletionTextContent(null)).toBe('');
    expect(extractChatCompletionTextContent(undefined)).toBe('');
    expect(extractChatCompletionTextContent(42)).toBe('');
    expect(
      extractChatCompletionTextContent([null, { type: 'image' }, 'x']),
    ).toBe('');
  });
});

describe('hasChatCompletionResponseShape', () => {
  it.each([
    { choices: [{ message: { content: 'ok' } }] },
    { choices: [{ message: { content: null }, finish_reason: 'length' }] },
    { choices: [{ delta: { content: null }, finish_reason: null }] },
    { choices: [{ text: 'ok' }] },
    { choices: [{ index: 0, finish_reason: 'stop' }] },
  ])('合法的 chat/completions 结构返回 true：%j', payload => {
    expect(hasChatCompletionResponseShape(payload)).toBe(true);
  });

  it.each([
    {},
    null,
    [],
    { choices: [] },
    { choices: [{}] },
    { result: 'ok' },
    { error: { message: 'bad' } },
  ])('不是 chat/completions 响应时返回 false：%j', payload => {
    expect(hasChatCompletionResponseShape(payload)).toBe(false);
  });
});

describe('文字字段优先级', () => {
  it('可见答案优先于推理内容', () => {
    const choice = {
      message: { content: 'ok', reasoning: '思维链' },
      delta: { content: '流式文字' },
    };
    expect(readChoiceVisibleText(choice)).toBe('ok');
    expect(readChoiceReasoningText(choice)).toBe('思维链');
    expect(readChoiceAnyText(choice)).toBe('ok');
  });

  it('content 为 null 时从 reasoning_content / reasoning 兜底', () => {
    expect(
      readChoiceAnyText({
        message: { content: null, reasoning_content: '推理内容' },
      }),
    ).toBe('推理内容');
    expect(
      readChoiceAnyText({ delta: { reasoning: '流式推理内容' } }),
    ).toBe('流式推理内容');
  });

  it('兼容旧版 choices[0].text 与数组 content', () => {
    expect(readChoiceVisibleText({ text: '旧版答案' })).toBe('旧版答案');
    expect(
      readChoiceVisibleText({
        message: { content: [{ text: '第' }, { text: '一步' }] },
      }),
    ).toBe('第一步');
  });

  it('完全没有文字时返回空串而不是抛异常', () => {
    expect(readChoiceAnyText({ message: { content: null } })).toBe('');
    expect(readChoiceAnyText({})).toBe('');
  });
});

describe('响应元数据', () => {
  it('识别 HTTP 200 里包着的 error', () => {
    expect(readChatCompletionError({ error: '模型不可用' })).toBe('模型不可用');
    expect(
      readChatCompletionError({ error: { message: '配额不足', code: 429 } }),
    ).toBe('配额不足');
    expect(readChatCompletionError({ error: {} })).toBe('响应体包含 error 字段');
    expect(readChatCompletionError({ choices: [] })).toBeNull();
    expect(readChatCompletionError({ error: '   ' })).toBeNull();
  });

  it('从多个候选字段读取返回模型名', () => {
    expect(readRespondedModelName({ model: 'deepseek/model-a' })).toBe(
      'deepseek/model-a',
    );
    expect(readRespondedModelName({ model_name: 'model-b' })).toBe('model-b');
    expect(
      readRespondedModelName({ choices: [{ model: 'model-c' }] }),
    ).toBe('model-c');
    expect(readRespondedModelName({ choices: [{}] })).toBeNull();
  });

  it('读取 finish_reason 并忽略 null', () => {
    expect(
      readFinishReason({ choices: [{ finish_reason: 'length' }] }),
    ).toBe('length');
    expect(readFinishReason({ choices: [{ finish_reason: null }] })).toBeNull();
    expect(readFinishReason({ choices: [] })).toBeNull();
  });

  it('取第一个候选，choices 非数组时返回 null', () => {
    expect(
      readFirstChatCompletionChoice({ choices: [{ message: { content: 'ok' } }, {}] }),
    ).toMatchObject({ message: { content: 'ok' } });
    expect(readFirstChatCompletionChoice({ choices: 'bad' })).toBeNull();
  });
});
