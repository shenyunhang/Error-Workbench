import {
  DIAGNOSE_MISTAKE_SYSTEM_PROMPT,
  EXPLAIN_SOLUTION_SYSTEM_PROMPT,
  GENERATE_VARIATIONS_SYSTEM_PROMPT,
  GENERATE_VARIATIONS_USER_PROMPT,
  SUMMARIZE_WEAK_POINTS_SYSTEM_PROMPT,
  SUMMARIZE_WEAK_POINTS_USER_PROMPT,
  STRUCTURE_MULTIPLE_PROBLEMS_SYSTEM_PROMPT,
  STRUCTURE_MULTIPLE_PROBLEMS_USER_PROMPT,
  STRUCTURE_PROBLEM_SYSTEM_PROMPT,
  STRUCTURE_PROBLEM_USER_PROMPT,
} from './prompts';
import {
  CloudRequestError,
  type CloudClient,
  type CloudRequestOptions,
  type GeneratedVariationResult,
  type MistakeDiagnosisResult,
  type MultipleProblemsResult,
  type NormalizedBoundingBox,
  type ProblemCandidateResult,
  type ProblemImageInput,
  type SolutionExplanationResult,
  type StructuredProblemResult,
  type VariationGenerationInput,
  type VariationGenerationResult,
  type WeakPointSummaryInput,
  type WeakPointSummaryResult,
} from './types';

interface ChatCompletionResponse {
  choices?: Array<{
    message?: { content?: string | Array<{ text?: string }> };
  }>;
}

function normalizeBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  return trimmed.endsWith('/chat/completions')
    ? trimmed
    : `${trimmed}/chat/completions`;
}

function extractTextContent(content: unknown): string {
  if (typeof content === 'string') {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map(part =>
        typeof part?.text === 'string' ? (part.text as string) : '',
      )
      .join('');
  }
  return '';
}

function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('```')) {
    return trimmed
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, '')
      .trim();
  }
  return trimmed;
}

function parseJsonObject<T>(raw: string): T {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripCodeFences(raw));
  } catch {
    throw new CloudRequestError('response-not-json', '云端返回内容不是合法 JSON');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new CloudRequestError('response-shape-invalid', '云端返回内容不是 JSON 对象');
  }
  return parsed as T;
}

