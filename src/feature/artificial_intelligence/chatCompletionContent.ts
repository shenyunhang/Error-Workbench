/**
 * OpenAI 兼容 chat/completions 响应的统一解析层。
 *
 * 连通性探测、题目结构化识别、流式讲解三条链路都要从同一个响应结构里取文字，
 * 但不同厂商差异很大：可见答案可能在 message.content、delta.content 或旧版 text，
 * 推理型模型还可能只给 reasoning / reasoning_content 而把 content 置为 null。
 * 这里集中处理「响应是否合法」与「文字在哪里」，避免修一条链路漏掉另外两条。
 *
 * 纯 TypeScript，不 import React Native、SQLite、钥匙串或网络库。
 */

interface ChatCompletionObject {
  [fieldName: string]: unknown;
}

function isObject(value: unknown): value is ChatCompletionObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function asPayload(value: unknown): ChatCompletionObject {
  return isObject(value) ? value : {};
}

function asChoice(value: unknown): ChatCompletionObject | null {
  return isObject(value) ? value : null;
}

function asMessage(value: unknown): ChatCompletionObject | null {
  return isObject(value) ? value : null;
}

/** 字符串 content 与多模态数组 content 都只取文字部分；不做 trim，流式增量需要保留空格。 */
export function extractChatCompletionTextContent(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  if (!Array.isArray(value)) {
    return '';
  }
  return value
    .map(part => {
      if (!isObject(part)) {
        return '';
      }
      const text = part.text;
      return typeof text === 'string' ? text : '';
    })
    .join('');
}

export function readFirstChatCompletionChoice(
  payload: unknown,
): ChatCompletionObject | null {
  const choices = asPayload(payload).choices;
  if (!Array.isArray(choices) || choices.length === 0) {
    return null;
  }
  return asChoice(choices[0]);
}

/**
 * HTTP 200 之后判断「这是不是一个 chat/completions 响应」。
 * 只检查结构，不要求有可见文字：推理型模型返回 content: null 仍然是可用的响应。
 */
export function hasChatCompletionResponseShape(payload: unknown): boolean {
  const choice = readFirstChatCompletionChoice(payload);
  if (choice === null) {
    return false;
  }
  const hasMessage = asMessage(choice.message) !== null;
  const hasDelta = asMessage(choice.delta) !== null;
  const hasLegacyText = typeof choice.text === 'string';
  const hasFinishReason = choice.finish_reason !== undefined;
  const hasIndex = choice.index !== undefined;
  return (
    hasMessage || hasDelta || hasLegacyText || hasFinishReason || hasIndex
  );
}

function readFirstNonEmptyText(
  containers: readonly (ChatCompletionObject | null)[],
  fieldNames: readonly string[],
): string {
  for (const container of containers) {
    if (container === null) {
      continue;
    }
    for (const fieldName of fieldNames) {
      const text = extractChatCompletionTextContent(container[fieldName]);
      if (text.length > 0) {
        return text;
      }
    }
  }
  return '';
}

/** 可见答案：message.content / delta.content / 旧版 choices[0].text。 */
export function readChoiceVisibleText(choice: ChatCompletionObject): string {
  const containers = [
    asMessage(choice.message),
    asMessage(choice.delta),
    choice,
  ];
  return readFirstNonEmptyText(containers, ['content', 'text']);
}

/** 推理内容：reasoning_content / reasoning，只在没有可见答案时作为兜底。 */
export function readChoiceReasoningText(choice: ChatCompletionObject): string {
  const containers = [asMessage(choice.message), asMessage(choice.delta)];
  return readFirstNonEmptyText(containers, [
    'reasoning_content',
    'reasoning',
  ]);
}

/** 先取可见答案，再取推理内容。 */
export function readChoiceAnyText(choice: ChatCompletionObject): string {
  const visible = readChoiceVisibleText(choice);
  return visible.length > 0 ? visible : readChoiceReasoningText(choice);
}

/** 有些代理会用 HTTP 200 包一个 error 对象返回，这种情况下不能算连接成功。 */
export function readChatCompletionError(payload: unknown): string | null {
  const errorValue = asPayload(payload).error;
  if (errorValue === undefined || errorValue === null) {
    return null;
  }
  if (typeof errorValue === 'string') {
    return errorValue.trim().length > 0 ? errorValue.trim() : null;
  }
  const errorMessage = asMessage(errorValue)?.message;
  if (typeof errorMessage === 'string' && errorMessage.trim().length > 0) {
    return errorMessage.trim();
  }
  return '响应体包含 error 字段';
}

export function readRespondedModelName(payload: unknown): string | null {
  const record = asPayload(payload);
  for (const fieldName of ['model', 'model_name']) {
    const value = record[fieldName];
    if (typeof value === 'string' && value.trim().length > 0) {
      return value.trim();
    }
  }
  const choice = readFirstChatCompletionChoice(payload);
  if (choice !== null) {
    const value = choice.model;
    if (typeof value === 'string' && value.trim().length > 0) {
      return value.trim();
    }
  }
  return null;
}

export function readFinishReason(payload: unknown): string | null {
  const choice = readFirstChatCompletionChoice(payload);
  if (choice === null) {
    return null;
  }
  const value = choice.finish_reason;
  return typeof value === 'string' && value.length > 0 ? value : null;
}
