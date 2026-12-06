/// <reference types="node" />
/* 抽屉学生组的改动：不再有未分配学生筛选行，换成新增学生入口。 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const REPOSITORY_ROOT = join(__dirname, '..');
function readSource(relativePath: string): string {
  return readFileSync(join(REPOSITORY_ROOT, relativePath), 'utf8');
}

describe('抽屉里的新增入口接线', () => {
  const drawerSource = readSource('src/app/DimensionDrawer.tsx');
  const summarySource = readSource('src/app/DimensionSummaryBar.tsx');
  const applicationSource = readSource('src/app/App.tsx');
  const appearanceSource = readSource(
    'src/feature/dimensions/dimensionAppearance.ts',
  );

  test('学生组与学科组各有一个新增入口，共用同一个组件与回调', () => {
    expect(drawerSource).toContain('function DrawerAddRow(');
    expect(drawerSource).toContain(
      '<DrawerAddRow label="新增学生" onPress={onManageDimensions} />',
    );
    expect(drawerSource).toContain(
      '<DrawerAddRow label="新增科目" onPress={onManageDimensions} />',
    );
    expect(drawerSource).not.toContain('未分配学生');
  });

  test('新增入口沿用档案划分页，返回时回到打开抽屉的那个 tab', () => {
    expect(applicationSource).toContain('onManageDimensions={handleManageDimensionsFromDrawer}');
    expect(applicationSource).toContain(
      "replaceTopRoute(current, { kind: 'dimensions' })",
    );
  });

  test('纯选项层与摘要条同步换到不含未分配行的选项集', () => {
    const drawerChoicesBody = appearanceSource
      .split('export function buildStudentDrawerChoices')[1]
      .split('export function buildStudentSummaryChoices')[0];
    expect(drawerChoicesBody).not.toContain('UNCLASSIFIED_DIMENSION_SELECTION');
    expect(appearanceSource).toContain('export function buildStudentSummaryChoices');
    expect(summarySource).toContain('buildStudentSummaryChoices(students)');
    expect(summarySource).not.toContain('buildStudentDrawerChoices');
  });

  test('空档案提示指向抽屉里的新增入口', () => {
    expect(drawerSource).toContain('点下方「新增学生」即可创建');
    expect(drawerSource).toContain('点下方「新增科目」即可创建');
  });
});