async function requestChatCompletion(
  options: CloudRequestOptions,
  systemPrompt: string,
  userContent: string | Array<Record<string, unknown>>,
): Promise<unknown> {
  if (!options.baseUrl || !options.modelName || !options.apiKey) {
    throw new CloudRequestError('configuration-missing', '云端模型配置不完整');
  }

  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    options.timeoutMilliseconds,
  );

  try {
    const response = await fetch(normalizeBaseUrl(options.baseUrl), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${options.apiKey}`,
      },
      body: JSON.stringify({
        model: options.modelName,
        temperature: options.temperature,
        stream: false,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userContent },
        ],
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new CloudRequestError(
        'request-failed',
        `云端服务返回 HTTP ${response.status}`,
        response.status,
      );
    }

    const payload = (await response.json()) as ChatCompletionResponse;
    const content = payload.choices?.[0]?.message?.content;
    const text = extractTextContent(content);
    if (text.length === 0) {
      throw new CloudRequestError('response-shape-invalid', '云端返回内容为空');
    }
    return parseJsonObject<unknown>(text);
  } catch (error) {
    if (error instanceof CloudRequestError) {
      throw error;
    }
    throw new CloudRequestError(
      'network-unavailable',
      error instanceof Error ? error.message : '云端请求失败',
    );
  } finally {
    clearTimeout(timeout);
  }
}

function requireString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function requireStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

function mapStructuredProblemResult(
  result: Record<string, unknown>,
): StructuredProblemResult {
  return {
    stemText: requireString(result.stemText),
    stemLatex: requireString(result.stemLatex),
    answer: requireString(result.answer),
    analysis: requireString(result.analysis),
    knowledgePoints: requireStringArray(result.knowledgePoints),
    difficulty: typeof result.difficulty === 'number' ? result.difficulty : 0,
    errorCause: requireString(result.errorCause),
  };
}

function clampUnitInterval(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function requireBoundingBox(value: unknown): NormalizedBoundingBox | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const candidate = value as Record<string, unknown>;
  const numbers = ['x', 'y', 'width', 'height'].map(key => candidate[key]);
  if (numbers.some(number => typeof number !== 'number' || !Number.isFinite(number))) {
    return null;
  }
  const [x, y, width, height] = numbers as number[];
  const normalized: NormalizedBoundingBox = {
    x: clampUnitInterval(x),
    y: clampUnitInterval(y),
    width: clampUnitInterval(width),
    height: clampUnitInterval(height),
  };
  return normalized.width <= 0 || normalized.height <= 0 ? null : normalized;
}

export const cloudClient: CloudClient = {
  async structureProblem(
    options: CloudRequestOptions,
    image: ProblemImageInput,
    supplementaryText?: string,
  ): Promise<StructuredProblemResult> {
    const content: Array<Record<string, unknown>> = [
      {
        type: 'image_url',
        image_url: { url: `data:${image.mimeType};base64,${image.base64Data}` },
      },
      {
        type: 'text',
        text: supplementaryText
          ? `${STRUCTURE_PROBLEM_USER_PROMPT}\n补充信息：${supplementaryText}`
          : STRUCTURE_PROBLEM_USER_PROMPT,
      },
    ];
    const result = (await requestChatCompletion(
      options,
      STRUCTURE_PROBLEM_SYSTEM_PROMPT,
      content,
    )) as Record<string, unknown>;

    return mapStructuredProblemResult(result);
  },

  async structureMultipleProblems(
    options: CloudRequestOptions,
    image: ProblemImageInput,
    supplementaryText?: string,
  ): Promise<MultipleProblemsResult> {
    const content: Array<Record<string, unknown>> = [
      {
        type: 'image_url',
        image_url: { url: `data:${image.mimeType};base64,${image.base64Data}` },
      },
      {
        type: 'text',
        text: supplementaryText
          ? `${STRUCTURE_MULTIPLE_PROBLEMS_USER_PROMPT}\n补充信息：${supplementaryText}`
          : STRUCTURE_MULTIPLE_PROBLEMS_USER_PROMPT,
      },
    ];
    const result = (await requestChatCompletion(
      options,
      STRUCTURE_MULTIPLE_PROBLEMS_SYSTEM_PROMPT,
      content,
    )) as Record<string, unknown>;
    const rawProblems = Array.isArray(result.problems) ? result.problems : [];
    const problems: ProblemCandidateResult[] = rawProblems
      .filter(
        (item): item is Record<string, unknown> =>
          item !== null && typeof item === 'object' && !Array.isArray(item),
      )
      .map(item => ({
        ...mapStructuredProblemResult(item),
        boundingBox: requireBoundingBox(item.boundingBox),
      }));
    if (problems.length === 0) {
      throw new CloudRequestError(
        'response-shape-invalid',
        '云端未返回任何可识别的题目',
      );
    }
    return { problems };
  },

  async diagnoseMistake(
    options: CloudRequestOptions,
    input: {
      stemText: string;
      studentAnswer: string;
      referenceAnswer: string;
    },
  ): Promise<MistakeDiagnosisResult> {
    const result = (await requestChatCompletion(
      options,
      DIAGNOSE_MISTAKE_SYSTEM_PROMPT,
      `题干：${input.stemText}\n学生作答：${input.studentAnswer}\n参考答案：${input.referenceAnswer}`,
    )) as Record<string, unknown>;

    return {
      errorCause: requireString(result.errorCause),
      faultyStep: requireString(result.faultyStep),
      suggestion: requireString(result.suggestion),
    };
  },

  async explainSolution(
    options: CloudRequestOptions,
    input: { stemText: string; errorCause: string },
  ): Promise<SolutionExplanationResult> {
    const result = (await requestChatCompletion(
      options,
      EXPLAIN_SOLUTION_SYSTEM_PROMPT,
      `题干：${input.stemText}\n错因：${input.errorCause}`,
    )) as Record<string, unknown>;

    return {
      stepByStepSolution: requireString(result.stepByStepSolution),
      keyIdea: requireString(result.keyIdea),
    };
  },

  async generateVariations(
    options: CloudRequestOptions,
    input: VariationGenerationInput,
  ): Promise<VariationGenerationResult> {
    const requestedCount = Math.max(1, Math.min(5, Math.round(input.count)));
    const result = (await requestChatCompletion(
      options,
      GENERATE_VARIATIONS_SYSTEM_PROMPT,
      [
        GENERATE_VARIATIONS_USER_PROMPT,
        `生成数量：${requestedCount}`,
        `原题题干：${input.stemText}`,
        `参考答案：${input.answer}`,
        `解析：${input.analysis}`,
        `知识点：${input.knowledgePoints.join('、')}`,
      ].join('\n'),
    )) as Record<string, unknown>;

    const rawVariations = Array.isArray(result.variations)
      ? result.variations
      : [];
    const variations: GeneratedVariationResult[] = rawVariations
      .filter(
        (item): item is Record<string, unknown> =>
          item !== null && typeof item === 'object' && !Array.isArray(item),
      )
      .filter(item => requireString(item.stemText).trim().length > 0)
      .map(item => ({
        stemText: requireString(item.stemText),
        answer: requireString(item.answer),
        analysis: requireString(item.analysis),
        knowledgePoints: requireStringArray(item.knowledgePoints),
        difficulty: Math.max(
          1,
          Math.min(
            5,
            typeof item.difficulty === 'number'
              ? Math.round(item.difficulty)
              : 1,
          ),
        ),
      }));

    if (variations.length === 0) {
      throw new CloudRequestError(
        'response-shape-invalid',
        '云端未返回任何可用的变式题',
      );
    }
    return { variations };
  },

  async summarizeWeakPoints(
    options: CloudRequestOptions,
    input: WeakPointSummaryInput,
  ): Promise<WeakPointSummaryResult> {
    const result = (await requestChatCompletion(
      options,
      SUMMARIZE_WEAK_POINTS_SYSTEM_PROMPT,
      `${SUMMARIZE_WEAK_POINTS_USER_PROMPT}\n${input.statisticsText}`,
    )) as Record<string, unknown>;
    const summary = requireString(result.summary);
    if (summary.trim().length === 0) {
      throw new CloudRequestError(
        'response-shape-invalid',
        '云端未返回薄弱点总结',
      );
    }
    return { summary };
  },
};
