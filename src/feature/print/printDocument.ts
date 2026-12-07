/**
 * 组卷打印的 HTML 生成。纯函数：输入题目与选项，输出一份完整的 A4 HTML，
 * 交给原生离屏 WebView → 系统打印框架（可选实体打印机或「另存为 PDF」）。
 *
 * 两种模板：
 * - practice 练习卷：只印题干与题图，每题下方留作答空白；答案与解析可放在最后
 *   单独一页，方便先做后对；
 * - notebook 错题本：每题一张卡片，含正确答案、解析、错因与掌握度，适合装订复盘。
 *
 * 题图按题界裁切：外层容器按「题界宽高 × 原图宽高」定比例并 overflow:hidden，
 * 内层 <img> 按 1/width、1/height 放大后用负的 left/top 平移，使题界正好落进容器。
 * 原图尺寸未知时退回整图显示，不会裁错。原图与去手写空白题图都走同一条尺寸链路：
 * 默认 auto 按题干与答案字数逐题给 mm 预算，固定档给同一组上限，始终保留原图比例。
 */
import type { NormalizedBoundingBox } from '../artificial_intelligence/types';
import {
  describeErrorCauseCategory,
  type ErrorCauseCategory,
} from '../error_cause/errorCauseCategory';

export type PrintTemplate = 'practice' | 'notebook';
export type AnswerSpace = 'none' | 'small' | 'large';
export type FigureSize = 'auto' | 'small' | 'medium' | 'large';
export type FixedFigureSize = Exclude<FigureSize, 'auto'>;

export interface FigureLimitsMm {
  maxWidth: number;
  maxHeight: number;
}

export const FIGURE_SIZE_LABELS: Record<FigureSize, string> = {
  auto: '自动',
  small: '小',
  medium: '中',
  large: '大',
};

/** 固定档的题图最大宽 / 最大高（mm）；两者按题界宽高比取更紧的一条。 */
export const FIGURE_SIZE_LIMITS_MM: Record<FixedFigureSize, FigureLimitsMm> = {
  small: { maxWidth: 55, maxHeight: 30 },
  medium: { maxWidth: 85, maxHeight: 46 },
  large: { maxWidth: 120, maxHeight: 70 },
};

/**
 * 自动档：按题干（含公式文本）与答案的非空白字符数逐题给题图一份尺寸预算。
 * 文字越多图越小；上限锁在中档，避免短题干把题图放大回几乎满页宽。
 */
export const AUTOMATIC_FIGURE_MAXIMUM_LIMITS_MM = FIGURE_SIZE_LIMITS_MM.medium;
export const AUTOMATIC_FIGURE_MINIMUM_LIMITS_MM: FigureLimitsMm = {
  maxWidth: 40,
  maxHeight: 22,
};
export const AUTOMATIC_FIGURE_TEXT_LENGTH_MINIMUM = 12;
export const AUTOMATIC_FIGURE_TEXT_LENGTH_MAXIMUM = 160;

/** 参与自动档字数统计的文本，只取题目与答案，不含解析、错因与页眉。 */
export interface FigureSizingText {
  stemText: string;
  stemLatex: string;
  answer: string;
}

export interface PrintOptions {
  template: PrintTemplate;
  title: string;
  /** 页眉里的学生 / 学科说明，例如「小明 · 数学」；空串不显示。 */
  subtitle: string;
  includeImages: boolean;
  includeAnswers: boolean;
  answerSpace: AnswerSpace;
  /** 题图大小；默认 auto 按题干与答案文本逐题调整，固定档直接给 mm 上限。 */
  figureSize: FigureSize;
  /** 有去手写后的空白题图时优先使用（只对练习卷有意义，错题本保留原貌）。 */
  preferCleanImage: boolean;
  generatedAt: number;
}

export interface PrintImage {
  /** 相对于打印基址（附件目录）的路径。 */
  relativePath: string;
  boundingBox: NormalizedBoundingBox | null;
  /** 原图像素尺寸；未知时为 null，按整图显示。 */
  naturalSize: { width: number; height: number } | null;
}

export interface PrintProblem {
  identifier: string;
  stemText: string;
  stemLatex: string;
  answer: string;
  analysis: string;
  errorCause: string;
  errorCauseCategory: ErrorCauseCategory | null;
  knowledgePoints: readonly string[];
  masteryLevel: number;
  subjectName: string;
  originalImage: PrintImage | null;
  cleanImage: PrintImage | null;
}

export const DEFAULT_PRINT_OPTIONS: Omit<PrintOptions, 'generatedAt'> = {
  template: 'practice',
  title: '错题重练卷',
  subtitle: '',
  includeImages: true,
  includeAnswers: true,
  answerSpace: 'small',
  figureSize: 'auto',
  preferCleanImage: true,
};

