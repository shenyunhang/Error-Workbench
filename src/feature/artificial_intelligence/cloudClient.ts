import { normalizeRecognizedSubject } from '../capture/subjectRecognition';
import { normalizeCloudBoundingBox } from './boundingBoxNormalization';
import {
  describeCancelledCloudRequest,
  describeNetworkFailure,
} from './cloudErrorMessages';
import {
  postCloudImageRequest,
  type CloudHttpResponse,
} from './cloudImageUploadRequest';
import {
  hasChatCompletionResponseShape,
  readChatCompletionError,
  readChoiceAnyText,
  readFinishReason,
  readFirstChatCompletionChoice,
} from './chatCompletionContent';
import {
  DIAGNOSE_MISTAKE_SYSTEM_PROMPT,
  EXPLAIN_SOLUTION_SYSTEM_PROMPT,
  GENERATE_VARIATIONS_SYSTEM_PROMPT,
  GENERATE_VARIATIONS_USER_PROMPT,
  SUMMARIZE_WEAK_POINTS_SYSTEM_PROMPT,
  SUMMARIZE_WEAK_POINTS_USER_PROMPT,
  STRUCTURE_MULTIPLE_PROBLEMS_SYSTEM_PROMPT,
  STRUCTURE_PROBLEM_SYSTEM_PROMPT,
  STRUCTURE_PROBLEM_USER_PROMPT,
  buildMultipleProblemsUserPrompt,
} from './prompts';
import {
  excludeListeningAndCopyingProblems,
  parseSkippedSections,
} from './recognitionFilters';
import { normalizeQuestionType } from './questionType';
import { describeStreamingHttpError } from './streamingChat';
import {
  CloudRequestError,
  type CloudClient,
  type CloudRequestOptions,
  type GeneratedVariationResult,
  type MistakeDiagnosisResult,
  type MultipleProblemsResult,
  type ProblemCandidateResult,
  type ProblemCaptureScope,
  type ProblemImageInput,
  type SolutionExplanationResult,
  type StructuredProblemResult,
  type VariationGenerationInput,
  type VariationGenerationResult,
  type WeakPointSummaryInput,
  type WeakPointSummaryResult,
} from './types';

function normalizeBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  return trimmed.endsWith('/chat/completions')
    ? trimmed
    : `${trimmed}/chat/completions`;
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
  /** 带照片的请求：识别超时从请求体上传完成后才起算。 */
  waitForImageUpload = false,
): Promise<unknown> {
  if (!options.baseUrl || !options.modelName || !options.apiKey) {
    throw new CloudRequestError('configuration-missing', '云端模型配置不完整');
  }

  const controller = new AbortController();
  let timedOut = false;
  let uploadTimedOut = false;
  let cancelledByUser = false;
  // 纯文本请求没有上传阶段，识别计时立刻开始；带照片的请求先跑上传计时。
  let recognitionStarted = !waitForImageUpload;
  const abortForTimeout = () => {
    if (recognitionStarted) {
      timedOut = true;
    } else {
      uploadTimedOut = true;
    }
    controller.abort();
  };
  let timeout = setTimeout(abortForTimeout, options.timeoutMilliseconds);
  const handleUploadComplete = () => {
    if (recognitionStarted) {
      return;
    }
    recognitionStarted = true;
    clearTimeout(timeout);
    // 上传完成后重新拿满用户设置的识别超时，上传耗时不吃推理预算。
    timeout = setTimeout(abortForTimeout, options.timeoutMilliseconds);
  };
  const externalSignal = options.signal;
  const handleExternalAbort = () => {
    cancelledByUser = true;
    controller.abort();
  };
  if (externalSignal !== undefined) {
    if (externalSignal.aborted) {
      cancelledByUser = true;
      controller.abort();
    } else {
      // 某些运行环境里的 AbortSignal 实现不完整，取消能力缺失时不能让识别崩溃。
      try {
        externalSignal.addEventListener('abort', handleExternalAbort, {
          once: true,
        });
      } catch {
        // 退化为「不可中途取消」，仍由 timeoutMilliseconds 兜底。
      }
    }
  }

  const url = normalizeBaseUrl(options.baseUrl);
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${options.apiKey}`,
  };
  const body = JSON.stringify({
    model: options.modelName,
    temperature: options.temperature,
    stream: false,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userContent },
    ],
  });

  try {
    // 图片识别改走带上传进度的 XMLHttpRequest：上传完成事件把同一份
    // timeoutMilliseconds 从上传阶段切到识别阶段；纯文本请求仍用 fetch。
    const response = waitForImageUpload
      ? await postCloudImageRequest({
          url,
          headers,
          body,
          signal: controller.signal,
          onUploadComplete: handleUploadComplete,
        })
      : await fetch(url, {
          method: 'POST',
          headers,
          body,
          signal: controller.signal,
        });

    if (!response.ok) {
      throw new CloudRequestError(
        'request-failed',
        await describeFailedResponse(response),
        response.status,
      );
    }

    const payload: unknown = await response.json();
    const embeddedError = readChatCompletionError(payload);
    if (embeddedError !== null) {
      throw new CloudRequestError(
        'response-shape-invalid',
        `云端服务在 HTTP 200 中返回错误：${embeddedError}`,
      );
    }
    if (!hasChatCompletionResponseShape(payload)) {
      throw new CloudRequestError(
        'response-shape-invalid',
        '云端响应缺少有效的 choices[0]，不是 chat/completions 格式',
      );
    }
    // 推理型模型可能把答案放在 reasoning / reasoning_content 而把 content 置空，
    // readChoiceAnyText 优先取可见答案，取不到才降级到推理字段。
    const choice = readFirstChatCompletionChoice(payload);
    const text = choice === null ? '' : readChoiceAnyText(choice);
    if (text.trim().length === 0) {
      const finishReason = readFinishReason(payload);
      const hint =
        finishReason === 'length'
          ? '（输出 token 上限被推理内容耗尽，请换用非推理模型或提高上限）'
          : '';
      throw new CloudRequestError(
        'response-shape-invalid',
        `云端返回内容为空${hint}`,
      );
    }
    return parseJsonObject<unknown>(text);
  } catch (error) {
    if (cancelledByUser) {
      throw new CloudRequestError(
        'cancelled',
        describeCancelledCloudRequest(waitForImageUpload, recognitionStarted),
      );
    }
    if (uploadTimedOut) {
      throw new CloudRequestError(
        'upload-timeout',
        `照片上传超时（${Math.round(options.timeoutMilliseconds / 1000)} 秒）：请检查网络后重试，或到「设置 → 识别超时」调长`,
      );
    }
    if (timedOut) {
      throw new CloudRequestError(
        'timeout',
        `识别超时（${Math.round(options.timeoutMilliseconds / 1000)} 秒）：可到「设置 → 识别超时」调长，或改用手动录入`,
      );
    }
    if (error instanceof CloudRequestError) {
      throw error;
    }
    throw new CloudRequestError('network-unavailable', describeNetworkFailure(error));
  } finally {
    clearTimeout(timeout);
    try {
      externalSignal?.removeEventListener('abort', handleExternalAbort);
    } catch {
      // 与上面的 addEventListener 对称，忽略不支持的实现。
    }
  }
}

/** HTTP 错误带上服务端原因；402 额外说明是余额问题，不是配置写错。 */
async function describeFailedResponse(
  response: CloudHttpResponse,
): Promise<string> {
  let body = '';
  try {
    body = await response.text();
  } catch {
    body = '';
  }
  const description = describeStreamingHttpError(response.status, body);
  return response.status === 402
    ? `${description}（账户余额或额度不足，请到模型服务商充值后重试）`
    : description;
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
    // 第十三版提示词不再要求公式字段；旧模型或缓存响应仍带 stemLatex 时一律忽略，
    // 避免把 $...$ 写进题干公式列后在详情页与卷面上重复显示。
    stemLatex: '',
    answer: requireString(result.answer),
    analysis: requireString(result.analysis),
    knowledgePoints: requireStringArray(result.knowledgePoints),
    difficulty: typeof result.difficulty === 'number' ? result.difficulty : 0,
    errorCause: requireString(result.errorCause),
    questionType: normalizeQuestionType(result.questionType),
  };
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
      true,
    )) as Record<string, unknown>;

    return mapStructuredProblemResult(result);
  },

  async structureMultipleProblems(
    options: CloudRequestOptions,
    image: ProblemImageInput,
    supplementaryText?: string,
    scope: ProblemCaptureScope = 'incorrect-only',
    subjectNames: readonly string[] = [],
  ): Promise<MultipleProblemsResult> {
    const content: Array<Record<string, unknown>> = [
      {
        type: 'image_url',
        image_url: { url: `data:${image.mimeType};base64,${image.base64Data}` },
      },
      {
        type: 'text',
        text: buildMultipleProblemsUserPrompt(
          scope,
          supplementaryText,
          subjectNames,
        ),
      },
    ];
    const result = (await requestChatCompletion(
      options,
      STRUCTURE_MULTIPLE_PROBLEMS_SYSTEM_PROMPT,
      content,
      true,
    )) as Record<string, unknown>;
    const rawProblems = Array.isArray(result.problems) ? result.problems : [];
    const parsedProblems: ProblemCandidateResult[] = rawProblems
      .filter(
        (item): item is Record<string, unknown> =>
          item !== null && typeof item === 'object' && !Array.isArray(item),
      )
      .map(item => {
        const boundingBox = normalizeCloudBoundingBox(item.boundingBox, {
          width: image.width ?? null,
          height: image.height ?? null,
        });
        return {
          ...mapStructuredProblemResult(item),
          sectionTitle: requireString(item.sectionTitle).trim(),
          boundingBox,
          // 云端给了值但制式认不出来时归一化层会丢框；把「需要复核」传下去，
          // 校对页才会提示手动重框，而不是少一个框还不说明原因。
          boundingBoxIsEstimated:
            item.boundingBox !== null &&
            item.boundingBox !== undefined &&
            boundingBox === null,
          isIncorrect:
            typeof item.isIncorrect === 'boolean' ? item.isIncorrect : null,
        };
      });
    // 提示词已要求跳过听力题与抄写题；模型漏判时这里按大题标题再剔一次。
    const { kept: problems, skippedSections } =
      excludeListeningAndCopyingProblems(
        parsedProblems,
        parseSkippedSections(result.skippedSections),
      );
    // 「只收错题」口径下整页全对就该返回空数组，不是识别失败；
    // 「整页全部」口径下空结果且没有跳过说明，才说明这一页没读出内容。
    if (
      problems.length === 0 &&
      skippedSections.length === 0 &&
      scope !== 'incorrect-only'
    ) {
      throw new CloudRequestError(
        'response-shape-invalid',
        '云端未返回任何可识别的题目',
      );
    }
    const groupTitle =
      typeof result.groupTitle === 'string' &&
      result.groupTitle.trim().length > 0
        ? result.groupTitle.trim().slice(0, 120)
        : null;
    return {
      problems,
      groupTitle,
      subject: normalizeRecognizedSubject(result.subject),
      skippedSections,
    };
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
