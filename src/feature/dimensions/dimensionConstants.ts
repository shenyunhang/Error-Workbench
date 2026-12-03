/** 学科与学生划分的共享常量。本文件不 import 任何原生模块，可在纯逻辑测试中直接使用。 */

/** 筛选值中的「全部」：不加任何 WHERE 条件。 */
export const ALL_DIMENSIONS_SELECTION = '__all__';

/** 筛选值中的「未分类 / 未分配」：匹配数据库里的 NULL 归属。 */
export const UNCLASSIFIED_DIMENSION_SELECTION = '__unclassified__';

export const UNCLASSIFIED_SUBJECT_LABEL = '未分类学科';
export const UNCLASSIFIED_STUDENT_LABEL = '未分配学生';

/**
 * 默认学生档案使用固定标识：两台设备各自首次启动时不会生成两份不同的档案，
 * 局域网同步时也不会因为随机 id 出现重复学生。用户可在档案管理页改名。
 */
export const DEFAULT_STUDENT_ID = 'default-student';
export const DEFAULT_STUDENT_NAME = '默认学生';

/**
 * 默认学生是新录入归属的兜底档案，不能像普通档案那样软删除；
 * 否则新题会带上一个已软删的 student_id，卡片显示「未分配学生」却查不到。
 */
export function isSystemDefaultStudentProfile(identifier: string): boolean {
  return identifier === DEFAULT_STUDENT_ID;
}

export interface DefaultSubjectSeed {
  id: string;
  name: string;
  sortOrder: number;
}

/** 首次启动写入 subject 档案表的内置学科，同样使用固定标识保证多设备一致。 */
export const DEFAULT_SUBJECT_SEEDS: readonly DefaultSubjectSeed[] = [
  { id: 'default-subject-chinese', name: '语文', sortOrder: 1 },
  { id: 'default-subject-mathematics', name: '数学', sortOrder: 2 },
  { id: 'default-subject-english', name: '英语', sortOrder: 3 },
  { id: 'default-subject-physics', name: '物理', sortOrder: 4 },
  { id: 'default-subject-chemistry', name: '化学', sortOrder: 5 },
  { id: 'default-subject-biology', name: '生物', sortOrder: 6 },
  { id: 'default-subject-history', name: '历史', sortOrder: 7 },
  { id: 'default-subject-geography', name: '地理', sortOrder: 8 },
  { id: 'default-subject-politics', name: '政治', sortOrder: 9 },
];

export const LOCAL_ACTIVE_STUDENT_SETTING_KEY = 'local_active_student_id';
export const LOCAL_ACTIVE_SUBJECT_SETTING_KEY = 'local_active_subject_id';

/** 一批新录入题目的归属；null 表示尚未分类 / 尚未分配。 */
export interface DimensionAssignment {
  subjectId: string | null;
  studentId: string | null;
}
