/**
 * 识别结果的录入规则：听力题、抄写题不录入。
 *
 * 第一道关在提示词里（要求模型把这两类大题写进 skippedSections，不放进 problems）；
 * 这里是第二道关：模型偶尔仍把听力或抄写小题放进 problems 时，按所属大题标题
 * 和题干里的指令词把它们剔除，并合并进跳过清单，校对页据此告诉用户跳过了什么。
 *
 * 纯 TypeScript，不依赖 React Native、SQLite 或网络。
 */

export type SkippedSectionReason = 'listening' | 'copying';

export interface SkippedSection {
  title: string;
  reason: SkippedSectionReason;
  /** 被跳过的小题数；模型没给、也无法统计时为 null。 */
  itemCount: number | null;
}

/** 大题标题里出现这些指令词就是听力题。「听写」是默写字词，不算听力题。 */
const LISTENING_SECTION_PATTERN =
  /听录音|听音|听一听|听力|听对话|听短文|听句子|听后|\blisten(?:ing)?\b/i;

/**
 * 题干里只认明确的听力指令，避免把阅读题里的普通单词 listen 误判：
 * 例如「Tom likes to listen to music.」不能因为含 listen 被丢掉。
 */
const LISTENING_STEM_PATTERN =
  /听录音|听力部分|^\s*(?:[IVX]+\.|\d+[.、])?\s*listen\s+and\b/i;

const COPYING_PATTERN = /抄写|抄一抄|照抄|描红|描一描|临写|临摹|\bcopy\b/i;

const SKIPPED_SECTION_REASONS: readonly SkippedSectionReason[] = [
  'listening',
  'copying',
];

export function classifyExcludedSection(
  sectionTitle: string,
): SkippedSectionReason | null {
  if (LISTENING_SECTION_PATTERN.test(sectionTitle)) {
    return 'listening';
  }
  if (COPYING_PATTERN.test(sectionTitle)) {
    return 'copying';
  }
  return null;
}

export function classifyExcludedProblem(problem: {
  sectionTitle: string;
  stemText: string;
}): SkippedSectionReason | null {
  const bySection = classifyExcludedSection(problem.sectionTitle);
  if (bySection !== null) {
    return bySection;
  }
  if (LISTENING_STEM_PATTERN.test(problem.stemText)) {
    return 'listening';
  }
  if (COPYING_PATTERN.test(problem.stemText)) {
    return 'copying';
  }
  return null;
}

function readText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function readReason(value: unknown): SkippedSectionReason | null {
  const text = readText(value).toLowerCase();
  if ((SKIPPED_SECTION_REASONS as readonly string[]).includes(text)) {
    return text as SkippedSectionReason;
  }
  if (/听|listen/.test(text)) {
    return 'listening';
  }
  if (/抄|描|copy/.test(text)) {
    return 'copying';
  }
  return null;
}

/** 解析模型返回的 skippedSections；理由无法识别的条目丢弃，标题缺失时用理由兜底。 */
export function parseSkippedSections(raw: unknown): SkippedSection[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const sections: SkippedSection[] = [];
  for (const item of raw) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) {
      continue;
    }
    const record = item as Record<string, unknown>;
    const reason = readReason(record.reason);
    if (reason === null) {
      continue;
    }
    const itemCount =
      typeof record.itemCount === 'number' &&
      Number.isFinite(record.itemCount) &&
      record.itemCount >= 0
        ? Math.round(record.itemCount)
        : null;
    sections.push({
      title: readText(record.title).slice(0, 80),
      reason,
      itemCount,
    });
  }
  return mergeSkippedSections(sections);
}

/** 同一大题、同一理由只保留一条，小题数相加。 */
export function mergeSkippedSections(
  sections: readonly SkippedSection[],
): SkippedSection[] {
  const merged: SkippedSection[] = [];
  for (const section of sections) {
    const existing = merged.find(
      item => item.title === section.title && item.reason === section.reason,
    );
    if (existing === undefined) {
      merged.push({ ...section });
      continue;
    }
    existing.itemCount =
      existing.itemCount === null && section.itemCount === null
        ? null
        : (existing.itemCount ?? 0) + (section.itemCount ?? 0);
  }
  return merged;
}

export interface ExclusionOutcome<T> {
  kept: T[];
  skippedSections: SkippedSection[];
}

/**
 * 剔除仍混进 problems 的听力 / 抄写小题。被剔除的小题按所属大题归并，
 * 与模型自己报告的 skippedSections 合并后返回。
 */
export function excludeListeningAndCopyingProblems<
  T extends { sectionTitle: string; stemText: string },
>(
  problems: readonly T[],
  reportedSections: readonly SkippedSection[] = [],
): ExclusionOutcome<T> {
  const kept: T[] = [];
  const filtered: SkippedSection[] = [];
  for (const problem of problems) {
    const reason = classifyExcludedProblem(problem);
    if (reason === null) {
      kept.push(problem);
      continue;
    }
    filtered.push({
      title: problem.sectionTitle.slice(0, 80),
      reason,
      itemCount: 1,
    });
  }
  return {
    kept,
    skippedSections: mergeSkippedSections([...reportedSections, ...filtered]),
  };
}

const REASON_LABELS: Readonly<Record<SkippedSectionReason, string>> = {
  listening: '听力',
  copying: '抄写',
};

export function describeSkippedSectionReason(
  reason: SkippedSectionReason,
): string {
  return REASON_LABELS[reason];
}

/** 校对页与提示条共用：「已跳过：听力「Listen and tick」4 题；抄写「写生字」」。 */
export function describeSkippedSections(
  sections: readonly SkippedSection[],
): string | null {
  if (sections.length === 0) {
    return null;
  }
  const parts = sections.map(section => {
    const title = section.title.length > 0 ? `「${section.title}」` : '';
    const count =
      section.itemCount !== null && section.itemCount > 0
        ? ` ${section.itemCount} 题`
        : '';
    return `${REASON_LABELS[section.reason]}${title}${count}`;
  });
  return `按规则不录入听力题和抄写题，已跳过：${parts.join('；')}`;
}
