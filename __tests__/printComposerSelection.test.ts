/// <reference types="node" />
/* 组卷页：题图大小可调、题目清单可勾选，打印只吃勾选题。 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const REPOSITORY_ROOT = join(__dirname, '..');
function readSource(relativePath: string): string {
  return readFileSync(join(REPOSITORY_ROOT, relativePath), 'utf8');
}

const composerSource = readSource('src/app/screens/PrintComposerScreen.tsx');
const documentSource = readSource('src/feature/print/printDocument.ts');
const previewSource = readSource('docs/ui-preview.html');

describe('题图大小档位', () => {
  test('纯逻辑层给固定档 mm 上限，默认自动档', () => {
    expect(documentSource).toContain("export type FigureSize = 'auto' | 'small' | 'medium' | 'large'");
    expect(documentSource).toContain("small: { maxWidth: 55, maxHeight: 30 }");
    expect(documentSource).toContain("figureSize: 'auto'");
    expect(documentSource).toContain('export function computeFigureWidthMm(');
    expect(documentSource).not.toContain('max-width: 170mm');
  });

  test('自动档按题干与答案字数逐题给预算，保留题界比例', () => {
    expect(documentSource).toContain('export function countFigureSizingCharacters(');
    expect(documentSource).toContain('export function computeAutomaticFigureLimitsMm(');
    expect(documentSource).toContain('export function resolveFigureLimits(');
    expect(documentSource).toContain('AUTOMATIC_FIGURE_MAXIMUM_LIMITS_MM = FIGURE_SIZE_LIMITS_MM.medium');
    expect(documentSource).toContain('maxWidth: 40');
    expect(documentSource).toContain('text.stemText, text.answer');
    expect(documentSource).toContain('Math.min(limits.maxWidth, limits.maxHeight * ratio)');
    for (const call of [
      'resolveFigureLimits(options.figureSize, problem)',
    ]) {
      expect(documentSource.split(call).length - 1).toBe(2);
    }
  });

  test('组卷页可切四档并说明自动规则', () => {
    expect(composerSource).toContain('FIGURE_SIZE_LABELS');
    expect(composerSource).toContain('AUTOMATIC_FIGURE_MAXIMUM_LIMITS_MM');
    expect(composerSource).toContain('AUTOMATIC_FIGURE_MINIMUM_LIMITS_MM');
    expect(composerSource).toContain('resolveFigureLimits');
    expect(composerSource).toContain('题图大小');
    expect(composerSource).toContain("updateOption('figureSize', key)");
    expect(composerSource).toContain('按题干与答案字数逐题调整');
    expect(composerSource).toContain('原图与空白题图都保留原始比例');
    expect(composerSource).toContain('小档让一页排下更多题');
    const block = composerSource
      .split('{options.includeImages ? (')[1]
      .split('<ToggleRow')[0];
    expect(block).toContain('FIGURE_SIZE_LABELS');
    expect(block).toContain('MessageText');
  });
});

describe('题目清单可勾选', () => {
  test('默认全部入选，重新进入页面清空排除集合', () => {
    expect(composerSource).toContain('excludedIdentifiers');
    expect(composerSource).toContain('setExcludedIdentifiers(new Set())');
    expect(composerSource).toContain('题目清单里被取消勾选的题');
  });

  test('打印与计数都基于勾选题，编号连续', () => {
    expect(composerSource).toContain(
      'orderedDetails.filter(detail => !excludedIdentifiers.has(detail.identifier))',
    );
    expect(composerSource).toContain('printIndexByIdentifier');
    const print = composerSource
      .split('const handlePrint = useCallback')[1]
      .split('const templateDescription')[0];
    expect(print).toContain('selectedDetails.length === 0');
    expect(print).toContain('selectedDetails');
    expect(print).not.toContain('details\n          .slice');
    expect(composerSource).toContain('selectedDetails.length === 0 || !isDocumentPrinterAvailable()');
    expect(composerSource).toContain(
      '已选 ${selectedDetails.length} 题 · 筛选后 ${orderedDetails.length} 题可选 · 带入 ${details.length} 题',
    );
  });

  test('点卡片切换勾选，全选 / 全不选可用', () => {
    expect(composerSource).toContain('toggleProblemSelection');
    expect(composerSource).toContain('onPress={toggleProblemSelection}');
    expect(composerSource).toContain('onPress={() => onPress(detail.identifier)}');
    expect(composerSource).toContain('const problemRows = useMemo(');
    expect(composerSource).toContain('applicationStyles.selectionMark');
    expect(composerSource).toContain('label={isAllSelected ? \'全不选\' : \'全选\'}');
    expect(composerSource).toContain('handleToggleAll');
    expect(composerSource).toContain("label={printIndex === undefined ? '不入卷' : `第 ${printIndex + 1} 题`}");
    expect(composerSource).toContain('printIndex !== undefined && printIndex >= MAXIMUM_PRINT_PROBLEM_COUNT');
  });
});

test('静态预览同步题图档位与题目勾选', () => {
  const printPreview = previewSource
    .split('<p class="phone-label">12 / 组卷打印')[1]
    .split('<p class="phone-label">13 /')[0];
  expect(printPreview).toContain('题图大小');
  expect(printPreview).toContain('自动');
  expect(printPreview).toContain('文字越多图越小');
  expect(printPreview).toContain('小');
  expect(printPreview).toContain('题目清单');
  expect(printPreview).toContain('✓');
  expect(printPreview).toContain('全部时间');
  expect(printPreview).toContain('近 7 天');
  expect(printPreview).toContain('近 30 天');
  expect(printPreview).toContain('按题型');
  expect(printPreview).toContain('筛掉的题不入卷');
});
