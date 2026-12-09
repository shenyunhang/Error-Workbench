import {
  readChatCompletionError,
  readChoiceAnyText,
  readFirstChatCompletionChoice,
} from './chatCompletionContent';
import type { CloudRequestOptions } from './types';

/**
 * SSE（Server-Sent Events）解析的纯逻辑层。
 *
 * React Native 的 fetch 不暴露 ReadableStream，真正的流式请求由
 * streamingClient.ts 用 XMLHttpRequest 的增量 readystatechange 完成；
 * 这里只负责把累积到的文本切成完整事件、把 OpenAi 兼容 delta 抽成文字。
 */

export interface ChatCompletionMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ServerSentEventChunk {
  data: string;
  isDone: boolean;
}

export interface ServerSentEventParseResult {
  events: ServerSentEventChunk[];
  remainder: string;
}

export const SERVER_SENT_EVENT_DONE_MARKER = '[DONE]';

/** 按空行切分，最后一段不完整时留在 remainder 里等下一批数据。 */
export function parseServerSentEventBuffer(
  buffer: string,
): ServerSentEventParseResult {
  const normalized = buffer.split('\r\n').join('\n');
  const sections = normalized.split('\n\n');
  const remainder = sections.pop() ?? '';
  const events: ServerSentEventChunk[] = [];

  for (const section of sections) {
    const dataLines = section
      .split('\n')
      .filter(line => line.startsWith('data:'))
      .map(line => line.slice('data:'.length).trimStart());
    if (dataLines.length === 0) {
      continue;
    }
    const data = dataLines.join('\n');
    events.push({
      data,
      isDone: data.trim() === SERVER_SENT_EVENT_DONE_MARKER,
    });
  }

  return { events, remainder };
}

/**
 * 单个 SSE data 负载 → 文本增量。兼容流式 delta、非流式 message.content、
 * 旧版 choices[0].text，以及服务不支持 stream 时直接返回完整 JSON 的降级情况。
 * 字段抽取与识别链路、连通性测试共用 chatCompletionContent.ts；
 * 推理型模型只给 reasoning / reasoning_content 时也会作为最后的兜底，
 * 避免 AI 对话页在整段流里都拿不到文字而一直空白。
 */
export function extractStreamingDelta(payload: string): string {
  const trimmed = payload.trim();
  if (trimmed.length === 0 || trimmed === SERVER_SENT_EVENT_DONE_MARKER) {
    return '';
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return '';
  }
  const choice = readFirstChatCompletionChoice(parsed);
  if (choice === null) {
    return '';
  }
  return readChoiceAnyText(choice);
}

export function normalizeStreamingChatUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  return trimmed.endsWith('/chat/completions')
    ? trimmed
    : `${trimmed}/chat/completions`;
}

/**
 * 把 HTTP 4xx/5xx 的响应体压缩成一句可诊断的错误。
 * 推理型模型常因 temperature 等参数不被支持返回 400，只显示状态码无法定位，
 * 因此优先取 error.message，其次保留响应体前 200 个字符。
 */
export function describeStreamingHttpError(
  status: number,
  responseText: string,
): string {
  const base = `云端服务返回 HTTP ${status}`;
  const trimmed = responseText.trim();
  if (trimmed.length === 0) {
    return base;
  }
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    parsed = null;
  }
  const detail =
    readChatCompletionError(parsed) ?? trimmed.slice(0, 200);
  return detail.length > 0 ? `${base}：${detail}` : base;
}

export function buildStreamingChatRequestBody(
  options: CloudRequestOptions,
  messages: readonly ChatCompletionMessage[],
): string {
  return JSON.stringify({
    model: options.modelName,
    temperature: options.temperature,
    stream: true,
    messages: messages.map(message => ({
      role: message.role,
      content: message.content,
    })),
  });
}

export const EXPLANATION_CHAT_SYSTEM_PROMPT =
  '你是一名耐心的一对一辅导老师，围绕学生这道错题做讲解。用中文回答，数学公式直接写普通文本，不要用 LaTeX 或 $ 定界符。不要输出 JSON，直接输出自然语言讲解；先讲思路，再给关键步骤，最后提醒易错点。';

/** 把题目上下文和用户追问拼成一次对话请求，历史消息一并带上以支持中断后继续。 */
export function buildExplanationConversation(
  context: {
    stemText: string;
    answer: string;
    analysis: string;
    errorCause: string;
    stepByStepSolution: string;
    knowledgePoints: string[];
  },
  history: readonly ChatCompletionMessage[],
  question: string,
): ChatCompletionMessage[] {
  const contextText = [
    `题干：${context.stemText}`,
    `参考答案：${context.answer}`,
    `解析：${context.analysis}`,
    `错因：${context.errorCause}`,
    `分步解析：${context.stepByStepSolution}`,
    `知识点：${context.knowledgePoints.join('、')}`,
  ].join('\n');

  return [
    { role: 'system', content: EXPLANATION_CHAT_SYSTEM_PROMPT },
    { role: 'user', content: `以下是我的错题，请先理解，不要复述：\n${contextText}` },
    { role: 'assistant', content: '好的，我已理解这道错题。请问你想问哪一步？' },
    ...history,
    { role: 'user', content: question },
  ];
}
