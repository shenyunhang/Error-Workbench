import {
  MILLISECONDS_PER_DAY,
  REVIEW_INTERVAL_DAYS,
  applyMasteryDelta,
  createInitialReviewSchedule,
  previewIntervalDays,
  recallGradeFromStoredValue,
  scheduleNextReviewByGrade,
  summarizeReviewSession,
} from '../src/feature/review/reviewScheduler';

const START = 1_700_000_000_000;

function scheduleAtRepetition(repetitionCount: number) {
  return {
    ...createInitialReviewSchedule('problem-1', START),
    repetitionCount,
    intervalDays: REVIEW_INTERVAL_DAYS[repetitionCount],
  };
}

describe('三档自评排程', () => {
  test('「不会」回到第一档并清零连续次数', () => {
    const next = scheduleNextReviewByGrade(
      scheduleAtRepetition(3),
      'forgot',
      START,
    );
    expect(next.repetitionCount).toBe(0);
    expect(next.intervalDays).toBe(REVIEW_INTERVAL_DAYS[0]);
    expect(next.dueAt).toBe(
      START + REVIEW_INTERVAL_DAYS[0] * MILLISECONDS_PER_DAY,
    );
  });

  test('「模糊」停在当前档，不前进也不清零', () => {
    const next = scheduleNextReviewByGrade(
      scheduleAtRepetition(3),
      'fuzzy',
      START,
    );
    expect(next.repetitionCount).toBe(3);
    expect(next.intervalDays).toBe(REVIEW_INTERVAL_DAYS[3]);
    expect(next.lastReviewedAt).toBe(START);
  });

  test('「会了」进入下一档，最高停在最后一档', () => {
    expect(
      scheduleNextReviewByGrade(scheduleAtRepetition(2), 'recalled', START)
        .intervalDays,
    ).toBe(REVIEW_INTERVAL_DAYS[3]);
    const last = REVIEW_INTERVAL_DAYS.length - 1;
    expect(
      scheduleNextReviewByGrade(scheduleAtRepetition(last), 'recalled', START)
        .intervalDays,
    ).toBe(REVIEW_INTERVAL_DAYS[last]);
  });

  test('按钮上的预告天数与实际排程一致', () => {
    for (
      let repetition = 0;
      repetition < REVIEW_INTERVAL_DAYS.length;
      repetition += 1
    ) {
      for (const grade of ['forgot', 'fuzzy', 'recalled'] as const) {
        expect(previewIntervalDays(repetition, grade)).toBe(
          scheduleNextReviewByGrade(
            scheduleAtRepetition(repetition),
            grade,
            START,
          ).intervalDays,
        );
      }
    }
  });

  test('掌握度：不会 -1、模糊不变、会了 +1，夹在 0–5', () => {
    expect(applyMasteryDelta(0, 'forgot')).toBe(0);
    expect(applyMasteryDelta(3, 'fuzzy')).toBe(3);
    expect(applyMasteryDelta(5, 'recalled')).toBe(5);
    expect(applyMasteryDelta(2, 'recalled')).toBe(3);
  });

  test('旧记录只有 is_correct 时，对按「会了」、错按「不会」解释', () => {
    expect(recallGradeFromStoredValue(null, 1)).toBe('recalled');
    expect(recallGradeFromStoredValue(null, 0)).toBe('forgot');
    expect(recallGradeFromStoredValue(1, 0)).toBe('fuzzy');
    expect(recallGradeFromStoredValue(2, 0)).toBe('recalled');
  });

  test('复习小结统计三档数量、会了占比与平均用时', () => {
    const summary = summarizeReviewSession([
      { grade: 'recalled', elapsedMilliseconds: 10_000 },
      { grade: 'fuzzy', elapsedMilliseconds: 20_000 },
      { grade: 'recalled', elapsedMilliseconds: 30_000 },
      { grade: 'forgot', elapsedMilliseconds: -5 },
    ]);
    expect(summary).toEqual({
      total: 4,
      forgot: 1,
      fuzzy: 1,
      recalled: 2,
      recalledRatio: 0.5,
      averageSeconds: 15,
    });
    expect(summarizeReviewSession([]).averageSeconds).toBe(0);
  });
});
