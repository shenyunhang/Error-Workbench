/** 导出 Markdown 的纯格式层：按知识点 / 难度 / 来源 / 学科 / 学生分组，含 LaTeX 与原图引用。 */

import type { DimensionSelection } from '../dimensions/dimensionFilter';

export interface MarkdownAttachment {
  relativePath: string;
  mimeType: string;
  boundingBox: string | null;
}

export interface MarkdownProblem {
  identifier: string;
  stemText: string;
  stemLatex: string;
  answer: string;
  analysis: string;
  errorCause: string;
  stepByStepSolution: string;
  knowledgePoints: string[];
  difficulty: number;
  masteryLevel: number;
  source: string;
  attachments: MarkdownAttachment[];
  updatedAt: number;
  /** 归属档案名称；旧调用方可省略，渲染时显示「未分类 / 未分配」。 */
  subjectName?: string | null;
  studentName?: string | null;
}

export type MarkdownGrouping =
  | 'knowledgePoint'
  | 'difficulty'
  | 'source'
  | 'subject'
  | 'student'
  | 'none';

export interface MarkdownExportOptions {
  title?: string;
  exportedAt?: number;
  grouping?: MarkdownGrouping;
  includeImages?: boolean;
  includeAnswers?: boolean;
  /** 导出范围跟随顶栏当前的学生与学科，由导出器透传给 searchProblems。 */
  dimension?: DimensionSelection;
}

export const MARKDOWN_EXPORT_DEFAULT_TITLE = '错题集';
export const UNCLASSIFIED_GROUP_LABEL = '未分类';

function escapeHeading(value: string): string {
  return value.split('\n').join(' ').replace(/\s+/g, ' ').trim();
}

function safeImageFileName(relativePath: string): string {
  return relativePath.split('/').join('_');
}

function renderLatexBlock(latex: string): string {
  const trimmed = latex.trim();
  if (trimmed.length === 0) {
    return '';
  }
  return `\`\`\`latex\n${trimmed}\n\`\`\`\n\n`;
}

function renderProblem(
  problem: MarkdownProblem,
  index: number,
  options: Required<Pick<MarkdownExportOptions, 'includeImages' | 'includeAnswers'>>,
): string {
  const parts: string[] = [];
  parts.push(`### 第 ${index + 1} 题\n\n`);
  parts.push(`${problem.stemText.trim() || '（题干为空）'}\n\n`);
  parts.push(renderLatexBlock(problem.stemLatex));

  if (options.includeImages) {
    for (const attachment of problem.attachments) {
      if (attachment.relativePath.length === 0) {
        continue;
      }
      parts.push(
        `![原图 ${safeImageFileName(attachment.relativePath)}](attachments/${attachment.relativePath})\n\n`,
      );
    }
  }

  parts.push(
    `- 难度：${problem.difficulty} / 掌握度：${problem.masteryLevel} / 来源：${escapeHeading(problem.source) || '未记录'}\n`,
  );
  parts.push(
    `- 知识点：${problem.knowledgePoints.length > 0 ? problem.knowledgePoints.map(escapeHeading).join('、') : '未标注'}\n`,
  );
  parts.push(
    `- 学科：${escapeHeading(problem.subjectName ?? '') || '未分类'}\n`,
  );
  parts.push(
    `- 学生：${escapeHeading(problem.studentName ?? '') || '未分配'}\n`,
  );
  parts.push(`- 题目标识：\`${problem.identifier}\`\n\n`);

  if (options.includeAnswers) {
    parts.push(`**答案**\n\n${problem.answer.trim() || '（未填写）'}\n\n`);
    parts.push(`**解析**\n\n${problem.analysis.trim() || '（未填写）'}\n\n`);
    if (problem.stepByStepSolution.trim().length > 0) {
      parts.push(
        `**分步解析**\n\n${problem.stepByStepSolution.trim()}\n\n`,
      );
    }
    if (problem.errorCause.trim().length > 0) {
      parts.push(`**错因**\n\n${problem.errorCause.trim()}\n\n`);
    }
  }

  return parts.join('');
}

function groupLabel(
  problem: MarkdownProblem,
  grouping: MarkdownGrouping,
): string {
  if (grouping === 'difficulty') {
    return `难度 ${Math.max(0, Math.min(5, Math.round(problem.difficulty)))}`;
  }
  if (grouping === 'source') {
    return escapeHeading(problem.source) || UNCLASSIFIED_GROUP_LABEL;
  }
  if (grouping === 'knowledgePoint') {
    return problem.knowledgePoints.length > 0
      ? problem.knowledgePoints.map(escapeHeading).join(' / ')
      : UNCLASSIFIED_GROUP_LABEL;
  }
  if (grouping === 'subject') {
    return escapeHeading(problem.subjectName ?? '') || '未分类学科';
  }
  if (grouping === 'student') {
    return escapeHeading(problem.studentName ?? '') || '未分配学生';
  }
  return '全部错题';
}

export function buildMarkdownDocument(
  problems: readonly MarkdownProblem[],
  options: MarkdownExportOptions = {},
): string {
  const title = options.title ?? MARKDOWN_EXPORT_DEFAULT_TITLE;
  const exportedAt = options.exportedAt ?? Date.now();
  const grouping = options.grouping ?? 'knowledgePoint';
  const includeImages = options.includeImages ?? true;
  const includeAnswers = options.includeAnswers ?? true;

  const header = [
    `# ${escapeHeading(title)}\n\n`,
    `> 导出时间：${new Date(exportedAt).toLocaleString()} · 共 ${problems.length} 道题 · 分组方式：${grouping}\n\n`,
  ].join('');

  const groups = new Map<string, MarkdownProblem[]>();
  for (const problem of problems) {
    const label = groupLabel(problem, grouping);
    const existing = groups.get(label);
    if (existing !== undefined) {
      existing.push(problem);
    } else {
      groups.set(label, [problem]);
    }
  }

  if (groups.size === 0) {
    return `${header}_本机暂无可导出的错题。_\n`;
  }

  const body = [...groups.entries()]
    .map(([label, entries]) => {
      const sectionTitle = grouping === 'none' ? '' : `## ${label}\n\n`;
      const problemsText = entries
        .map((problem, index) =>
          renderProblem(problem, index, { includeImages, includeAnswers }),
        )
        .join('');
      return `${sectionTitle}${problemsText}`;
    })
    .join('');

  return `${header}${body}`;
}
