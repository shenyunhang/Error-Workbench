/** 统计 Dashboard 的纯聚合层：输入 review_attempt 明细，输出可直接渲染的分组正确率。 */

import {
  UNCLASSIFIED_STUDENT_LABEL,
  UNCLASSIFIED_SUBJECT_LABEL,
} from '../dimensions/dimensionConstants';

export interface DashboardAttemptRow {
  problemIdentifier: string;
  isCorrect: boolean;
  answeredAt: number;
  knowledgePoints: string[];
  difficulty: number;
  /** v0.5.0 起由 listReviewAttemptDetails() 带出；旧调用方可省略。 */
  subjectId?: string | null;
  subjectLabel?: string;
  studentId?: string | null;
  studentLabel?: string;
}

export interface AccuracyBucket {
  label: string;
  totalAttempts: number;
  correctAttempts: number;
  accuracy: number;
}

export interface DashboardSummary {
  totalAttempts: number;
  correctAttempts: number;
  accuracy: number;
  distinctProblemCount: number;
  byKnowledgePoint: AccuracyBucket[];
  byDifficulty: AccuracyBucket[];
  byDay: AccuracyBucket[];
  bySubject: AccuracyBucket[];
  byStudent: AccuracyBucket[];
}

export const DASHBOARD_DAY_COUNT = 14;
export const UNCLASSIFIED_KNOWLEDGE_POINT = '未标注知识点';

interface MutableBucket {
  label: string;
  totalAttempts: number;
  correctAttempts: number;
}

function addAttempt(bucket: MutableBucket, isCorrect: boolean): void {
  bucket.totalAttempts += 1;
  if (isCorrect) {
    bucket.correctAttempts += 1;
  }
}

function finalizeBucket(bucket: MutableBucket): AccuracyBucket {
  return {
    label: bucket.label,
    totalAttempts: bucket.totalAttempts,
    correctAttempts: bucket.correctAttempts,
    accuracy:
      bucket.totalAttempts === 0
        ? 0
        : bucket.correctAttempts / bucket.totalAttempts,
  };
}

function upsertBucket(
  map: Map<string, MutableBucket>,
  label: string,
  isCorrect: boolean,
): void {
  const existing = map.get(label);
  if (existing !== undefined) {
    addAttempt(existing, isCorrect);
    return;
  }
  const created: MutableBucket = {
    label,
    totalAttempts: 0,
    correctAttempts: 0,
  };
  addAttempt(created, isCorrect);
  map.set(label, created);
}

