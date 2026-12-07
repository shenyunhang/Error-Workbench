/**
 * 题型标签的纯逻辑层：由云端模型在录入时打标，落库后供错题库按题型分组。
 * 不依赖 React Native、SQLite 或网络，便于单测；旧题与手动录入没有标签时
 * 统一显示「未标注题型」，不猜题型。
 */
export const QUESTION_TYPES = [
  'choice',
  'fill-blank',
  'true-false',
  'calculation',
  'application',
  'solution',
  'other',
] as const;

export type QuestionType = (typeof QUESTION_TYPES)[number];

export const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  choice: '选择题',
  'fill-blank': '填空题',
  'true-false': '判断题',
  calculation: '计算题',
  application: '应用题',
  solution: '解答题',
  other: '其它题型',
};

export const UNLABELED_QUESTION_TYPE_LABEL = '未标注题型';

/** 云端可能给英文枚举、中文标签或带修饰的说法，统一收敛到固定枚举。 */
const QUESTION_TYPE_ALIASES: Readonly<Record<string, QuestionType>> = {
  choice: 'choice',
  选择题: 'choice',
  单选题: 'choice',
  多选题: 'choice',
  不定项选择题: 'choice',
  'fill-blank': 'fill-blank',
  'fill-in-the-blank': 'fill-blank',
  填空题: 'fill-blank',
  看拼音写词语: 'fill-blank',
  看词语写拼音: 'fill-blank',
  'true-false': 'true-false',
  判断题: 'true-false',
  判断对错: 'true-false',
  calculation: 'calculation',
  计算题: 'calculation',
  口算题: 'calculation',
  竖式计算: 'calculation',
  application: 'application',
  应用题: 'application',
  解决问题: 'application',
  solution: 'solution',
  解答题: 'solution',
  简答题: 'solution',
  证明题: 'solution',
  other: 'other',
  其它: 'other',
  其它题型: 'other',
  其他题型: 'other',
};

export function normalizeQuestionType(value: unknown): QuestionType | null {
  if (typeof value !== 'string') {
    return null;
  }
  const normalized = value.trim().toLowerCase();
  if (normalized.length === 0) {
    return null;
  }
  const direct = QUESTION_TYPES.find(
    type => type === normalized || QUESTION_TYPE_LABELS[type] === value.trim(),
  );
  if (direct !== undefined) {
    return direct;
  }
  return QUESTION_TYPE_ALIASES[normalized] ??
    QUESTION_TYPE_ALIASES[value.trim()] ??
    null;
}

/** 分组标题与详情页都用它：null / 空串 / 未知值一律显示未标注。 */
export function describeQuestionType(value: string | null | undefined): string {
  const type = normalizeQuestionType(value);
  return type === null
    ? UNLABELED_QUESTION_TYPE_LABEL
    : QUESTION_TYPE_LABELS[type];
}
