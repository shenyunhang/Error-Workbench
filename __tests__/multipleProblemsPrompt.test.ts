import {
  PROMPT_VERSION,
  STRUCTURE_MULTIPLE_PROBLEMS_SYSTEM_PROMPT,
  buildMultipleProblemsUserPrompt,
} from '../src/feature/artificial_intelligence/prompts';

describe('第四版整页多题识别提示词', () => {
  it('版本号升到 4，已入库结果可据此追溯', () => {
    expect(PROMPT_VERSION).toBe('4');
  });

  it('系统提示明确最小判分单位、逐格题界与禁止合并', () => {
    const prompt = STRUCTURE_MULTIPLE_PROBLEMS_SYSTEM_PROMPT;
    expect(prompt).toContain('可独立作答、可独立判分的最小单位');
    expect(prompt).toContain('每个格子');
    expect(prompt).toContain('绝对禁止用分号、顿号、编号');
    expect(prompt).toContain('不要给整页的大框');
    expect(prompt).toContain('isIncorrect');
    expect(prompt).toContain('groupTitle');
  });

  it('只收错题口径明确排除答对的项目', () => {
    expect(buildMultipleProblemsUserPrompt('incorrect-only')).toContain(
      '答对的项目不要输出',
    );
  });

  it('整页口径要求包括答对的项目且不遗漏格子', () => {
    const prompt = buildMultipleProblemsUserPrompt('entire-page');
    expect(prompt).toContain('包括学生答对的');
    expect(prompt).toContain('不要遗漏任何格子');
  });

  it('补充文字拼在口径规则之后，没有补充时不出现空标题', () => {
    const withExtra = buildMultipleProblemsUserPrompt(
      'incorrect-only',
      '  只整理打叉的  ',
    );
    expect(withExtra).toContain('补充信息：只整理打叉的');
    expect(withExtra.indexOf('答对的项目不要输出')).toBeLessThan(
      withExtra.indexOf('补充信息'),
    );
    expect(buildMultipleProblemsUserPrompt('incorrect-only', '  ')).not.toContain(
      '补充信息',
    );
  });
});
