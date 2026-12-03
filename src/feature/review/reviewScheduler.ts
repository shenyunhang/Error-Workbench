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
