/**
 * 结构化错因（schema 6 的 problem.error_cause_category）。
 *
 * 云端诊断与录入识别返回的是自由文本错因，界面筛选、统计分布和组卷模板需要
 * 可枚举的分类，因此在写库时按关键词把文本归入固定分类。自动归类只填空值：
 * 入库时、云端诊断时、升级到 schema 6 的一次性回填时，列已有值就不覆盖，
 * 用户在详情页手动选择的分类因此始终优先。列值为 null 表示尚未归类。
 */
export type ErrorCauseCategory =
  | 'concept'
  | 'calculation'
  | 'reading'
  | 'method'
  | 'careless'
  | 'memory'
  | 'other';

export type ErrorCauseTone =
  | 'primary'
  | 'success'
  | 'warning'
  | 'danger'
  | 'info'
  | 'neutral';

export interface ErrorCauseCategoryDefinition {
  key: ErrorCauseCategory;
  label: string;
  description: string;
  tone: ErrorCauseTone;
  /** 命中任一关键词即归入该分类；按 ERROR_CAUSE_MATCH_ORDER 的顺序判定。 */
  keywords: readonly string[];
}

export const ERROR_CAUSE_CATEGORIES: readonly ErrorCauseCategoryDefinition[] = [
  {
    key: 'concept',
    label: '概念不清',
    description: '定义、性质或原理理解有误',
    tone: 'danger',
    keywords: ['概念', '定义', '混淆', '原理', '性质', '理解错误', '理解有误', '定理'],
  },
  {
    key: 'calculation',
    label: '计算失误',
    description: '运算、进退位、符号或化简出错',
    tone: 'warning',
    keywords: ['计算', '算错', '运算', '进位', '退位', '口算', '符号错', '化简', '约分'],
  },
  {
    key: 'reading',
    label: '审题偏差',
    description: '看错条件、漏看要求或误解题意',
    tone: 'info',
    keywords: ['审题', '题意', '看错', '漏看', '条件', '读题', '问的是'],
  },
  {
    key: 'method',
    label: '方法不当',
    description: '思路、解法或步骤选择不合适',
    tone: 'primary',
    keywords: ['方法', '思路', '解法', '策略', '步骤不当', '方法选择', '没有思路'],
  },
  {
    key: 'careless',
    label: '粗心大意',
    description: '抄错、漏写、笔误等非知识性失误',
    tone: 'neutral',
    keywords: ['粗心', '马虎', '抄错', '笔误', '漏写', '书写', '写错', '大意'],
  },
  {
    key: 'memory',
    label: '记忆遗漏',
    description: '字词、拼写、公式或知识点没记牢',
    tone: 'success',
    keywords: [
      '记忆',
      '遗忘',
      '忘记',
      '记不',
      '背诵',
      '默写',
      '拼写',
      '拼音',
      '声调',
      '字形',
      '错别字',
      '生字',
      '单词',
      '公式记',
    ],
  },
  {
    key: 'other',
    label: '其他',
    description: '暂不属于以上分类',
    tone: 'neutral',
    keywords: [],
  },
];

/**
 * 判定顺序：先看标签原文（云端诊断提示词要求以标签开头），再按「更具体的
 * 现象优先」匹配关键词。「概念」类关键词最宽泛（「理解」几乎处处出现），放最后。
 */
const ERROR_CAUSE_MATCH_ORDER: readonly ErrorCauseCategory[] = [
  'reading',
  'calculation',
  'careless',
  'memory',
  'method',
  'concept',
];

const DEFINITION_BY_KEY = new Map<ErrorCauseCategory, ErrorCauseCategoryDefinition>(
  ERROR_CAUSE_CATEGORIES.map(definition => [definition.key, definition]),
);

export function isErrorCauseCategory(value: unknown): value is ErrorCauseCategory {
  return (
    typeof value === 'string' &&
    DEFINITION_BY_KEY.has(value as ErrorCauseCategory)
  );
}

/** 读库时容错：未知值、空串一律视为未归类。 */
export function parseErrorCauseCategory(value: unknown): ErrorCauseCategory | null {
  return isErrorCauseCategory(value) ? value : null;
}

export function getErrorCauseDefinition(
  category: ErrorCauseCategory,
): ErrorCauseCategoryDefinition {
  // DEFINITION_BY_KEY 覆盖联合类型的全部取值，这里一定命中。
  return DEFINITION_BY_KEY.get(category) as ErrorCauseCategoryDefinition;
}

export const UNCATEGORIZED_ERROR_CAUSE_LABEL = '未归类';

export function describeErrorCauseCategory(
  category: ErrorCauseCategory | null,
): string {
  return category === null
    ? UNCATEGORIZED_ERROR_CAUSE_LABEL
    : getErrorCauseDefinition(category).label;
}

/**
 * 把自由文本错因归入固定分类。空文本返回 null（不是「其他」）：
 * 没有错因信息时不应伪造一个分类，统计里会单独显示「未归类」。
 */
export function classifyErrorCause(text: string | null | undefined): ErrorCauseCategory | null {
  const normalized = (text ?? '').trim();
  if (normalized.length === 0) {
    return null;
  }
  const leading = normalized.slice(0, 12);
  for (const definition of ERROR_CAUSE_CATEGORIES) {
    if (definition.key !== 'other' && leading.includes(definition.label)) {
      return definition.key;
    }
  }
  for (const key of ERROR_CAUSE_MATCH_ORDER) {
    const definition = getErrorCauseDefinition(key);
    if (definition.keywords.some(keyword => normalized.includes(keyword))) {
      return key;
    }
  }
  return 'other';
}

export interface ErrorCauseDistributionEntry {
  category: ErrorCauseCategory | null;
  label: string;
  count: number;
  ratio: number;
}

/**
 * 按固定顺序输出分布（含「未归类」），数量为 0 的分类省略；
 * ratio 以全部题数为分母，便于直接画进度条。
 */
export function buildErrorCauseDistribution(
  counts: ReadonlyArray<{ category: ErrorCauseCategory | null; count: number }>,
): ErrorCauseDistributionEntry[] {
  const totals = new Map<ErrorCauseCategory | null, number>();
  for (const entry of counts) {
    totals.set(entry.category, (totals.get(entry.category) ?? 0) + entry.count);
  }
  const total = Array.from(totals.values()).reduce((sum, value) => sum + value, 0);
  const order: Array<ErrorCauseCategory | null> = [
    ...ERROR_CAUSE_CATEGORIES.map(definition => definition.key),
    null,
  ];
  return order
    .map(category => {
      const count = totals.get(category) ?? 0;
      return {
        category,
        label: describeErrorCauseCategory(category),
        count,
        ratio: total === 0 ? 0 : count / total,
      };
    })
    .filter(entry => entry.count > 0);
}
