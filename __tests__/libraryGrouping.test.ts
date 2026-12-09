/// <reference types="node" />
/* 错题库接入分组切换、组默认折叠与搜索命中组自动展开的静态接线。 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const REPOSITORY_ROOT = join(__dirname, '..');
function readSource(relativePath: string): string {
  return readFileSync(join(REPOSITORY_ROOT, relativePath), 'utf8');
}

const librarySource = readSource('src/app/screens/LibraryScreen.tsx');
const composerSource = readSource('src/app/screens/PrintComposerScreen.tsx');
const componentsSource = readSource('src/app/components.tsx');
const groupingSource = readSource('src/feature/library/problemGrouping.ts');
const stylesSource = readSource('src/app/styles.ts');
const previewSource = readSource('docs/ui-preview.html');

describe('错题库分组切换与默认折叠', () => {
  test('接入分组纯逻辑层，默认按时间分组且组默认折叠', () => {
    expect(librarySource).toContain(
      "from '../../feature/library/problemGrouping'",
    );
    expect(librarySource).toContain('buildLibraryRows');
    expect(librarySource).toContain('buildProblemGroups');
    expect(librarySource).toContain('resolveExpandedGroupKeys');
    expect(librarySource).toContain(
      "useState<ProblemGroupingMode>('date')",
    );
    expect(librarySource).toContain('组默认折叠');
    expect(librarySource).toContain(
      'useState<readonly string[]>([])',
    );
  });

  test('三种模式可切换，切换后清空展开状态', () => {
    expect(librarySource).toContain('PROBLEM_GROUPING_MODES.map(mode =>');
    expect(librarySource).toContain('PROBLEM_GROUPING_LABELS[mode]');
    expect(librarySource).toContain(
      'onPress={() => handleGroupingModeChange(mode)}',
    );
    const handler = librarySource
      .split('const handleGroupingModeChange = useCallback')[1]
      .split('const handleToggleGroup = useCallback')[0];
    expect(handler).toContain('setGroupingMode(mode)');
    expect(handler).toContain('setExpandedGroupKeys([])');
    expect(handler).toContain('setSearchCollapsedKeys([])');
    expect(librarySource).toContain("label={isAllGroupsExpanded ? '全部收起' : '全部展开'}");
  });

  test('组标题 + 数量 + 折叠箭头，点整行切换展开', () => {
    expect(librarySource).toContain('<GroupHeader');
    expect(librarySource).toContain('onPress={() => handleToggleGroup(item.key)}');
    expect(componentsSource).toContain('export function GroupHeader(');
    expect(componentsSource).toContain('applicationStyles.libraryGroupHeader');
    expect(componentsSource).toContain("{isExpanded ? '▾' : '▸'}");
    expect(componentsSource).toContain("<Pill label={`${count} 题`}");
    expect(stylesSource).toContain('libraryGroupHeader: {');
    expect(stylesSource).toContain('libraryGroupTitle: { flex: 1');
  });

  test('组卷页复用同一个 GroupHeader 与折叠判定', () => {
    expect(composerSource).toContain('<GroupHeader');
    expect(composerSource).toContain('onPress={() => handleToggleGroup(row.key)}');
    expect(composerSource).toContain('resolveExpandedGroupKeys(');
    expect(composerSource).toContain('handleGroupingModeChange');
    expect(composerSource).toContain("label={isAllGroupsExpanded ? '全部收起' : '全部展开'}");
    expect(composerSource).toContain('折叠只裁剪展示行');
  });

  test('错题库用共享常量并接入时间范围 SQL 条件', () => {
    expect(librarySource).toContain(
      "from '../../feature/library/problemListControls'",
    );
    expect(librarySource).toContain('PROBLEM_TIME_RANGES.map(range =>');
    expect(librarySource).toContain('PROBLEM_TIME_RANGE_LABELS[range]');
    expect(librarySource).toContain('resolveTimeRangeStart(timeRange)');
    expect(librarySource).toContain('searchFilters.updatedAfter = updatedAfter');
    expect(librarySource).toContain('LIBRARY_FILTER_CHOICES.map(choice =>');
    expect(librarySource).toContain('PROBLEM_SORT_CHOICES.map(choice =>');
  });

  test('FlatList 吃拍平后的行，折叠只影响展示', () => {
    expect(librarySource).toContain('data={rows}');
    expect(librarySource).toContain('keyExtractor={row => row.key}');
    expect(librarySource).toContain("item.kind === 'group' ? (");
    expect(librarySource).toContain('problem={item.problem}');
    expect(librarySource).toContain('onEndReached={loadMore}');
  });
});

describe('搜索命中组自动展开与其余能力不受折叠影响', () => {
  test('搜索时合并命中组，手动收起优先', () => {
    expect(librarySource).toContain('resolveExpandedGroupKeys(');
    expect(librarySource).toContain('searchCollapsedKeys');
    const resolveBlock = librarySource
      .split('const effectiveExpandedKeys = useMemo')[1]
      .split('const rows = useMemo')[0];
    expect(resolveBlock).toContain('groups,');
    expect(resolveBlock).toContain('expandedGroupKeys,');
    expect(resolveBlock).toContain('query,');
    expect(resolveBlock).toContain('searchCollapsedKeys,');
    const toggle = librarySource
      .split('const handleToggleGroup = useCallback')[1]
      .split('const isAllGroupsExpanded')[0];
    expect(toggle).toContain('搜索时只记「手动收起」');
    expect(toggle).toContain('setSearchCollapsedKeys(');
  });

  test('分页、多选、组卷仍基于完整题目数组', () => {
    expect(librarySource).toContain(
      'problems.filter(problem => !isGroupProblem(problem)).map(problem => problem.id)',
    );
    expect(librarySource).toContain(
      'problems\n        .filter(problem => selectedIdentifiers.has(problem.id))',
    );
    expect(librarySource).toContain('const matched = searchProblems({');
    expect(librarySource).toContain('searchProblems(buildFilters(PAGE_SIZE + 1, problems.length))');
    expect(groupingSource).toContain('分组只影响展示');
  });

  test('搜索框口径不变', () => {
    expect(librarySource).toContain('placeholder="搜索题干、答案或解析"');
    expect(groupingSource).toContain('与 searchProblems 的 SQL 口径一致');
  });
});

test('静态预览同步分组切换与折叠组标题', () => {
  const libraryPreview = previewSource
    .split('<p class="phone-label">02 / 错题库')[1]
    .split('<p class="phone-label">03 /')[0];
  expect(libraryPreview).toContain('不分组');
  expect(libraryPreview).toContain('按时间');
  expect(libraryPreview).toContain('按题型');
  expect(libraryPreview).toContain('▸');
  expect(libraryPreview).toContain('今天');
  expect(libraryPreview).toContain('全部时间');
  expect(libraryPreview).toContain('近 7 天');
  expect(libraryPreview).toContain('近 30 天');
});
