import type { ProblemCandidateResult } from '../artificial_intelligence/types';

/**
 * 云端已经按题给出 sectionTitle（所属大题的要求原文，例如「3. 找规律填数」），
 * 但历史上它只用于过滤听力/抄写题、判断题干在格子哪一侧、给编号行分组，
 * 并没有写进 stemText；结果入库的题干只剩「(4) __，17，15，__」这样的子题信息，
 * 出卷、复习与详情页都看不到大题要求。
 *
 * 这一层在题界后处理之后、转成可编辑候选之前，把大题要求补到每道题的题干前，
 * 不改变提示词，也不增加云端输出长度。纯 TypeScript，不依赖 React Native、
 * SQLite 或网络。
 */

/** 标题最长保留多少字符，避免模型把整段文字塞进 sectionTitle。 */
export const SECTION_REQUIREMENT_MAXIMUM_LENGTH = 120;

/**
 * 用全角冒号拼成一行，而不是换行：校对页的 extractProblemItems() 把换行与
 * 顿号、分号一样当作并列项分隔符，换行会让「大题要求」被误判成另一道题，
 * 出现「拆分此候选」提示甚至把标题拆成独立题目。冒号前的部分反而会被当成
 * 共同前缀，用户真要点拆分时仍保留在每一道题前面。
 */
export const SECTION_REQUIREMENT_SEPARATOR = '：';

function normalizeText(value: string | null | undefined): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** 去掉标题末尾的冒号、逗号与空白，避免拼出「看拼音写词语：：xiǎo niǎo」。 */
function stripTrailingPunctuation(value: string): string {
  return value.replace(/[：:、，,；;\s]+$/, '');
}

/**
 * 大题要求优先，本道题没给 sectionTitle 时回落到整页的 groupTitle；
 * 两者都为空返回 null。超长截断，避免一行标题把题干撑爆。
 */
export function resolveSectionRequirement(
  sectionTitle: string | null | undefined,
  groupTitle: string | null | undefined,
): string | null {
  const candidate =
    stripTrailingPunctuation(normalizeText(sectionTitle)) ||
    stripTrailingPunctuation(normalizeText(groupTitle));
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
  const title = stripTrailingPunctuation(normalizeText(requirement));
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
