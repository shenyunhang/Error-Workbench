import {
  ERROR_CAUSE_CATEGORIES,
  UNCATEGORIZED_ERROR_CAUSE_LABEL,
  buildErrorCauseDistribution,
  classifyErrorCause,
  describeErrorCauseCategory,
  isErrorCauseCategory,
  parseErrorCauseCategory,
} from '../src/feature/error_cause/errorCauseCategory';

describe('结构化错因分类', () => {
  it('固定七类，键与标签都不重复', () => {
    expect(ERROR_CAUSE_CATEGORIES).toHaveLength(7);
    expect(new Set(ERROR_CAUSE_CATEGORIES.map(item => item.key)).size).toBe(7);
    expect(new Set(ERROR_CAUSE_CATEGORIES.map(item => item.label)).size).toBe(
      7,
    );
  });

  it('只接受已定义的分类键，其余一律视为未归类', () => {
    expect(isErrorCauseCategory('calculation')).toBe(true);
    expect(isErrorCauseCategory('Calculation')).toBe(false);
    expect(parseErrorCauseCategory('unknown')).toBeNull();
    expect(parseErrorCauseCategory(null)).toBeNull();
    expect(parseErrorCauseCategory('memory')).toBe('memory');
  });

  it('未归类显示为「未归类」', () => {
    expect(describeErrorCauseCategory(null)).toBe(
      UNCATEGORIZED_ERROR_CAUSE_LABEL,
    );
    expect(describeErrorCauseCategory('reading')).toBe('审题偏差');
  });

  it('模型按提示词以分类标签开头时直接采用该标签', () => {
    expect(classifyErrorCause('计算失误：进位时漏加 1')).toBe('calculation');
    expect(classifyErrorCause('概念不清：把概念和计算混在一起')).toBe(
      'concept',
    );
  });

  it('没有标签前缀时按关键词归类，审题优先于计算', () => {
    expect(classifyErrorCause('没看清题目条件，把单位看错了，还算错了')).toBe(
      'reading',
    );
    expect(classifyErrorCause('竖式进位算错')).toBe('calculation');
    expect(classifyErrorCause('公式记错了')).toBe('memory');
  });

  it('有文字但无法判断时归「其他」，空文本不伪造分类', () => {
    expect(classifyErrorCause('不知道为什么')).toBe('other');
    expect(classifyErrorCause('   ')).toBeNull();
    expect(classifyErrorCause(null)).toBeNull();
  });

  it('分布按固定顺序输出，省略 0 值，未归类排最后，比例以总数为分母', () => {
    const distribution = buildErrorCauseDistribution([
      { category: null, count: 2 },
      { category: 'calculation', count: 3 },
      { category: 'concept', count: 5 },
      { category: 'memory', count: 0 },
    ]);
    expect(distribution.map(entry => entry.label)).toEqual([
      '概念不清',
      '计算失误',
      '未归类',
    ]);
    expect(distribution[0].ratio).toBeCloseTo(0.5);
    expect(distribution[2].ratio).toBeCloseTo(0.2);
  });

  it('没有题目时分布为空', () => {
    expect(buildErrorCauseDistribution([])).toEqual([]);
  });
});
