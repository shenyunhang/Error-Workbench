/// <reference types="node" />
/* 校对页候选题默认折叠：只展开正在编辑的题，勾选不依赖展开。 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const REPOSITORY_ROOT = join(__dirname, '..');
function readSource(relativePath: string): string {
  return readFileSync(join(REPOSITORY_ROOT, relativePath), 'utf8');
}

const reviewSource = readSource('src/app/screens/CaptureReviewScreen.tsx');
const stylesSource = readSource('src/app/styles.ts');
const previewSource = readSource('docs/ui-preview.html');

describe('候选题默认折叠', () => {
  test('展开标识初始为空', () => {
    expect(reviewSource).toContain(
      'const [expandedIdentifiers, setExpandedIdentifiers]',
    );
    expect(reviewSource).toContain('readonly string[]');
    expect(reviewSource).toContain('>([])');
    expect(reviewSource).toContain(
      'const isExpanded = expandedIdentifiers.includes(identifier)',
    );
    expect(reviewSource).toContain('if (!isExpanded) {');
    expect(stylesSource).toContain('candidateCollapseTarget: { flex: 1, gap: 2 }');
  });

  test('折叠行给出题号与题干摘要，点整行展开', () => {
    const collapseBlock = reviewSource
      .split('if (!isExpanded) {')[1]
      .split('const canSplit =')[0];
    expect(collapseBlock).toContain('applicationStyles.candidateCollapseTarget');
    expect(collapseBlock).toContain('onPress={() => toggleCandidateExpanded(identifier)}');
    expect(collapseBlock).toContain('stemSummary');
    expect(collapseBlock).toContain('▸ 展开编辑题干、答案与题界');
    expect(collapseBlock).toContain('numberOfLines={1}');
  });

  test('折叠态仍能直接勾选，题界需复核会在折叠行标记', () => {
    const collapseBlock = reviewSource
      .split('if (!isExpanded) {')[1]
      .split('const canSplit =')[0];
    expect(collapseBlock).toContain('isSelected: !candidate.isSelected');
    expect(collapseBlock).toContain('candidate.boundingBoxIsEstimated');
    expect(collapseBlock).toContain('题界需要复核，展开后可重画');
    expect(collapseBlock).not.toContain('<TextField');
  });

  test('展开与收起共用同一个切换函数，删除时清掉展开标识', () => {
    const toggle = reviewSource
      .split('const toggleCandidateExpanded = useCallback')[1]
      .split('/** 图片上的 ✕')[0];
    expect(toggle).toContain('current.includes(identifier)');
    expect(toggle).toContain('current.filter(item => item !== identifier)');
    expect(toggle).toContain('[...current, identifier]');
    const collapseButton = reviewSource
      .split('label="收起"')[1]
      .split('/>')[0];
    expect(collapseButton).toContain(
      'onPress={() => toggleCandidateExpanded(identifier)}',
    );
    const deleteHandler = reviewSource
      .split('const handleDeleteCandidate = useCallback')[1]
      .split('/** 图片上的 ✕')[0];
    expect(deleteHandler).toContain('setExpandedIdentifiers(');
  });

  test('页面说明写明默认折叠与折叠态可勾选', () => {
    expect(reviewSource).toContain('候选题默认折叠成一行');
    expect(reviewSource).toContain('在折叠时也能直接切换');
  });
});

test('静态预览同步折叠行与收起按钮', () => {
  const reviewPreview = previewSource
    .split('<p class="phone-label">04 / 识别结果校对')[1]
    .split('<p class="phone-label">05 /')[0];
  expect(reviewPreview).toContain('▸ 展开编辑题干、答案与题界');
  expect(reviewPreview).toContain('>收起</span>');
});
