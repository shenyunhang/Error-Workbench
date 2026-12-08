/// <reference types="node" />
/* 默认学生不再受保护：冷启动不复活、录入归属按真实档案回落的回归。 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ALL_DIMENSIONS_SELECTION,
  UNCLASSIFIED_DIMENSION_SELECTION,
} from '../src/feature/dimensions/dimensionConstants';
import {
  isRealProfileIdentifier,
  resolveCaptureAssignment,
  resolveCaptureStudentAssignment,
  resolveCaptureSubjectAssignment,
} from '../src/feature/dimensions/captureAssignment';

const REPOSITORY_ROOT = join(__dirname, '..');
function readSource(relativePath: string): string {
  return readFileSync(join(REPOSITORY_ROOT, relativePath), 'utf8');
}

const STUDENTS = [
  { id: 'default-student' },
  { id: 'student-xiaoming' },
  { id: 'student-xiaohong' },
];
const SUBJECTS = [
  { id: 'default-subject-chinese' },
  { id: 'default-subject-mathematics' },
];

describe('新录入的学生归属回落', () => {
  test('当前选中的真实档案优先', () => {
    expect(
      resolveCaptureStudentAssignment('student-xiaohong', STUDENTS),
    ).toBe('student-xiaohong');
    expect(
      resolveCaptureStudentAssignment('default-student', STUDENTS),
    ).toBe('default-student');
  });

  test('选中全部、未分配或已删除档案时回落到列表第一个学生', () => {
    expect(
      resolveCaptureStudentAssignment(ALL_DIMENSIONS_SELECTION, STUDENTS),
    ).toBe('default-student');
    expect(
      resolveCaptureStudentAssignment(
        UNCLASSIFIED_DIMENSION_SELECTION,
        STUDENTS,
      ),
    ).toBe('default-student');
    expect(
      resolveCaptureStudentAssignment('deleted-student', STUDENTS),
    ).toBe('default-student');
    expect(
      resolveCaptureStudentAssignment(ALL_DIMENSIONS_SELECTION, [
        { id: 'student-xiaoming' },
      ]),
    ).toBe('student-xiaoming');
  });

  test('一个学生都没有时留空，不再写固定默认标识', () => {
    expect(resolveCaptureStudentAssignment('default-student', [])).toBeNull();
    expect(
      resolveCaptureStudentAssignment(ALL_DIMENSIONS_SELECTION, []),
    ).toBeNull();
  });
});

describe('新录入的学科归属与组合口径', () => {
  test('只有真实学科才写入，其余留空', () => {
    expect(
      resolveCaptureSubjectAssignment('default-subject-mathematics', SUBJECTS),
    ).toBe('default-subject-mathematics');
    for (const identifier of [
      ALL_DIMENSIONS_SELECTION,
      UNCLASSIFIED_DIMENSION_SELECTION,
      'deleted-subject',
    ]) {
      expect(resolveCaptureSubjectAssignment(identifier, SUBJECTS)).toBeNull();
    }
  });

  test('组合结果绝不把筛选值写进数据库', () => {
    expect(
      resolveCaptureAssignment({
        activeStudentId: ALL_DIMENSIONS_SELECTION,
        activeSubjectId: UNCLASSIFIED_DIMENSION_SELECTION,
        students: STUDENTS,
        subjects: SUBJECTS,
      }),
    ).toEqual({ studentId: 'default-student', subjectId: null });
    expect(
      resolveCaptureAssignment({
        activeStudentId: 'student-xiaoming',
        activeSubjectId: 'default-subject-chinese',
        students: STUDENTS,
        subjects: SUBJECTS,
      }),
    ).toEqual({
      studentId: 'student-xiaoming',
      subjectId: 'default-subject-chinese',
    });
    expect(
      resolveCaptureAssignment({
        activeStudentId: 'default-student',
        activeSubjectId: ALL_DIMENSIONS_SELECTION,
        students: [],
        subjects: [],
      }),
    ).toEqual({ studentId: null, subjectId: null });
  });

  test('真实档案判定只看未删除列表里的标识', () => {
    expect(isRealProfileIdentifier('default-student', STUDENTS)).toBe(true);
    expect(isRealProfileIdentifier(ALL_DIMENSIONS_SELECTION, STUDENTS)).toBe(
      false,
    );
    expect(isRealProfileIdentifier('default-student', [])).toBe(false);
  });
});

describe('静态接线', () => {
  test('维度上下文改用纯逻辑层，不再兜底到固定默认学生', () => {
    const context = readSource('src/app/DimensionContext.tsx');
    expect(context).toContain('resolveCaptureAssignment({');
    expect(context).toContain(
      "from '../feature/dimensions/captureAssignment'",
    );
    expect(context).not.toContain('studentId: isRealProfileIdentifier(');
    expect(context).not.toContain('学生总是落到一份真实档案');
  });

  test('档案全部删光后，失效的筛选值也会回落到「全部」', () => {
    const context = readSource('src/app/DimensionContext.tsx');
    expect(context).toContain('if (profilesVersion === 0) {');
    expect(context).toContain('profilesVersion,');
    expect(context).not.toContain('students.length > 0 &&');
    expect(context).not.toContain('subjects.length > 0 &&');
  });

  test('冷启动只做幂等种子，不复活软删除的默认学生', () => {
    const defaults = readSource('src/feature/dimensions/dimensionDefaults.ts');
    expect(defaults).toContain('recordExists(');
    expect(defaults).toContain('captureAssignment.ts');
    expect(defaults).not.toContain('SET deleted_at = NULL');
    expect(defaults).not.toContain('deleted_at IS NOT NULL');
  });

  test('常量、仓储与两个页面都不再有受保护档案的判定', () => {
    const sources = [
      readSource('src/feature/dimensions/dimensionConstants.ts'),
      readSource('src/feature/dimensions/dimensionRepository.ts'),
      readSource('src/app/screens/DimensionManagementScreen.tsx'),
      readSource('src/app/screens/DimensionProfileEditorScreen.tsx'),
    ];
    for (const source of sources) {
      expect(source).not.toContain('isSystemDefaultStudentProfile');
      expect(source).not.toContain('isProtected');
      expect(source).not.toContain('系统默认 · 不可删除');
    }
    expect(sources[2]).not.toContain('档案类型');
    expect(sources[3]).toContain('{!isCreating ? (');
  });

  test('静态预览、README 与架构文档同步新口径', () => {
    const preview = readSource('docs/ui-preview.html');
    const readme = readSource('README.md');
    const architecture = readSource('docs/architecture-design.md');
    for (const source of [preview, readme, architecture]) {
      expect(source).not.toContain('系统默认学生不可删除');
      expect(source).not.toContain('默认学生只可改名、不可删除');
      expect(source).not.toContain('系统默认 · 不可删除');
    }
    expect(preview).toContain('默认学生也可改名或删除');
    expect(readme).toContain('captureAssignment.ts');
    expect(readme).toContain('没有学生时题目先不指定归属');
    expect(readme).not.toContain('以更高的 LWW 版本复活');
    expect(architecture).toContain('captureAssignment.ts');
    expect(architecture).not.toContain('isSystemDefaultStudentProfile()');
    expect(architecture).not.toContain('以 `deleted_at = NULL`');
  });
});
