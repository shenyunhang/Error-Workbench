import {
  MILLISECONDS_PER_DAY,
  REVIEW_INTERVAL_DAYS,
  createInitialReviewSchedule,
  scheduleNextReview,
  selectDueProblems,
} from '../src/feature/review/reviewScheduler';

const START = 1_700_000_000_000;

describe('SM-2 简化排程', () => {
  test('首次录入一天后到期', () => {
    const schedule = createInitialReviewSchedule('problem-1', START);
    expect(schedule.dueAt).toBe(START + MILLISECONDS_PER_DAY);
    expect(schedule.repetitionCount).toBe(0);
    expect(schedule.lastReviewedAt).toBeNull();
  });

  test('答错后回到第一档间隔并清零连续答对次数', () => {
    const initial = createInitialReviewSchedule('problem-1', START);
    const afterTwoCorrect = scheduleNextReview(
      scheduleNextReview(initial, {
        problemIdentifier: 'problem-1',
        isCorrect: true,
        answeredAt: START + MILLISECONDS_PER_DAY,
      }),
      {
        problemIdentifier: 'problem-1',
        isCorrect: true,
        answeredAt: START + 3 * MILLISECONDS_PER_DAY,
      },
    );
    expect(afterTwoCorrect.repetitionCount).toBe(2);

    const afterWrong = scheduleNextReview(afterTwoCorrect, {
      problemIdentifier: 'problem-1',
      isCorrect: false,
      answeredAt: START + 5 * MILLISECONDS_PER_DAY,
    });
    expect(afterWrong.intervalDays).toBe(REVIEW_INTERVAL_DAYS[0]);
    expect(afterWrong.repetitionCount).toBe(0);
  });

  test('连续答对逐档延长间隔并封顶', () => {
    let schedule = createInitialReviewSchedule('problem-1', START);
    for (let index = 0; index < REVIEW_INTERVAL_DAYS.length + 3; index += 1) {
      schedule = scheduleNextReview(schedule, {
        problemIdentifier: 'problem-1',
        isCorrect: true,
        answeredAt: START + (index + 1) * MILLISECONDS_PER_DAY,
      });
    }
    expect(schedule.intervalDays).toBe(
      REVIEW_INTERVAL_DAYS[REVIEW_INTERVAL_DAYS.length - 1],
    );
  });

  test('只选到期题目并按到期时间排序', () => {
    const early = createInitialReviewSchedule('problem-early', START - 10 * MILLISECONDS_PER_DAY);
    const late = createInitialReviewSchedule('problem-late', START - MILLISECONDS_PER_DAY);
    const future = createInitialReviewSchedule('problem-future', START + 10 * MILLISECONDS_PER_DAY);

    const due = selectDueProblems([future, late, early], START);
    expect(due.map(schedule => schedule.problemIdentifier)).toEqual([
      'problem-early',
      'problem-late',
    ]);
    expect(selectDueProblems([future], START)).toHaveLength(0);
  });
});