/** 单次组卷上限：WebView 一次排版过多高清原图容易内存吃紧。 */
export const MAXIMUM_PRINT_PROBLEM_COUNT = 60;

export const ANSWER_SPACE_HEIGHT_MM: Record<AnswerSpace, number> = {
  none: 0,
  small: 28,
  large: 60,
};

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 转义后把换行变成 <br>，保留题干里的分行与缩进。 */
export function formatMultilineText(value: string): string {
  return escapeHtml(value.trim()).replace(/\r?\n/g, '<br>');
}

/** 附件相对路径逐段编码，防止空格、# 等字符打断 URL。 */
export function encodeRelativePath(relativePath: string): string {
  return relativePath
    .split('/')
    .filter(segment => segment.length > 0)
    .map(segment => encodeURIComponent(segment))
    .join('/');
}

function formatNumber(value: number): string {
  return String(Math.round(value * 10000) / 10000);
}

export function selectPrintImage(
  problem: PrintProblem,
  options: Pick<PrintOptions, 'template' | 'preferCleanImage'>,
): PrintImage | null {
  if (
    options.template === 'practice' &&
    options.preferCleanImage &&
    problem.cleanImage !== null
  ) {
    return problem.cleanImage;
  }
  return problem.originalImage;
}

/**
 * 题界裁切的 CSS 数值。返回 null 表示不裁切（无题界、题界近似整图或尺寸未知）。
 * aspectRatio = 题界像素宽 / 题界像素高；其余为百分比。
 */
export function computeCropStyle(image: PrintImage): {
  aspectRatio: number;
  widthPercent: number;
  heightPercent: number;
  leftPercent: number;
  topPercent: number;
} | null {
  const box = image.boundingBox;
  const size = image.naturalSize;
  if (box === null || size === null || size.width <= 0 || size.height <= 0) {
    return null;
  }
  if (box.width <= 0 || box.height <= 0) {
    return null;
  }
  if (box.width >= 0.98 && box.height >= 0.98) {
    return null;
  }
  return {
    aspectRatio: (box.width * size.width) / (box.height * size.height),
    widthPercent: 100 / box.width,
    heightPercent: 100 / box.height,
    leftPercent: (-box.x / box.width) * 100,
    topPercent: (-box.y / box.height) * 100,
  };
}

export function resolveFigureSize(value: unknown): FigureSize {
  return value === 'auto' || value === 'small' || value === 'medium' || value === 'large'
    ? value
    : 'auto';
}

/** 题干、公式与答案的非空白字符数，作为自动档的输入。 */
export function countFigureSizingCharacters(text: FigureSizingText): number {
  return [text.stemText, text.stemLatex, text.answer].reduce(
    (total, field) => total + field.replace(/\s/g, '').length,
    0,
  );
}

/** 文字越多，给题图的宽高预算越小；在最小与最大预算之间线性插值。 */
export function computeAutomaticFigureLimitsMm(
  text: FigureSizingText,
): FigureLimitsMm {
  const count = countFigureSizingCharacters(text);
  const span =
    AUTOMATIC_FIGURE_TEXT_LENGTH_MAXIMUM - AUTOMATIC_FIGURE_TEXT_LENGTH_MINIMUM;
  const ratio = Math.min(
    1,
    Math.max(0, (count - AUTOMATIC_FIGURE_TEXT_LENGTH_MINIMUM) / span),
  );
  const maximum = AUTOMATIC_FIGURE_MAXIMUM_LIMITS_MM;
  const minimum = AUTOMATIC_FIGURE_MINIMUM_LIMITS_MM;
  return {
    maxWidth: Math.round(maximum.maxWidth + (minimum.maxWidth - maximum.maxWidth) * ratio),
    maxHeight: Math.round(maximum.maxHeight + (minimum.maxHeight - maximum.maxHeight) * ratio),
  };
}

export type FigureSizingInput = FigureSize | FigureLimitsMm;

/**
 * 把「档位」或「已经算好的预算」收敛成一份 mm 上限。auto 档需要逐题文本；
 * 拿不到文本（例如只想知道上限）时退回中档，不擅自放大。
 */
export function resolveFigureLimits(
  input: FigureSizingInput,
  text?: FigureSizingText,
): FigureLimitsMm {
  if (typeof input === 'object' && input !== null) {
    return input;
  }
  const size = resolveFigureSize(input);
  if (size === 'auto') {
    return text === undefined
      ? AUTOMATIC_FIGURE_MAXIMUM_LIMITS_MM
      : computeAutomaticFigureLimitsMm(text);
  }
  return FIGURE_SIZE_LIMITS_MM[size];
}

/**
 * 裁切容器的宽度（mm）。高度 = 宽度 / aspectRatio，因此宽度还要受
 * maxHeight × aspectRatio 约束；这样竖高题图也不会超高，且 img 的百分比
 * 定位仍基于同一比例，不会被拉伸或截断。
 */
