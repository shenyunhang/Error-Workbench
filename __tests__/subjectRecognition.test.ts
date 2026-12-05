import {
  describeSubjectRecognition,
  listSubjectNamesForPrompt,
  normalizeRecognizedSubject,
  resolveRecognizedSubjectId,
} from '../src/feature/capture/subjectRecognition';

const SUBJECTS = [
  { id: 'default-subject-chinese', name: '语文' },
  { id: 'default-subject-mathematics', name: '数学' },
  { id: 'default-subject-english', name: '英语' },
];

describe('识别学科名归一', () => {
  it('去掉「学科：」前缀与括号里的年级说明', () => {
    expect(normalizeRecognizedSubject('学科：数学（一年级）')).toBe('数学');
    expect(normalizeRecognizedSubject('Subject: English')).toBe('英语');
    expect(normalizeRecognizedSubject('  语文  ')).toBe('语文');
  });

  it('英文与常见别名归一成规范学科名', () => {
    expect(normalizeRecognizedSubject('Math')).toBe('数学');
    expect(normalizeRecognizedSubject('mathematics')).toBe('数学');
    expect(normalizeRecognizedSubject('道德与法治')).toBe('政治');
    expect(normalizeRecognizedSubject('道法')).toBe('政治');
  });

  it('无法判断与空值返回 null', () => {
    for (const value of ['', '   ', '未知', 'unknown', null, undefined, 3]) {
      expect(normalizeRecognizedSubject(value)).toBeNull();
    }
  });

  it('不认识的学科名原样保留并截断', () => {
    expect(normalizeRecognizedSubject('音乐')).toBe('音乐');
    expect(normalizeRecognizedSubject('一'.repeat(50))).toHaveLength(20);
  });
});

describe('识别学科对到学科档案', () => {
  it('同名与同义写法都能对上', () => {
    expect(resolveRecognizedSubjectId('数学', SUBJECTS)).toBe(
      'default-subject-mathematics',
    );
    expect(resolveRecognizedSubjectId('Math', SUBJECTS)).toBe(
      'default-subject-mathematics',
    );
    expect(resolveRecognizedSubjectId('英语（三年级）', SUBJECTS)).toBe(
      'default-subject-english',
    );
  });

  it('档案被改名成「小学数学」时按包含关系对上', () => {
    expect(
      resolveRecognizedSubjectId('数学', [
        { id: 'custom-math', name: '小学数学' },
        { id: 'custom-chinese', name: '语文' },
      ]),
    ).toBe('custom-math');
  });

  it('多个档案都包含同一名称时不猜，返回 null', () => {
    expect(
      resolveRecognizedSubjectId('语文', [
        { id: 'a', name: '一年级语文' },
        { id: 'b', name: '二年级语文' },
      ]),
    ).toBeNull();
  });

  it('识别不出或档案里没有时返回 null，调用方保留当前学科', () => {
    expect(resolveRecognizedSubjectId(null, SUBJECTS)).toBeNull();
    expect(resolveRecognizedSubjectId('音乐', SUBJECTS)).toBeNull();
    expect(resolveRecognizedSubjectId('数学', [])).toBeNull();
  });
});

describe('提示词里的候选项与校对页说明', () => {
  it('用档案名称去重，空档案时退回九门内置学科', () => {
    expect(
      listSubjectNamesForPrompt([
        { id: 'a', name: '语文' },
        { id: 'b', name: '语文 ' },
        { id: 'c', name: '数学' },
      ]),
    ).toEqual(['语文', '数学']);
    expect(listSubjectNamesForPrompt([])).toHaveLength(9);
  });

  it('对上档案与对不上档案给不同说明', () => {
    expect(describeSubjectRecognition('数学', 'default-subject-mathematics')).toBe(
      '已按照片内容自动识别为「数学」，如不对可在下面改选。',
    );
    expect(describeSubjectRecognition('音乐', null)).toContain(
      '学科档案里没有对应项',
    );
    expect(describeSubjectRecognition(null, null)).toBeNull();
  });
});
