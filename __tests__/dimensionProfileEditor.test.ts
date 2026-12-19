/// <reference types="node" />
/* 学生 / 学科档案的编辑入口改为独立页面的静态接线回归。 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const REPOSITORY_ROOT = join(__dirname, '..');
function readSource(relativePath: string): string {
  return readFileSync(join(REPOSITORY_ROOT, relativePath), 'utf8');
}

const listSource = readSource('src/app/screens/DimensionManagementScreen.tsx');
const editorSource = readSource(
  'src/app/screens/DimensionProfileEditorScreen.tsx',
);
const sharedSource = readSource('src/app/screens/dimensionProfileForm.tsx');
const applicationSource = readSource('src/app/App.tsx');
const navigationSource = readSource('src/app/navigationStack.ts');
const constantsSource = readSource(
  'src/feature/dimensions/dimensionConstants.ts',
);
const previewSource = readSource('docs/ui-preview.html');
const readmeSource = readSource('README.md');
const architectureSource = readSource('docs/architecture-design.md');

function previewSection(startLabel: string, endLabel: string): string {
  return (previewSource.split(startLabel)[1] ?? '').split(endLabel)[0];
}

describe('档案划分页只列清单，不再在下方挂表单', () => {
  test('编辑与新增都走 onOpenEditor 导航回调', () => {
    expect(listSource).toContain('onOpenEditor: (');
    expect(listSource).toContain('profileIdentifier: string | null,');
    expect(listSource).toContain('onOpenEditor={onOpenEditor}');
    expect(listSource).toContain('onOpenEditor(dimensionKind, profile.id)');
    expect(listSource).toContain('onOpenEditor(dimensionKind, null)');
    expect(listSource).toContain('label={`＋ 新增${dimensionLabel}档案`}');
  });

  test('同页表单、编辑中标识与表单组件全部移除', () => {
    for (const leftover of [
      'editingIdentifier',
      'setForm(',
      'EMPTY_FORM',
      '新增名称',
      '修改名称',
      '保存修改',
      '取消编辑',
      '<TextField',
      '<ChoiceChip',
      'createStudentProfile(',
      'updateSubjectProfile(',
    ]) {
      expect(listSource).not.toContain(leftover);
    }
    expect(listSource).toContain('<CircularPageHeader');
    expect(listSource).toContain('backLabel={backLabel}');
  });

  test('列表页保留删除与题目数，说明文案指向独立编辑页', () => {
    expect(listSource).toContain('softDeleteDimensionProfile(');
    expect(listSource).toContain('countProblemsByDimension(dimensionKind)');
    expect(listSource).toContain('problemCounts.get(profile.id) ?? 0');
    expect(listSource).toContain('点「编辑」或「新增」进入独立编辑页');
  });
});

describe('独立档案编辑页', () => {
  test('新增与编辑共用同一页，标题由 dimensionKind 与 profileIdentifier 生成', () => {
    expect(editorSource).toContain('describeEditorTitle(dimensionKind, isCreating)');
    expect(editorSource).toContain('const isCreating = profileIdentifier === null;');
    expect(editorSource).toContain('toProfileForm(profile, dimensionKind)');
    expect(editorSource).toContain('const isMissing = profileIdentifier !== null && profile === null;');
    expect(editorSource).toContain('档案不存在');
  });

  test('四个仓储入口都在编辑页里，保存后刷新档案、提示并弹栈', () => {
    for (const entry of [
      'createStudentProfile({',
      'updateStudentProfile(profileIdentifier, {',
      'createSubjectProfile({',
      'updateSubjectProfile(profileIdentifier, {',
      'softDeleteDimensionProfile(',
      'reloadDimensionProfiles();',
      'onDataChanged();',
      'onMessage(message);',
      'onFinish();',
    ]) {
      expect(editorSource).toContain(entry);
    }
    expect(editorSource).toContain('已新增${dimensionLabel}档案');
    expect(editorSource).toContain('已更新${dimensionLabel}档案');
    expect(editorSource).toContain('已删除${dimensionLabel}档案');
  });

  test('表单、当前预览、emoji 与配色 chips、取消与删除按钮齐全', () => {
    for (const entry of [
      '<TextField',
      '<ChoiceChip',
      'QUICK_EMOJI_CHOICES.map',
      'DIMENSION_COLOR_CHOICES.map',
      'resolveFormAppearance(form, dimensionKind)',
      '当前预览',
      'label="取消"',
      'onPress={onBack}',
      'label={`删除${dimensionLabel}档案`}',
    ]) {
      expect(editorSource).toContain(entry);
    }
    expect(editorSource).not.toContain('isProtected');
    expect(editorSource).toContain('normalizeDimensionEmoji(form.emoji)');
    expect(editorSource).toContain('normalizeDimensionColor(form.color)');
  });

  test('共用模块只放表单数据与外观解析，不碰数据库与导航', () => {
    for (const entry of [
      'export function toProfileForm(',
      'export function resolveFormAppearance(',
      'export function describeEditorTitle(',
      'export function AppearanceBadge(',
      'export const EMPTY_FORM',
      'export const QUICK_EMOJI_CHOICES',
    ]) {
      expect(sharedSource).toContain(entry);
    }
    expect(sharedSource).not.toContain('openDatabaseClient');
    expect(sharedSource).not.toContain('openRoute');
    expect(constantsSource).toContain(
      "export type DimensionKind = 'student' | 'subject';",
    );
  });
});

describe('导航栈与 App 接线', () => {
  test('路由带档案种类与可空的档案标识，且归入二级页', () => {
    expect(navigationSource).toContain("kind: 'dimension-profile-editor';");
    expect(navigationSource).toContain('dimensionKind: DimensionKind;');
    expect(navigationSource).toContain('profileIdentifier: string | null;');
    const secondaryKinds = navigationSource
      .split('const SECONDARY_ROUTE_KINDS')[1]
      .split('];')[0];
    expect(secondaryKinds).toContain("'dimension-profile-editor'");
    expect(navigationSource).toContain(
      "case 'dimension-profile-editor':",
    );
  });

  test('App 打开编辑页并把 finish 接回 goBack', () => {
    expect(applicationSource).toContain(
      'onOpenEditor={handleOpenProfileEditor}',
    );
    expect(applicationSource).toContain("kind: 'dimension-profile-editor'");
    expect(applicationSource).toContain('<DimensionProfileEditorScreen');
    expect(applicationSource).toContain('profileIdentifier={route.profileIdentifier}');
    expect(applicationSource).toContain('onFinish={goBack}');
    expect(applicationSource).toContain('(dimensionKind: DimensionKind, profileIdentifier: string | null)');
  });
});

describe('静态预览与文档同步', () => {
  test('档案划分屏换成新增入口，不再有下方表单', () => {
    const section = previewSection('05 / 学科与学生档案', '06 /');
    expect(section).toContain('＋ 新增学生档案');
    expect(section).toContain('＋ 新增学科档案');
    expect(section).toContain('独立编辑页');
    expect(section).not.toContain('新增名称');
    expect(section).not.toContain('修改名称');
    expect(section).toContain('<span class="chip">编辑</span>');
  });

  test('档案编辑屏是独立一屏，圆形返回按钮总数不变', () => {
    expect(previewSource).toContain('09 / 档案编辑页');
    const section = previewSection('09 / 档案编辑页', '10 /');
    expect(section).toContain('<div class="circular-title">编辑学生档案</div>');
    expect(section).toContain('保存修改');
    expect(section).toContain('取消');
    expect(section).toContain('删除学生档案');
    expect(section).toContain('当前预览');
    expect(
      previewSource.match(/<div class="circular-back">‹<\/div>/g),
    ).toHaveLength(9);
  });

  test('README 与架构文档写明编辑页与列表页的分工', () => {
    expect(readmeSource).toContain('DimensionProfileEditorScreen');
    expect(architectureSource).toContain('DimensionProfileEditorScreen');
    expect(architectureSource).toContain('dimension-profile-editor');
  });
});
