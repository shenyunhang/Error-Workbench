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
}

export interface ProblemImageInput {
  base64Data: string;
  mimeType: string;
  byteLength: number;
}

export interface StructuredProblemResult {
  stemText: string;
  stemLatex: string;
  answer: string;
  analysis: string;
  knowledgePoints: string[];
  difficulty: number;
  errorCause: string;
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

export type CloudFailureReason =
  | 'network-unavailable'
  | 'configuration-missing'
  | 'request-failed'
  | 'response-not-json'
  | 'response-shape-invalid';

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
}
