/**
 * 自动识别学科：把模型给出的学科名对到本机已有的学科档案。
 *
 * 提示词会把本机学科档案的名称列给模型，要求它从中选一个；模型仍可能回
 * 「Math」「数学（一年级）」「道德与法治」这类写法，这里先归一成规范名称，
 * 再按「同名 → 同义 → 档案名包含规范名」三步匹配。对不上时返回 null，
 * 调用方保留当前划分里的学科，不会凭空新建档案。
 *
 * 纯 TypeScript，不依赖 React Native、SQLite 或网络。
 */

export interface SubjectChoice {
  id: string;
  name: string;
}

/** 规范名称 → 常见写法（全部小写比较）。 */
const SUBJECT_ALIASES: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['语文', ['语文', '国语', '汉语', 'chinese', 'yuwen']],
  ['数学', ['数学', 'math', 'maths', 'mathematics', 'shuxue']],
  ['英语', ['英语', '英文', 'english']],
  ['物理', ['物理', 'physics']],
  ['化学', ['化学', 'chemistry']],
  ['生物', ['生物', 'biology']],
  ['历史', ['历史', 'history']],
  ['地理', ['地理', 'geography']],
  ['政治', ['政治', '道德与法治', '道法', '思想品德', '思品', 'politics']],
  ['科学', ['科学', 'science']],
];

const MAXIMUM_SUBJECT_NAME_LENGTH = 20;

/** 去掉「学科：」前缀、括号里的年级说明与首尾标点，统一成规范名称；空值返回 null。 */
export function normalizeRecognizedSubject(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const cleaned = raw
    .trim()
    .replace(/^(?:学科|科目|subject)\s*[:：]\s*/i, '')
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/^[\s"'“”「」]+|[\s"'“”「」。.]+$/g, '')
    .trim();
  if (cleaned.length === 0 || /^(?:未知|无法判断|unknown|null|none)$/i.test(cleaned)) {
    return null;
  }
  const lower = cleaned.toLowerCase();
  for (const [canonical, aliases] of SUBJECT_ALIASES) {
    if (aliases.includes(lower)) {
      return canonical;
    }
  }
  return cleaned.slice(0, MAXIMUM_SUBJECT_NAME_LENGTH);
}

function canonicalOf(name: string): string {
  return normalizeRecognizedSubject(name) ?? String(name).trim();
}

/** 把识别出的学科对到学科档案；对不上返回 null。 */
export function resolveRecognizedSubjectId(
  recognizedName: string | null,
  subjects: readonly SubjectChoice[],
): string | null {
  if (typeof recognizedName !== 'string' || recognizedName.trim().length === 0) {
    return null;
  }
  const exact = subjects.find(subject => subject.name.trim() === recognizedName);
  if (exact !== undefined) {
    return exact.id;
  }
  const canonical = canonicalOf(recognizedName);
  const sameCanonical = subjects.find(
    subject => canonicalOf(subject.name) === canonical,
  );
  if (sameCanonical !== undefined) {
    return sameCanonical.id;
  }
  // 用户把档案改成「小学数学」「一年级语文」时仍能对上。
  const containing = subjects.filter(subject => subject.name.includes(canonical));
  return containing.length === 1 ? containing[0].id : null;
}

/** 提示词里列给模型的候选学科：本机档案名去重，空列表时用九门内置学科兜底。 */
export function listSubjectNamesForPrompt(
  subjects: readonly SubjectChoice[],
): string[] {
  const names = subjects
    .map(subject => subject.name.trim())
    .filter(name => name.length > 0);
  const unique = Array.from(new Set(names));
  return unique.length > 0
    ? unique
    : ['语文', '数学', '英语', '物理', '化学', '生物', '历史', '地理', '政治'];
}

/** 校对页「整批归属」里的一行说明。 */
export function describeSubjectRecognition(
  recognizedName: string | null,
  resolvedSubjectId: string | null,
): string | null {
  if (recognizedName === null) {
    return null;
  }
  return resolvedSubjectId !== null
    ? `已按照片内容自动识别为「${recognizedName}」，如不对可在下面改选。`
    : `照片内容识别为「${recognizedName}」，但学科档案里没有对应项，请在下面手动选择，或先到档案管理新建该学科。`;
}