function toDayKey(timestamp: number): string {
  const date = new Date(timestamp);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function buildDayLabels(now: number, dayCount: number): string[] {
  const labels: string[] = [];
  const anchor = new Date(now);
  anchor.setHours(0, 0, 0, 0);
  for (let offset = dayCount - 1; offset >= 0; offset -= 1) {
    const date = new Date(anchor.getTime() - offset * 24 * 60 * 60 * 1000);
    labels.push(toDayKey(date.getTime()));
  }
  return labels;
}

/**
 * 同一条作答会同时计入知识点、难度、日期三个维度；知识点为空时归入
 * 「未标注知识点」，一道题有多个知识点时每个知识点各记一次。
 */
export function buildDashboard(
  rows: readonly DashboardAttemptRow[],
  now: number = Date.now(),
  dayCount: number = DASHBOARD_DAY_COUNT,
): DashboardSummary {
  const knowledgePointMap = new Map<string, MutableBucket>();
  const difficultyMap = new Map<string, MutableBucket>();
  const subjectMap = new Map<string, MutableBucket>();
  const studentMap = new Map<string, MutableBucket>();
  const dayMap = new Map<string, MutableBucket>();
  const dayLabels = buildDayLabels(now, Math.max(1, dayCount));
  for (const label of dayLabels) {
    dayMap.set(label, {
      label,
      totalAttempts: 0,
      correctAttempts: 0,
    });
  }

  let totalAttempts = 0;
  let correctAttempts = 0;
  const problemIdentifiers = new Set<string>();

  for (const row of rows) {
    totalAttempts += 1;
    if (row.isCorrect) {
      correctAttempts += 1;
    }
    problemIdentifiers.add(row.problemIdentifier);

    const points =
      row.knowledgePoints.length > 0
        ? row.knowledgePoints
        : [UNCLASSIFIED_KNOWLEDGE_POINT];
    for (const point of points) {
      upsertBucket(knowledgePointMap, point, row.isCorrect);
    }
    upsertBucket(
      difficultyMap,
      `难度 ${Math.max(0, Math.min(5, Math.round(row.difficulty)))}`,
      row.isCorrect,
    );
    upsertBucket(
      subjectMap,
      row.subjectLabel ?? UNCLASSIFIED_SUBJECT_LABEL,
      row.isCorrect,
    );
    upsertBucket(
      studentMap,
      row.studentLabel ?? UNCLASSIFIED_STUDENT_LABEL,
      row.isCorrect,
    );

    const dayKey = toDayKey(row.answeredAt);
    const dayBucket = dayMap.get(dayKey);
    if (dayBucket !== undefined) {
      addAttempt(dayBucket, row.isCorrect);
    }
  }

  return {
    totalAttempts,
    correctAttempts,
    accuracy: totalAttempts === 0 ? 0 : correctAttempts / totalAttempts,
    distinctProblemCount: problemIdentifiers.size,
    byKnowledgePoint: [...knowledgePointMap.values()]
      .map(finalizeBucket)
      .sort((left, right) => right.totalAttempts - left.totalAttempts),
    byDifficulty: [...difficultyMap.values()]
      .map(finalizeBucket)
      .sort((left, right) => left.label.localeCompare(right.label)),
    byDay: dayLabels.map(label =>
      finalizeBucket(
        dayMap.get(label) ?? {
          label,
          totalAttempts: 0,
          correctAttempts: 0,
        },
      ),
    ),
    bySubject: [...subjectMap.values()]
      .map(finalizeBucket)
      .sort((left, right) => right.totalAttempts - left.totalAttempts),
    byStudent: [...studentMap.values()]
      .map(finalizeBucket)
      .sort((left, right) => right.totalAttempts - left.totalAttempts),
  };
}

export function formatAccuracy(accuracy: number): string {
  return `${Math.round(accuracy * 100)}%`;
}

/**
 * 送给云端做薄弱点总结的文本：只含聚合数字与标签，不含题干、答案、图片或设备标识。
 */
export function buildWeakPointStatisticsText(
  summary: DashboardSummary,
): string {
  const lines = [
    `累计作答 ${summary.totalAttempts} 次，答对 ${summary.correctAttempts} 次，总正确率 ${formatAccuracy(summary.accuracy)}，涉及 ${summary.distinctProblemCount} 道题。`,
  ];

  if (summary.byKnowledgePoint.length === 0) {
    lines.push('按知识点：暂无复习记录。');
  } else {
    lines.push('按知识点（正确率从低到高）：');
    const sorted = [...summary.byKnowledgePoint].sort(
      (left, right) => left.accuracy - right.accuracy,
    );
    for (const bucket of sorted) {
      lines.push(
        `- ${bucket.label}：${bucket.correctAttempts}/${bucket.totalAttempts}，正确率 ${formatAccuracy(bucket.accuracy)}`,
      );
    }
  }

  if (summary.bySubject.length > 0) {
    lines.push('按学科（正确率从低到高）：');
    for (const bucket of [...summary.bySubject].sort(
      (left, right) => left.accuracy - right.accuracy,
    )) {
      lines.push(
        `- ${bucket.label}：${bucket.correctAttempts}/${bucket.totalAttempts}，正确率 ${formatAccuracy(bucket.accuracy)}`,
      );
    }
  }

  if (summary.byStudent.length > 0) {
    lines.push('按学生：');
    for (const bucket of summary.byStudent) {
      lines.push(
        `- ${bucket.label}：${bucket.correctAttempts}/${bucket.totalAttempts}，正确率 ${formatAccuracy(bucket.accuracy)}`,
      );
    }
  }

  lines.push('按难度：');
  for (const bucket of summary.byDifficulty) {
    lines.push(
      `- ${bucket.label}：${bucket.correctAttempts}/${bucket.totalAttempts}，正确率 ${formatAccuracy(bucket.accuracy)}`,
    );
  }

  const activeDays = summary.byDay.filter(day => day.totalAttempts > 0);
  lines.push(
    activeDays.length === 0
      ? '最近 14 天：没有复习记录。'
      : `最近 14 天有复习记录的天数：${activeDays.length}。`,
  );
  return lines.join('\n');
}
