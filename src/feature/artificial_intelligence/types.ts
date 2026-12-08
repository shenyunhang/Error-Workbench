import type { SkippedSection } from './recognitionFilters';
import type { QuestionType } from './questionType';

export interface ProviderConfiguration {
  identifier: string;
  providerName: string;
  baseUrl: string;
  modelName: string;
  temperature: number;
  promptTemplate: string | null;
  isEnabled: boolean;
  updatedAt: number;
  modifiedByDeviceId: string;
  version: number;
  deletedAt: number | null;
}

export interface CloudRequestOptions {
  baseUrl: string;
  modelName: string;
  apiKey: string;
  temperature: number;
  timeoutMilliseconds: number;
  /** 用户在首页点「取消识别」时中止在途请求，不再空等到超时。 */
  signal?: AbortSignal;
}

export interface ProblemImageInput {
  base64Data: string;
  mimeType: string;
  byteLength: number;
  /** 原图像素尺寸，用于把云端返回的像素坐标换算成归一化坐标。 */
  width?: number | null;
  height?: number | null;
}

export interface StructuredProblemResult {
  stemText: string;
  stemLatex: string;
  answer: string;
  analysis: string;
  knowledgePoints: string[];
  difficulty: number;
  errorCause: string;
  /** 云端在录入时打的题型标签；没给或认不出来为 null，按未标注处理。 */
  questionType: QuestionType | null;
}

/** 归一化坐标，0 到 1，相对于整张图片。 */
export interface NormalizedBoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 录入口径：只收答错的项目，或整页所有可独立判分的项目。 */
export type ProblemCaptureScope = 'incorrect-only' | 'entire-page';

export interface ProblemCandidateResult extends StructuredProblemResult {
  /** 所属大题的标题原文，用来兜底剔除听力题与抄写题；模型没给时为空字符串。 */
  sectionTitle: string;
  boundingBox: NormalizedBoundingBox | null;
  /** true 表示题界需要复核：自动拆分估算、云端给的框过大或互相重叠。 */
  boundingBoxIsEstimated: boolean;
  /** 云端判断是否答错；无法判断时为 null。 */
  isIncorrect: boolean | null;
}

export interface MultipleProblemsResult {
  problems: ProblemCandidateResult[];
  /** 整页或大题标题，用于建立两级题目结构；云端未给出时为 null。 */
  groupTitle: string | null;
  /** 云端判断的学科，已归一成规范名称（例如 Math → 数学）；无法判断时为 null。 */
  subject: string | null;
  /** 按规则跳过的听力 / 抄写大题；problems 为空而这里不为空，表示整页都不需要录入。 */
  skippedSections: SkippedSection[];
}

export interface MistakeDiagnosisResult {
  errorCause: string;
  faultyStep: string;
  suggestion: string;
}

export interface SolutionExplanationResult {
  stepByStepSolution: string;
  keyIdea: string;
}

/** 举一反三：基于原题生成的变式题，写入 generated_variation 并关联原题。 */
export interface GeneratedVariationResult {
  stemText: string;
  answer: string;
  analysis: string;
  knowledgePoints: string[];
  difficulty: number;
}

export interface VariationGenerationResult {
  variations: GeneratedVariationResult[];
}

export interface VariationGenerationInput {
  stemText: string;
  answer: string;
  analysis: string;
  knowledgePoints: string[];
  count: number;
}

/** 首页统计区的薄弱点总结：只把聚合后的数字发往云端，不上传原题或图片。 */
export interface WeakPointSummaryInput {
  statisticsText: string;
}

export interface WeakPointSummaryResult {
  summary: string;
}

export type CloudFailureReason =
  | 'network-unavailable'
  | 'configuration-missing'
  | 'request-failed'
  | 'response-not-json'
  | 'response-shape-invalid'
  | 'cancelled'
  | 'timeout'
  /** 照片请求体还没传完就到了上限，与模型推理超时分开报。 */
  | 'upload-timeout';

export class CloudRequestError extends Error {
  readonly reason: CloudFailureReason;
  readonly statusCode: number | undefined;

  constructor(
    reason: CloudFailureReason,
    message: string,
    statusCode?: number,
  ) {
    super(message);
    this.name = 'CloudRequestError';
    this.reason = reason;
    this.statusCode = statusCode;
  }
}

export interface CloudClient {
  structureProblem(
    options: CloudRequestOptions,
    image: ProblemImageInput,
    supplementaryText?: string,
  ): Promise<StructuredProblemResult>;

  structureMultipleProblems(
    options: CloudRequestOptions,
    image: ProblemImageInput,
    supplementaryText?: string,
    scope?: ProblemCaptureScope,
    /** 本机学科档案名称，列进提示词让模型从中选一个。 */
    subjectNames?: readonly string[],
  ): Promise<MultipleProblemsResult>;

  diagnoseMistake(
    options: CloudRequestOptions,
    input: {
      stemText: string;
      studentAnswer: string;
      referenceAnswer: string;
    },
  ): Promise<MistakeDiagnosisResult>;

  explainSolution(
    options: CloudRequestOptions,
    input: { stemText: string; errorCause: string },
  ): Promise<SolutionExplanationResult>;

  generateVariations(
    options: CloudRequestOptions,
    input: VariationGenerationInput,
  ): Promise<VariationGenerationResult>;

  summarizeWeakPoints(
    options: CloudRequestOptions,
    input: WeakPointSummaryInput,
  ): Promise<WeakPointSummaryResult>;
}
