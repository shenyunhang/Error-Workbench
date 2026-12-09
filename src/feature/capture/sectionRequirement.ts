import type { ProblemCandidateResult } from '../artificial_intelligence/types';

/**
 * 云端已经按题给出 sectionTitle（所属大题的要求原文，例如「3. 找规律填数」），
 * 但历史上它只用于过滤听力/抄写题、判断题干在格子哪一侧、给编号行分组，
 * 并没有写进 stemText；结果入库的题干只剩「(4) __，17，15，__」这样的子题信息，
 * 出卷、复习与详情页都看不到大题要求。
 *
 * 这一层在题界后处理之后、转成可编辑候选之前，把大题要求补到每道题的题干前，
 * 去掉标题里的大题编号并用换行分两行，不改变提示词，也不增加云端输出长度。
 * 纯 TypeScript，不依赖 React Native、SQLite 或网络。
 */

/** 标题最长保留多少字符，避免模型把整段文字塞进 sectionTitle。 */
export const SECTION_REQUIREMENT_MAXIMUM_LENGTH = 120;

/**
 * 大题要求与子题题干之间用换行分两行，不再用冒号。
 * 校对页的 extractProblemItems() 把换行当并列项分隔符，所以由
 * separateSectionRequirementLine() 先剥掉第一行再决定是否提供「拆分此候选」；
 * 用户真的点拆分时，第一行作为共同前缀回到每一道拆出来的题目前面。
 */
export const SECTION_REQUIREMENT_SEPARATOR = '\n';

/**
 * 大题标题原文常带编号「1.」「一、」「(1)」，去掉前导编号只留要求文字。
 * 子题题干里的编号不在这里处理：numberedRowMerging.ts 还要靠它判定整行锚。
 */
const SECTION_TITLE_NUMBER_PREFIX =
  /^\s*(?:\d{1,3}\s*[.、)]|[（(]\s*\d{1,3}\s*[)）]|[一二三四五六七八九十]+\s*[.、]|[（(]\s*[一二三四五六七八九十]+\s*[)）])\s*/;

export function stripSectionTitleNumber(value: string): string {
  return value.replace(SECTION_TITLE_NUMBER_PREFIX, '').trim();
}

function normalizeText(value: string | null | undefined): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** 去掉标题末尾的冒号、逗号与空白，避免拼出「看拼音写词语：：\nxiǎo niǎo」。 */
function stripTrailingPunctuation(value: string): string {
  return value.replace(/[：:、，,；;\s]+$/, '');
}

/**
 * 大题要求优先，本道题没给 sectionTitle 时回落到整页的 groupTitle；
 * 两者都为空返回 null。去掉前导大题编号与尾随标点，超长截断。
 */
export function resolveSectionRequirement(
  sectionTitle: string | null | undefined,
  groupTitle: string | null | undefined,
): string | null {
  const candidate =
    stripSectionTitleNumber(
      stripTrailingPunctuation(normalizeText(sectionTitle)),
    ) ||
    stripSectionTitleNumber(
      stripTrailingPunctuation(normalizeText(groupTitle)),
    );
  if (candidate.length === 0) {
    return null;
  }
  return candidate.slice(0, SECTION_REQUIREMENT_MAXIMUM_LENGTH);
}

/** 题干为空、没有要求，或题干已经含这段要求时不重复拼。 */
export function attachSectionRequirementToStemText(
  stemText: string,
  requirement: string | null,
): string {
  const text = normalizeText(stemText);
  if (text.length === 0 || requirement === null) {
    return text;
  }
  const title = stripSectionTitleNumber(
    stripTrailingPunctuation(normalizeText(requirement)),
  );
  if (title.length === 0 || text === title || text.includes(title)) {
    return text;
  }
  return `${title}${SECTION_REQUIREMENT_SEPARATOR}${text}`;
}

/**
 * 批量补全：只改 stemText，sectionTitle、题界、题型与其它字段一律不动，
 * 让后续 createEditableCandidate() 拿到完整题干而不需要知道拼接口径。
 */
export function attachSectionRequirements(
  results: readonly ProblemCandidateResult[],
  groupTitle: string | null | undefined,
): ProblemCandidateResult[] {
  return results.map(result => ({
    ...result,
    stemText: attachSectionRequirementToStemText(
      result.stemText,
      resolveSectionRequirement(result.sectionTitle, groupTitle),
    ),
  }));
}

export interface SectionRequirementLines {
  /** 第一行的大题要求；不是「要求 + 题干」结构时为 null。 */
  requirement: string | null;
  /** 去掉第一行后的题干；没有要求行时就是原文本。 */
  body: string;
}

/**
 * 分号是明确的并列项分隔符，含分号的第一行不是大题要求；
 * 顿号不排除，因为「看一看、写一写」这类大题标题本身常带顿号。
 */
function looksLikeSectionRequirementLine(value: string): boolean {
  const title = value.trim();
  return (
    title.length > 0 &&
    title.length <= SECTION_REQUIREMENT_MAXIMUM_LENGTH &&
    !/[\n\r；;]/.test(title)
  );
}

/**
 * 把「大题要求\n子题题干」拆成两半，供校对页判断可否拆分、以及拆分后
 * 把要求行作为共同前缀补回每一道小题。普通单行题干原样返回 body。
 */
export function separateSectionRequirementLine(
  stemText: string,
): SectionRequirementLines {
  const lines = stemText.split(/\r?\n/);
  if (lines.length < 2 || !looksLikeSectionRequirementLine(lines[0])) {
    return { requirement: null, body: stemText };
  }
  const requirement = lines[0].trim();
  const body = lines.slice(1).join('\n').trim();
  return body.length > 0
    ? { requirement, body }
    : { requirement: null, body: stemText };
}

/**
 * 把上一版拼出来的「带编号大题要求：子题题干」整理成「大题要求\n子题题干」。
 * 只认第一段无换行、不超过 120 字、后面还有内容的第一个全角冒号；
 * 已经是两行、没有冒号或冒号后为空的题干原样返回，重复执行不会叠加换行。
 */
export function cleanLegacyStemText(stemText: string): string {
  const text = normalizeText(stemText);
  if (text.length === 0 || text.includes('\n')) {
    return text;
  }
  const separatorIndex = text.indexOf('：');
  if (separatorIndex <= 0) {
    return text;
  }
  const title = stripSectionTitleNumber(
    stripTrailingPunctuation(text.slice(0, separatorIndex)),
  );
  const body = text.slice(separatorIndex + 1).trim();
  if (
    title.length === 0 ||
    title.length > SECTION_REQUIREMENT_MAXIMUM_LENGTH ||
    body.length === 0 ||
    /[；;]/.test(title)
  ) {
    return text;
  }
  return `${title}${SECTION_REQUIREMENT_SEPARATOR}${body}`;
}