export function computeFigureWidthMm(
  aspectRatio: number,
  input: FigureSizingInput,
): number {
  const limits = resolveFigureLimits(input);
  const ratio =
    Number.isFinite(aspectRatio) && aspectRatio > 0 ? aspectRatio : 1;
  return Math.min(limits.maxWidth, limits.maxHeight * ratio);
}

export function renderImageHtml(
  image: PrintImage,
  sizing: FigureSizingInput = 'auto',
): string {
  const source = encodeRelativePath(image.relativePath);
  const limits = resolveFigureLimits(sizing);
  const crop = computeCropStyle(image);
  if (crop === null) {
    return (
      `<div class="figure"><img class="figure-full" src="${source}" alt="" ` +
      `style="max-width:${limits.maxWidth}mm;max-height:${limits.maxHeight}mm"></div>`
    );
  }
  const width = computeFigureWidthMm(crop.aspectRatio, limits);
  return (
    `<div class="figure"><div class="crop" style="width:${formatNumber(width)}mm;` +
    `aspect-ratio:${formatNumber(crop.aspectRatio)}">` +
    `<img src="${source}" alt="" style="width:${formatNumber(crop.widthPercent)}%;` +
    `height:${formatNumber(crop.heightPercent)}%;left:${formatNumber(crop.leftPercent)}%;` +
    `top:${formatNumber(crop.topPercent)}%"></div></div>`
  );
}

