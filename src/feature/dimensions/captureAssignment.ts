import type { DimensionAssignment } from './dimensionConstants';

/**
 * 新录入批次归属的纯逻辑层。本文件不 import 任何原生模块，可在纯逻辑测试里
 * 直接调用，也让 DimensionContext 与测试共用同一套回落口径。
 */

/** 只需要档案标识，方便直接传 listStudentProfiles() / listSubjectProfiles() 的结果。 */
export interface CaptureAssignmentProfile {
  id: string;
}

/** 判断筛选值是不是一份真实存在、未被软删除的档案。 */
export function isRealProfileIdentifier(
  identifier: string,
  profiles: readonly CaptureAssignmentProfile[],
): boolean {
  return profiles.some(profile => profile.id === identifier);
}

/**
 * 学生归属：当前选中的真实档案优先；选「全部」「未分配」或选中档案已删除时，
 * 回落到列表里的第一个学生；一个学生都没有就留空（题目先不指定归属）。
 */
export function resolveCaptureStudentAssignment(
  activeStudentId: string,
  students: readonly CaptureAssignmentProfile[],
): string | null {
  if (isRealProfileIdentifier(activeStudentId, students)) {
    return activeStudentId;
  }
  return students[0]?.id ?? null;
}

/** 学科归属：只有选中真实档案才写入，其余情况留空由用户稍后指定。 */
export function resolveCaptureSubjectAssignment(
  activeSubjectId: string,
  subjects: readonly CaptureAssignmentProfile[],
): string | null {
  return isRealProfileIdentifier(activeSubjectId, subjects)
    ? activeSubjectId
    : null;
}

/**
 * 把「筛选口径」翻译成「新录入归属」。绝不把 `__all__` / `__unclassified__`
 * 之类的筛选值写进数据库；学生允许留空，不再依赖固定的默认学生档案。
 */
export function resolveCaptureAssignment(options: {
  activeStudentId: string;
  activeSubjectId: string;
  students: readonly CaptureAssignmentProfile[];
  subjects: readonly CaptureAssignmentProfile[];
}): DimensionAssignment {
  return {
    studentId: resolveCaptureStudentAssignment(
      options.activeStudentId,
      options.students,
    ),
    subjectId: resolveCaptureSubjectAssignment(
      options.activeSubjectId,
      options.subjects,
    ),
  };
}
