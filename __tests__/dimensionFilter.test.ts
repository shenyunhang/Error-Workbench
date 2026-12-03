import {
  ALL_DIMENSIONS_SELECTION,
  DEFAULT_STUDENT_ID,
  DEFAULT_STUDENT_NAME,
  DEFAULT_SUBJECT_SEEDS,
  isSystemDefaultStudentProfile,
  LOCAL_ACTIVE_STUDENT_SETTING_KEY,
  LOCAL_ACTIVE_SUBJECT_SETTING_KEY,
  UNCLASSIFIED_DIMENSION_SELECTION,
  UNCLASSIFIED_STUDENT_LABEL,
  UNCLASSIFIED_SUBJECT_LABEL,
} from '../src/feature/dimensions/dimensionConstants';
import {
  ALL_DIMENSIONS,
  buildDimensionConditions,
  matchesDimensionSelection,
} from '../src/feature/dimensions/dimensionFilter';

describe('划分筛选的 SQL 条件', () => {
  test('全部与 null 都不产生条件', () => {
    expect(buildDimensionConditions(ALL_DIMENSIONS)).toEqual({
      conditions: [],
      parameters: [],
    });
    expect(
      buildDimensionConditions({
        studentId: ALL_DIMENSIONS_SELECTION,
        subjectId: ALL_DIMENSIONS_SELECTION,
      }),
    ).toEqual({ conditions: [], parameters: [] });
  });

  test('具体档案生成等值条件，参数顺序与学生、学科一致', () => {
    expect(
      buildDimensionConditions({
        studentId: 'student-a',
        subjectId: 'subject-b',
      }),
    ).toEqual({
      conditions: ['p.student_id = ?', 'p.subject_id = ?'],
      parameters: ['student-a', 'subject-b'],
    });
  });

  test('未分类 / 未分配生成 IS NULL，不产生参数', () => {
    expect(
      buildDimensionConditions({
        studentId: UNCLASSIFIED_DIMENSION_SELECTION,
        subjectId: UNCLASSIFIED_DIMENSION_SELECTION,
      }),
    ).toEqual({
      conditions: ['p.student_id IS NULL', 'p.subject_id IS NULL'],
      parameters: [],
    });
  });

  test('只有一个维度受限时只生成一条条件', () => {
    expect(
      buildDimensionConditions({ studentId: 'student-a', subjectId: null }),
    ).toEqual({
      conditions: ['p.student_id = ?'],
      parameters: ['student-a'],
    });
  });

  test('表别名可指定，省略 selection 时无条件', () => {
    expect(
      buildDimensionConditions({ studentId: 'student-a', subjectId: null }, 'problem'),
    ).toEqual({
      conditions: ['problem.student_id = ?'],
      parameters: ['student-a'],
    });
    expect(buildDimensionConditions(undefined)).toEqual({
      conditions: [],
      parameters: [],
    });
  });
});

describe('纯 JS 侧的归属匹配', () => {
  test('全部范围匹配任意归属', () => {
    expect(matchesDimensionSelection(ALL_DIMENSIONS, null, null)).toBe(true);
    expect(
      matchesDimensionSelection(ALL_DIMENSIONS, 'student-a', 'subject-b'),
    ).toBe(true);
  });

  test('未分类只匹配 NULL，具体档案只匹配相同 id', () => {
    const selection = {
      studentId: UNCLASSIFIED_DIMENSION_SELECTION,
      subjectId: 'subject-b',
    };
    expect(matchesDimensionSelection(selection, null, 'subject-b')).toBe(true);
    expect(
      matchesDimensionSelection(selection, 'student-a', 'subject-b'),
    ).toBe(false);
    expect(matchesDimensionSelection(selection, null, null)).toBe(false);
  });

  test('selection 省略表示不过滤', () => {
    expect(matchesDimensionSelection(undefined, null, null)).toBe(true);
  });
});

describe('默认档案与本机设置键', () => {
  test('默认学生使用固定标识，方便两台设备初始化后同步去重', () => {
    expect(DEFAULT_STUDENT_ID).toBe('default-student');
    expect(DEFAULT_STUDENT_NAME).toBe('默认学生');
    expect(LOCAL_ACTIVE_STUDENT_SETTING_KEY.startsWith('local_')).toBe(true);
    expect(LOCAL_ACTIVE_SUBJECT_SETTING_KEY.startsWith('local_')).toBe(true);
  });

  test('内置学科标识唯一、排序连续、含常用九门', () => {
    const identifiers = DEFAULT_SUBJECT_SEEDS.map(seed => seed.id);
    expect(new Set(identifiers).size).toBe(DEFAULT_SUBJECT_SEEDS.length);
    expect(DEFAULT_SUBJECT_SEEDS).toHaveLength(9);
    expect(DEFAULT_SUBJECT_SEEDS.map(seed => seed.name)).toEqual([
      '语文',
      '数学',
      '英语',
      '物理',
      '化学',
      '生物',
      '历史',
      '地理',
      '政治',
    ]);
    expect(DEFAULT_SUBJECT_SEEDS.map(seed => seed.sortOrder)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9,
    ]);
    expect(identifiers.every(identifier => identifier.startsWith('default-subject-'))).toBe(true);
  });

  test('未分类标签与筛选常量互不冲突', () => {
    expect(UNCLASSIFIED_SUBJECT_LABEL).not.toBe(ALL_DIMENSIONS_SELECTION);
    expect(UNCLASSIFIED_STUDENT_LABEL).not.toBe(
      UNCLASSIFIED_DIMENSION_SELECTION,
    );
  });

  test('只有默认学生受保护，普通学生与内置学科都可删除', () => {
    expect(isSystemDefaultStudentProfile(DEFAULT_STUDENT_ID)).toBe(true);
    expect(isSystemDefaultStudentProfile('student-a')).toBe(false);
    expect(isSystemDefaultStudentProfile('default-subject-chinese')).toBe(false);
  });
});
