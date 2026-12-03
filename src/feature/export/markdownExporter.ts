import RNFS from 'react-native-fs';
import { readAttachmentBase64 } from '../../data/attachment_store';
import {
  getProblemById,
  searchProblems,
  setSetting,
} from '../../data/database/repository';
import {
  buildMarkdownDocument,
  type MarkdownExportOptions,
  type MarkdownProblem,
} from './markdown';

export const MARKDOWN_EXPORT_DIRECTORY = `${RNFS.ExternalDirectoryPath}/export`;

export interface MarkdownExportResult {
  filePath: string;
  problemCount: number;
  attachmentCount: number;
  byteLength: number;
}

function buildExportFileName(exportedAt: number): string {
  const stamp = new Date(exportedAt)
    .toISOString()
    .replace(/[:.]/g, '-')
    .replace('T', '-')
    .replace('Z', '');
  return `error-workbench-${stamp}.md`;
}

/** 附件目录可能是 xx/yyy.jpg 两级结构，写入前逐级建目录。 */
async function ensureParentDirectory(absolutePath: string): Promise<void> {
  const parentDirectory = absolutePath.slice(
    0,
    absolutePath.lastIndexOf('/'),
  );
  await RNFS.mkdir(parentDirectory);
}

function mapProblemDetail(
  detail: NonNullable<ReturnType<typeof getProblemById>>,
): MarkdownProblem {
  return {
    identifier: detail.identifier,
    stemText: detail.stemText,
    stemLatex: detail.stemLatex,
    answer: detail.answer,
    analysis: detail.analysis,
    errorCause: detail.errorCause,
    stepByStepSolution: detail.stepByStepSolution,
    knowledgePoints: detail.knowledgePoints,
    difficulty: detail.difficulty,
    masteryLevel: detail.masteryLevel,
    source: detail.source,
    attachments: detail.attachments
      .filter(attachment => attachment.relativePath.length > 0)
      .map(attachment => ({
        relativePath: attachment.relativePath,
        mimeType: attachment.mimeType,
        boundingBox: attachment.boundingBox,
      })),
    updatedAt: detail.updatedAt,
    subjectName: detail.subjectName,
    studentName: detail.studentName,
  };
}

/**
 * 把本机全部未删除错题写成一个 Markdown 文件，并把引用到的原图复制到
 * 同级 attachments/ 目录，保证 `![原图](attachments/...)` 链接可直接打开。
 */
export async function exportProblemsAsMarkdown(
  options: MarkdownExportOptions = {},
): Promise<MarkdownExportResult> {
  const exportedAt = options.exportedAt ?? Date.now();
  const includeImages = options.includeImages ?? true;
  const records = searchProblems({
    limit: 100_000,
    dimension: options.dimension,
  });
  const problems: MarkdownProblem[] = [];
  for (const record of records) {
    const detail = getProblemById(record.id);
    if (detail !== null) {
      problems.push(mapProblemDetail(detail));
    }
  }

  const markdown = buildMarkdownDocument(problems, {
    ...options,
    exportedAt,
    includeImages,
  });

  await RNFS.mkdir(MARKDOWN_EXPORT_DIRECTORY);
  const filePath = `${MARKDOWN_EXPORT_DIRECTORY}/${buildExportFileName(exportedAt)}`;
  await RNFS.writeFile(filePath, markdown, 'utf8');

  let attachmentCount = 0;
  if (includeImages) {
    const relativePaths = new Set<string>();
    for (const problem of problems) {
      for (const attachment of problem.attachments) {
        relativePaths.add(attachment.relativePath);
      }
    }
    for (const relativePath of relativePaths) {
      try {
        const destination = `${MARKDOWN_EXPORT_DIRECTORY}/attachments/${relativePath}`;
        await ensureParentDirectory(destination);
        if (!(await RNFS.exists(destination))) {
          const base64Content = await readAttachmentBase64(relativePath);
          await RNFS.writeFile(destination, base64Content, 'base64');
        }
        attachmentCount += 1;
      } catch {
        // 单个附件缺失不影响整份 Markdown；文档里的链接会指向未复制的文件。
      }
    }
  }

  setSetting('local_last_markdown_exported_at', String(exportedAt));
  return {
    filePath,
    problemCount: problems.length,
    attachmentCount,
    byteLength: markdown.length,
  };
}
