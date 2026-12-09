import {
  PROMPT_VERSION,
  STRUCTURE_MULTIPLE_PROBLEMS_SYSTEM_PROMPT,
  buildMultipleProblemsUserPrompt,
} from '../src/feature/artificial_intelligence/prompts';

describe('整页多题识别提示词', () => {
  it('版本号为 13（第十三版不再要求题干公式字段），已入库结果可据此追溯', () => {
    expect(PROMPT_VERSION).toBe('13');
  });

  it('不再要求 stemLatex 字段，也不让模型输出 LaTeX 定界符', () => {
    const prompt = STRUCTURE_MULTIPLE_PROBLEMS_SYSTEM_PROMPT;
    expect(prompt).not.toContain('"stemLatex"');
    expect(prompt).toContain('数学公式直接写普通文本');
    expect(prompt).toContain('不要带大题编号');
  });

  it('每个 problem 都要给固定枚举里的题型标签', () => {
    const prompt = STRUCTURE_MULTIPLE_PROBLEMS_SYSTEM_PROMPT;
    expect(prompt).toContain('"questionType"');
    expect(prompt).toContain('选择题、填空题、判断题、计算题、应用题、解答题、其它题型');
    expect(prompt).toContain('每个 problem 都要给，不要留空');
  });

  it('要求先判断学科，并把跳过的大题写进 skippedSections', () => {
    const prompt = STRUCTURE_MULTIPLE_PROBLEMS_SYSTEM_PROMPT;
    expect(prompt).toContain('"subject"');
    expect(prompt).toContain('skippedSections');
    expect(prompt).toContain('sectionTitle');
  });

  it('听力题整个大题不录入，听写不算听力题', () => {
    const prompt = STRUCTURE_MULTIPLE_PROBLEMS_SYSTEM_PROMPT;
    expect(prompt).toContain('听力题一律不录入');
    expect(prompt).toContain('Listen and');
    expect(prompt).toContain('「听写」');
  });

  it('抄写题不录入，但看拼音写词语与组词照常录入', () => {
    const prompt = STRUCTURE_MULTIPLE_PROBLEMS_SYSTEM_PROMPT;
    expect(prompt).toContain('抄写题一律不录入');
    expect(prompt).toContain('看拼音写词语');
    expect(prompt).toContain('组词');
    expect(prompt).toContain('只跳过照抄的那部分');
  });

  it('选择题选项必须与题干在同一道题里，不拆成单独题目', () => {
    expect(STRUCTURE_MULTIPLE_PROBLEMS_SYSTEM_PROMPT).toContain(
      '不能把选项拆成单独的题目',
    );
  });

  it('横置或倒置的照片按原照片坐标系给题界', () => {
    expect(STRUCTURE_MULTIPLE_PROBLEMS_SYSTEM_PROMPT).toContain('倒置');
    expect(STRUCTURE_MULTIPLE_PROBLEMS_SYSTEM_PROMPT).toContain(
      '不要按旋转后的方向换算',
    );
  });

  it('系统提示明确最小判分单位、逐格题界与禁止合并', () => {
    const prompt = STRUCTURE_MULTIPLE_PROBLEMS_SYSTEM_PROMPT;
    expect(prompt).toContain('可独立作答、可独立判分的最小单位');
    expect(prompt).toContain('每个待答项目');
    expect(prompt).toContain('绝对禁止用分号、顿号、编号');
    expect(prompt).toContain('不要给整页的大框');
    expect(prompt).toContain('isIncorrect');
    expect(prompt).toContain('groupTitle');
  });

  it('禁止把自我推敲过程写进解析字段，避免裸换行破坏 JSON', () => {
    const prompt = STRUCTURE_MULTIPLE_PROBLEMS_SYSTEM_PROMPT;
    expect(prompt).toContain('不要写「不对」「我再看看」「重新看」这类自我推敲过程');
    expect(prompt).toContain('也不要在字段里换行');
  });

  it('词语格按词拆而不是按单字拆，避免把「爸爸」算成两道题', () => {
    const prompt = STRUCTURE_MULTIPLE_PROBLEMS_SYSTEM_PROMPT;
    expect(prompt).toContain('并排的两个音节格属于同一道题');
    expect(prompt).toContain('不要再按单字或单个音节拆开');
  });

  it('编号小题整行一道题，行内多个空格不按数字逐个拆', () => {
    const prompt = STRUCTURE_MULTIPLE_PROBLEMS_SYSTEM_PROMPT;
    expect(prompt).toContain('带编号的小题以「一整行」为一道题');
    expect(prompt).toContain('这条优先于「按每个待答项目拆」');
    expect(prompt).toContain('「(1) 8、9、__、12、__」是一道找规律填数题');
    expect(prompt).toContain('绝对不要按数字或按空格逐个拆成碎题');
    expect(prompt).toContain('也不要把不同编号的行合并成一道题');
    expect(prompt).toContain('同一编号行内的多个空格写在同一道里不算合并多个项目');
    expect(prompt).toContain('编号小题的框要左右贴住该行外沿');
    expect(prompt).toContain('禁止只框住单个数字或单个空格');
  });

  it('题界包住题干与答题格，密集格子仍逐格给框不跨行不跨列', () => {
    const prompt = STRUCTURE_MULTIPLE_PROBLEMS_SYSTEM_PROMPT;
    expect(prompt).toContain('题干与待答格子都要包在里面');
    expect(prompt).toContain('上下边缘贴住该项目整题区域的外沿');
    expect(prompt).toContain('上方的一行拼音是题干');
    expect(prompt).toContain('下方的词语是题干');
    expect(prompt).toContain('只框答题格而把题干留在外面同样算错');
    expect(prompt).toContain('不要框到上下相邻的行或左右相邻的列');
    expect(prompt).toContain('密集排列的田字格、方格、词语格要逐格给框');
    expect(prompt).not.toContain('框的上下边缘要覆盖该题目整行文字');
  });

  it('明确要求归一化小数坐标，并禁止把页边横线当成题目区域', () => {
    const prompt = STRUCTURE_MULTIPLE_PROBLEMS_SYSTEM_PROMPT;
    expect(prompt).toContain('0 到 1 的归一化小数');
    expect(prompt).toContain('禁止使用百分比、像素或 0 到 1000 的整数网格');
    expect(prompt).toContain('不要给只框住一条下划线的小框');
    expect(prompt).toContain('页边、横线、装订线');
    expect(prompt).toContain('以缩短生成时间');
  });

  it('只收错题口径明确排除答对的项目', () => {
    expect(buildMultipleProblemsUserPrompt('incorrect-only')).toContain(
      '答对的项目不要输出',
    );
  });

  it('用户提示列出可选学科并重申听力、抄写不录入', () => {
    const prompt = buildMultipleProblemsUserPrompt('incorrect-only', undefined, [
      '语文',
      '数学',
    ]);
    expect(prompt).toContain('可选学科：语文、数学');
    expect(prompt).toContain('听力题和抄写题不要放进 problems');
    // 不传学科档案时不出现空的可选清单。
    expect(buildMultipleProblemsUserPrompt('incorrect-only')).not.toContain(
      '可选学科',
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
