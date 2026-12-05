import {
  classifyExcludedProblem,
  classifyExcludedSection,
  describeSkippedSectionReason,
  describeSkippedSections,
  excludeListeningAndCopyingProblems,
  mergeSkippedSections,
  parseSkippedSections,
} from '../src/feature/artificial_intelligence/recognitionFilters';

describe('听力题与抄写题的识别规则', () => {
  it('听力大题标题按常见指令词判定', () => {
    for (const title of [
      'I. Listen and tick（听录音，在听到的图片下面打“√”）',
      'II. Listen and number',
      'III. 听音选择',
      '听力部分（30 分）',
      '4. 听一听，选出正确的答语',
    ]) {
      expect(classifyExcludedSection(title)).toBe('listening');
    }
  });

  it('抄写大题标题按描红、临写等指令词判定', () => {
    for (const title of [
      '一、抄写下面的词语',
      '按笔顺描红',
      '临写生字',
      'Copy the sentences.',
    ]) {
      expect(classifyExcludedSection(title)).toBe('copying');
    }
  });

  it('看拼音写词语、看词语写拼音、组词、听写都不是要跳过的题型', () => {
    for (const title of [
      '看拼音，写词语',
      '看词语，写拼音',
      '组词',
      '读一读，写一写',
      '听写词语',
      'Read and choose.',
    ]) {
      expect(classifyExcludedSection(title)).toBeNull();
    }
  });

  it('题干里出现普通单词 listen 不会误判，明确指令才判定', () => {
    expect(
      classifyExcludedProblem({
        sectionTitle: 'Read and choose.',
        stemText: 'Tom likes to listen to music in the evening.',
      }),
    ).toBeNull();
    expect(
      classifyExcludedProblem({
        sectionTitle: '',
        stemText: 'Listen and tick the picture you hear.',
      }),
    ).toBe('listening');
    expect(
      classifyExcludedProblem({
        sectionTitle: '',
        stemText: '请抄写下面的句子。',
      }),
    ).toBe('copying');
  });
});

describe('跳过清单的解析与合并', () => {
  it('解析模型返回的 skippedSections 并归一理由', () => {
    expect(
      parseSkippedSections([
        { title: 'Listen and tick', reason: 'listening', itemCount: 4 },
        { title: '听录音标号', reason: '听力', itemCount: 3 },
        { title: '抄写生字', reason: 'COPYING' },
        { title: '无关条目', reason: 'other' },
        'not-an-object',
      ]),
    ).toEqual([
      { title: 'Listen and tick', reason: 'listening', itemCount: 4 },
      { title: '听录音标号', reason: 'listening', itemCount: 3 },
      { title: '抄写生字', reason: 'copying', itemCount: null },
    ]);
  });

  it('没有跳过清单时返回空数组，不抛错', () => {
    expect(parseSkippedSections(undefined)).toEqual([]);
    expect(parseSkippedSections({ title: 'x' })).toEqual([]);
  });

  it('同一大题同一理由合并并累加小题数', () => {
    expect(
      mergeSkippedSections([
        { title: 'Listen and tick', reason: 'listening', itemCount: 2 },
        { title: 'Listen and tick', reason: 'listening', itemCount: 3 },
        { title: 'Listen and tick', reason: 'copying', itemCount: null },
      ]),
    ).toEqual([
      { title: 'Listen and tick', reason: 'listening', itemCount: 5 },
      { title: 'Listen and tick', reason: 'copying', itemCount: null },
    ]);
  });
});

describe('模型漏判时的兜底剔除', () => {
  const problems = [
    { sectionTitle: 'I. Listen and tick', stemText: '1. A. cat B. dog' },
    { sectionTitle: '二、看拼音写词语', stemText: 'xiǎo niǎo' },
    { sectionTitle: '三、抄写词语', stemText: '春天' },
    { sectionTitle: '二、看拼音写词语', stemText: 'huā duǒ' },
  ];

  it('按所属大题剔除听力与抄写小题，并统计跳过数量', () => {
    const outcome = excludeListeningAndCopyingProblems(problems, []);
    expect(outcome.kept.map(item => item.stemText)).toEqual([
      'xiǎo niǎo',
      'huā duǒ',
    ]);
    expect(outcome.skippedSections).toEqual([
      { title: 'I. Listen and tick', reason: 'listening', itemCount: 1 },
      { title: '三、抄写词语', reason: 'copying', itemCount: 1 },
    ]);
  });

  it('与模型自己报告的跳过清单合并，同一大题不重复列出', () => {
    const outcome = excludeListeningAndCopyingProblems(problems, [
      { title: 'I. Listen and tick', reason: 'listening', itemCount: 4 },
    ]);
    expect(outcome.skippedSections).toEqual([
      { title: 'I. Listen and tick', reason: 'listening', itemCount: 5 },
      { title: '三、抄写词语', reason: 'copying', itemCount: 1 },
    ]);
  });

  it('没有需要剔除的小题时保持原样', () => {
    const kept = [{ sectionTitle: '看拼音写词语', stemText: 'tiān' }];
    expect(excludeListeningAndCopyingProblems(kept).kept).toEqual(kept);
  });
});

describe('跳过说明的文案', () => {
  it('逐条说明理由、标题与题数', () => {
    expect(
      describeSkippedSections([
        { title: 'Listen and tick', reason: 'listening', itemCount: 4 },
        { title: '抄写生字', reason: 'copying', itemCount: null },
      ]),
    ).toBe(
      '按规则不录入听力题和抄写题，已跳过：听力「Listen and tick」 4 题；抄写「抄写生字」',
    );
  });

  it('没有跳过内容时返回 null，标题为空时不出现空括号', () => {
    expect(describeSkippedSections([])).toBeNull();
    expect(
      describeSkippedSections([
        { title: '', reason: 'listening', itemCount: null },
      ]),
    ).toBe('按规则不录入听力题和抄写题，已跳过：听力');
  });

  it('理由的中文标签固定', () => {
    expect(describeSkippedSectionReason('listening')).toBe('听力');
    expect(describeSkippedSectionReason('copying')).toBe('抄写');
  });
});
