/// <reference types="node" />
/* 第十三版：题干去编号、去冒号、去 LaTeX 与历史题干迁移的回归。 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanLegacyStemText } from '../src/feature/capture/sectionRequirement';

function readSource(relativePath: string): string {
  return readFileSync(join(__dirname, '..', relativePath), 'utf8').replace(
    /\r\n/g,
    '\n',
  );
}

describe('提示词与解析层不再生成 LaTeX', () => {
  test('版本升到 13，两个结构提示词都不再要求 stemLatex', () => {
    const prompts = readSource('src/feature/artificial_intelligence/prompts.ts');
    expect(prompts).toContain("export const PROMPT_VERSION = '13'");
    expect(prompts).not.toContain('"stemLatex"');
    expect(prompts).toContain('数学公式直接写普通文本');
    expect(prompts).toContain('不要带大题编号');
    expect(prompts).not.toContain('数学公式必须使用 LaTeX');
    expect(prompts).toContain('"stemText": "题干原文，保留题号与选项"');
  });

  test('旧模型仍返回 stemLatex 时解析层忽略', () => {
    expect(
      readSource('src/feature/artificial_intelligence/cloudClient.ts'),
    ).toContain("stemLatex: '',");
    const pipeline = readSource('src/feature/capture/capturePipeline.ts');
    expect(pipeline).toContain(
      '// 公式列保留只为兼容旧库与同步；新录入的候选一律不给 LaTeX。',
    );
    expect(pipeline).toContain("stemLatex: '',");
  });
});

describe('展示层不再显示 LaTeX', () => {
  test('详情页只读题干直接用 stemText，编辑页去掉公式输入框', () => {
    const detail = readSource('src/app/screens/ProblemDetailScreen.tsx');
    expect(detail).toContain('body={detail.stemText}');
    expect(detail).not.toContain('题干公式（LaTeX）');
    expect(detail).not.toContain('${detail.stemText}\\n${detail.stemLatex}');
    expect(detail).toContain("stemLatex: '',");
  });

  test('卷面不再渲染 latex 块，自动图幅只统计题干与答案', () => {
    const document = readSource('src/feature/print/printDocument.ts');
    expect(document).toContain('[text.stemText, text.answer].reduce(');
    expect(document).not.toContain('<div class="latex">');
    expect(document).not.toContain('.latex {');
    expect(
      readSource('src/app/screens/PrintComposerScreen.tsx'),
    ).not.toContain('stemLatex: detail.stemLatex');
  });

  test('Markdown 导出不再输出 latex 代码块，导出说明同步', () => {
    const markdown = readSource('src/feature/export/markdown.ts');
    expect(markdown).not.toContain('renderLatexBlock');
    expect(markdown).not.toContain('```latex');
    expect(
      readSource('src/feature/export/markdownExporter.ts'),
    ).not.toContain('stemLatex: detail.stemLatex');
    expect(
      readSource('src/app/screens/HomeStatisticsSections.tsx'),
    ).not.toContain('含 LaTeX 公式块');
  });
});

describe('历史题干迁移', () => {
  test('清洗规则与拼接口径同源：去题号、冒号换换行', () => {
    expect(cleanLegacyStemText('1.口算。：1+5=')).toBe('口算。\n1+5=');
    expect(cleanLegacyStemText(cleanLegacyStemText('1.口算。：1+5='))).toBe(
      '口算。\n1+5=',
    );
  });

  test('repository 只捞仍带冒号或非空公式列的题目，更新同步元数据并登记日志', () => {
    const repository = readSource('src/data/database/repository.ts');
    const migration = repository
      .split('export function cleanLegacyStemTexts()')[1]
      .split('export interface ErrorCauseCountRow')[0];
    expect(migration).toContain("stem_text LIKE '%：%'");
    expect(migration).toContain("stem_latex IS NOT NULL AND stem_latex <> ''");
    expect(migration).toContain('cleanLegacyStemText(stemText)');
    expect(migration).toContain("stem_text = ?, stem_latex = ''");
    expect(migration).toContain(
      'updated_at = ?, modified_by_device_id = ?,\n        version = version + 1',
    );
    expect(migration).toContain('database.runInTransaction([');
    expect(migration).toContain('...statements,');
    expect(migration).toContain(
      '...buildLocalChangeLogStatements(changeEntries, now),',
    );
    expect(repository).toContain(
      "from '../../feature/capture/sectionRequirement'",
    );
  });

  test('启动初始化调用清洗并返回条数，App 给出提示', () => {
    const migrations = readSource('src/data/database/migrations.ts');
    expect(migrations).toContain('cleanLegacyStemTexts');
    expect(migrations).toContain('cleanedLegacyStemTextCount: number;');
    expect(migrations).toContain(
      'const cleanedLegacyStemTextCount = cleanLegacyStemTexts()',
    );
    expect(readSource('src/app/App.tsx')).toContain(
      'initialization.cleanedLegacyStemTextCount > 0',
    );
  });
});

describe('文档与静态预览口径', () => {
  test('README 与架构文档写明去编号、换行两行、提示词 13 与迁移', () => {
    const readme = readSource('README.md');
    const architecture = readSource('docs/architecture-design.md');
    for (const source of [readme, architecture]) {
      expect(source).toContain('题干去编号');
      expect(source).toContain('cleanLegacyStemTexts()');
      expect(source).toContain('第十三版');
      expect(source).toContain('stem_latex');
    }
    expect(architecture).toContain('**第十三版提示词与公式清退**');
    expect(architecture).toContain('separateSectionRequirementLine()');
    expect(readme).not.toContain('含 LaTeX 公式块');
    expect(readme).toContain('只统计题干与答案');
  });

  test('静态预览第 12 屏题干分两行并说明不再显示公式行', () => {
    const preview = readSource('docs/ui-preview.html');
    expect(preview).toContain('找规律填数<br>(4)');
    expect(preview).toContain('不再显示 LaTeX 公式行');
    expect(preview.match(/<div\b/g)).toHaveLength(
      preview.match(/<\/div>/g)?.length ?? -1,
    );
    expect(preview.match(/class="phone-label"/g)).toHaveLength(15);
    expect(preview.match(/<div class="circular-back">‹<\/div>/g)).toHaveLength(9);
  });
});