function formatDate(timestamp: number): string {
  const date = new Date(timestamp);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function renderStem(problem: PrintProblem): string {
  const stem =
    problem.stemText.trim().length > 0
      ? `<div class="stem">${formatMultilineText(problem.stemText)}</div>`
      : '';
  const latex =
    problem.stemLatex.trim().length > 0
      ? `<div class="latex">${formatMultilineText(problem.stemLatex)}</div>`
      : '';
  return stem + latex;
}

function renderMasteryDots(level: number): string {
  const clamped = Math.max(0, Math.min(5, Math.round(level)));
  return '●'.repeat(clamped) + '○'.repeat(5 - clamped);
}

function renderPracticeProblem(
  problem: PrintProblem,
  index: number,
  options: PrintOptions,
): string {
  const image = options.includeImages ? selectPrintImage(problem, options) : null;
  const spaceHeight = ANSWER_SPACE_HEIGHT_MM[options.answerSpace];
  return (
    `<section class="problem"><div class="problem-head"><span class="index">${index + 1}</span>` +
    (problem.subjectName.length > 0
      ? `<span class="tag">${escapeHtml(problem.subjectName)}</span>`
      : '') +
    `</div>${renderStem(problem)}${image === null ? '' : renderImageHtml(image, resolveFigureLimits(options.figureSize, problem))}` +
    (spaceHeight > 0
      ? `<div class="answer-space" style="height:${spaceHeight}mm"></div>`
      : '') +
    '</section>'
  );
}

function renderAnswerAppendix(problems: readonly PrintProblem[]): string {
  const rows = problems
    .map(
      (problem, index) =>
        `<div class="appendix-item"><span class="index small">${index + 1}</span><div>` +
        `<div><b>答案：</b>${problem.answer.trim().length > 0 ? formatMultilineText(problem.answer) : '（未记录）'}</div>` +
        (problem.analysis.trim().length > 0
          ? `<div class="muted"><b>解析：</b>${formatMultilineText(problem.analysis)}</div>`
          : '') +
        '</div></div>',
    )
    .join('');
  return `<section class="appendix"><h2>参考答案与解析</h2>${rows}</section>`;
}

function renderNotebookProblem(
  problem: PrintProblem,
  index: number,
  options: PrintOptions,
): string {
  const image = options.includeImages ? selectPrintImage(problem, options) : null;
  const knowledge =
    problem.knowledgePoints.length > 0
      ? `<div class="chips">${problem.knowledgePoints
          .map(point => `<span class="chip"># ${escapeHtml(point)}</span>`)
          .join('')}</div>`
      : '';
  const answerBlock = options.includeAnswers
    ? `<div class="block"><div class="block-title">正确答案</div><div>${
        problem.answer.trim().length > 0 ? formatMultilineText(problem.answer) : '（未记录）'
      }</div></div>` +
      (problem.analysis.trim().length > 0
        ? `<div class="block"><div class="block-title">解析</div><div>${formatMultilineText(problem.analysis)}</div></div>`
        : '')
    : '';
  const causeLabel = describeErrorCauseCategory(problem.errorCauseCategory);
  const causeBlock =
    `<div class="block cause"><div class="block-title">错因 · ${escapeHtml(causeLabel)}</div>` +
    `<div>${problem.errorCause.trim().length > 0 ? formatMultilineText(problem.errorCause) : '<span class="muted">（未记录，可手写补充）</span>'}</div></div>`;
  return (
    `<section class="problem card"><div class="problem-head"><span class="index">${index + 1}</span>` +
    (problem.subjectName.length > 0
      ? `<span class="tag">${escapeHtml(problem.subjectName)}</span>`
      : '') +
    `<span class="mastery">掌握度 ${renderMasteryDots(problem.masteryLevel)}</span></div>` +
    `${renderStem(problem)}${image === null ? '' : renderImageHtml(image, resolveFigureLimits(options.figureSize, problem))}` +
    `${answerBlock}${causeBlock}${knowledge}</section>`
  );
}

const PRINT_STYLES = `
@page { size: A4; margin: 14mm 14mm 16mm 14mm; }
* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { font-family: "Noto Sans CJK SC", "Source Han Sans SC", sans-serif; color: #17142C; font-size: 11pt; line-height: 1.6; margin: 0; }
header { border-bottom: 2px solid #6C4CF1; padding-bottom: 6px; margin-bottom: 12px; }
header h1 { font-size: 17pt; margin: 0; color: #17142C; }
header .meta { display: flex; justify-content: space-between; color: #6B6885; font-size: 9.5pt; margin-top: 4px; }
header .fill { color: #17142C; }
.problem { page-break-inside: avoid; break-inside: avoid; margin-bottom: 12px; }
.problem.card { border: 1px solid #E4DBFF; border-radius: 8px; padding: 10px 12px; }
.problem-head { display: flex; align-items: center; gap: 8px; margin-bottom: 4px; }
.index { display: inline-flex; align-items: center; justify-content: center; min-width: 22px; height: 22px; border-radius: 11px; background: #6C4CF1; color: #fff; font-weight: 700; font-size: 10pt; padding: 0 6px; }
.index.small { min-width: 18px; height: 18px; font-size: 9pt; }
.tag { color: #5533D8; background: #F1ECFF; border-radius: 4px; padding: 0 6px; font-size: 9pt; }
.mastery { margin-left: auto; color: #6B6885; font-size: 9pt; letter-spacing: 1px; }
.stem { white-space: normal; }
.latex { color: #2A2545; font-family: "Noto Sans Mono", monospace; font-size: 10pt; }
.figure { margin: 4px 0; }
.figure-full { display: block; }
.crop { position: relative; overflow: hidden; max-width: 100%; border-radius: 4px; }
.crop img { position: absolute; max-width: none; }
.answer-space { border: 1px dashed #C9C4DD; border-radius: 6px; margin-top: 6px; }
.block { margin-top: 6px; }
.block-title { font-weight: 700; color: #5533D8; font-size: 9.5pt; }
.block.cause .block-title { color: #C2410C; }
.chips { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; }
.chip { background: #F1ECFF; color: #5533D8; border-radius: 4px; padding: 0 6px; font-size: 9pt; }
.muted { color: #6B6885; }
.appendix { page-break-before: always; break-before: page; }
.appendix h2 { font-size: 14pt; border-bottom: 1px solid #E4DBFF; padding-bottom: 4px; }
.appendix-item { display: flex; gap: 8px; margin-bottom: 8px; page-break-inside: avoid; break-inside: avoid; }
footer { margin-top: 16px; color: #9C98B3; font-size: 8.5pt; text-align: center; }
`;

export function buildPrintDocument(
  problems: readonly PrintProblem[],
  options: PrintOptions,
): string {
  const limited = problems.slice(0, MAXIMUM_PRINT_PROBLEM_COUNT);
  const isPractice = options.template === 'practice';
  const body = limited
    .map((problem, index) =>
      isPractice
        ? renderPracticeProblem(problem, index, options)
        : renderNotebookProblem(problem, index, options),
    )
    .join('');
  const appendix =
    isPractice && options.includeAnswers && limited.length > 0
      ? renderAnswerAppendix(limited)
      : '';
  const subtitle =
    options.subtitle.trim().length > 0 ? `${escapeHtml(options.subtitle)} · ` : '';
  const meta = isPractice
    ? `<span>${subtitle}${limited.length} 题 · ${formatDate(options.generatedAt)}</span><span class="fill">姓名＿＿＿＿　用时＿＿＿＿　得分＿＿＿＿</span>`
    : `<span>${subtitle}${limited.length} 题 · ${formatDate(options.generatedAt)}</span><span>错题本</span>`;
  return (
    '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    `<title>${escapeHtml(options.title)}</title><style>${PRINT_STYLES}</style></head><body>` +
    `<header><h1>${escapeHtml(options.title)}</h1><div class="meta">${meta}</div></header>` +
    `${body}${appendix}<footer>错题工作台 · 本机生成</footer></body></html>`
  );
}
