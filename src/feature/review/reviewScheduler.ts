export const REVIEW_INTERVAL_DAYS: readonly number[] = [1, 2, 4, 7, 15, 30];
export const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

export interface ReviewScheduleState {
  problemIdentifier: string;
  dueAt: number;
  intervalDays: number;
  repetitionCount: number;
  easeFactor: number;
  lastReviewedAt: number | null;
}

export interface ReviewAnswer {
  problemIdentifier: string;
  isCorrect: boolean;
  answeredAt: number;
}

/**
 * 三档自评（schema 6 的 review_attempt.recall_grade）：
 * - forgot 不会：回到第一档，连续答对清零，掌握度 -1，计为答错；
 * - fuzzy 模糊：停在当前档位再练一轮，连续答对不变，掌握度不变，计为答错；
 * - recalled 会了：进入下一档，连续答对 +1，掌握度 +1，计为答对。
 * 旧数据只有 is_correct，按 1 → recalled、0 → forgot 解释，与二档时代的排程一致。
 */
export type RecallGrade = 'forgot' | 'fuzzy' | 'recalled';

export const RECALL_GRADE_VALUES: Record<RecallGrade, number> = {
  forgot: 0,
  fuzzy: 1,
  recalled: 2,
};

export interface RecallGradeDefinition {
  grade: RecallGrade;
  label: string;
  hint: string;
  isCorrect: boolean;
  masteryDelta: number;
}

export const RECALL_GRADE_DEFINITIONS: readonly RecallGradeDefinition[] = [
  { grade: 'forgot', label: '不会', hint: '明天再来', isCorrect: false, masteryDelta: -1 },
  { grade: 'fuzzy', label: '模糊', hint: '同档再练', isCorrect: false, masteryDelta: 0 },
  { grade: 'recalled', label: '会了', hint: '拉长间隔', isCorrect: true, masteryDelta: 1 },
];

export function getRecallGradeDefinition(grade: RecallGrade): RecallGradeDefinition {
  return RECALL_GRADE_DEFINITIONS.find(
    definition => definition.grade === grade,
  ) as RecallGradeDefinition;
}

export function recallGradeFromStoredValue(
  recallGrade: unknown,
  isCorrect: unknown,
): RecallGrade {
  const numeric = recallGrade === null || recallGrade === undefined ? NaN : Number(recallGrade);
  if (numeric === 2) {
    return 'recalled';
  }
  if (numeric === 1) {
    return 'fuzzy';
  }
  if (numeric === 0) {
    return 'forgot';
  }
  return Number(isCorrect) === 1 ? 'recalled' : 'forgot';
}

/** 「模糊」时下一次的间隔：停在当前档位，不前进也不清零。 */
export function intervalForRepetitionCount(repetitionCount: number): number {
  const index = Math.max(0, Math.min(repetitionCount, REVIEW_INTERVAL_DAYS.length - 1));
  return REVIEW_INTERVAL_DAYS[index];
}

export function scheduleNextReviewByGrade(
  current: ReviewScheduleState,
  grade: RecallGrade,
  answeredAt: number,
): ReviewScheduleState {
  if (grade === 'fuzzy') {
    const intervalDays = intervalForRepetitionCount(current.repetitionCount);
    return {
      ...current,
      dueAt: answeredAt + intervalDays * MILLISECONDS_PER_DAY,
      intervalDays,
      lastReviewedAt: answeredAt,
    };
  }
  return scheduleNextReview(current, {
    problemIdentifier: current.problemIdentifier,
    isCorrect: grade === 'recalled',
    answeredAt,
  });
}

/** 复习卡片上预告「选这一档后几天再见」，与真正入库的排程同一套规则。 */
export function previewIntervalDays(repetitionCount: number, grade: RecallGrade): number {
  return scheduleNextReviewByGrade(
    {
      problemIdentifier: 'preview',
      dueAt: 0,
      intervalDays: intervalForRepetitionCount(repetitionCount),
      repetitionCount: Math.max(0, repetitionCount),
      easeFactor: 2.5,
      lastReviewedAt: null,
    },
    grade,
    0,
  ).intervalDays;
}

export function applyMasteryDelta(current: number, grade: RecallGrade): number {
  return Math.max(0, Math.min(5, current + getRecallGradeDefinition(grade).masteryDelta));
}

/** 本次复习小结：三档计数、平均每题用时，以及「会了」占比。 */
export interface ReviewSessionSummary {
  total: number;
  forgot: number;
  fuzzy: number;
  recalled: number;
  recalledRatio: number;
  averageSeconds: number;
}

export function summarizeReviewSession(
  entries: ReadonlyArray<{ grade: RecallGrade; elapsedMilliseconds: number }>,
): ReviewSessionSummary {
  const counts = { forgot: 0, fuzzy: 0, recalled: 0 };
  let elapsed = 0;
  for (const entry of entries) {
    counts[entry.grade] += 1;
    elapsed += Math.max(0, entry.elapsedMilliseconds);
  }
  const total = entries.length;
  return {
    total,
    ...counts,
    recalledRatio: total === 0 ? 0 : counts.recalled / total,
    averageSeconds: total === 0 ? 0 : Math.round(elapsed / total / 1000),
  };
}

export function createInitialReviewSchedule(
  problemIdentifier: string,
  createdAt: number,
): ReviewScheduleState {
  return {
    problemIdentifier,
    dueAt: createdAt + REVIEW_INTERVAL_DAYS[0] * MILLISECONDS_PER_DAY,
    intervalDays: REVIEW_INTERVAL_DAYS[0],
    repetitionCount: 0,
    easeFactor: 2.5,
    lastReviewedAt: null,
  };
}

export function scheduleNextReview(
  current: ReviewScheduleState,
  answer: ReviewAnswer,
): ReviewScheduleState {
  if (!answer.isCorrect) {
    return {
      ...current,
      dueAt: answer.answeredAt + REVIEW_INTERVAL_DAYS[0] * MILLISECONDS_PER_DAY,
      intervalDays: REVIEW_INTERVAL_DAYS[0],
      repetitionCount: 0,
      lastReviewedAt: answer.answeredAt,
    };
  }

  const repetitionCount = current.repetitionCount + 1;
  const intervalIndex = Math.min(
    repetitionCount,
    REVIEW_INTERVAL_DAYS.length - 1,
  );
  const intervalDays = REVIEW_INTERVAL_DAYS[intervalIndex];

  return {
    ...current,
    dueAt: answer.answeredAt + intervalDays * MILLISECONDS_PER_DAY,
    intervalDays,
    repetitionCount,
    lastReviewedAt: answer.answeredAt,
  };
}

export function selectDueProblems(
  schedules: readonly ReviewScheduleState[],
  now: number,
): ReviewScheduleState[] {
  return schedules
    .filter(schedule => schedule.dueAt <= now)
    .sort((left, right) => left.dueAt - right.dueAt);
}
