import { randomUUIDv7 } from 'react-native-quick-crypto';
import {
  buildLocalChangeLogStatements,
  logLocalChange,
  type LocalChangeEntry,
  type LocalOperation,
} from './changeLog';
import {
  openDatabaseClient,
  type DatabaseStatement,
  type SqlParameter,
} from './client';
import { isLocalOnlySetting } from './localSettings';
import { TABLE_NAMES, type TableName } from './schema';
import {
  RECALL_GRADE_VALUES,
  applyMasteryDelta,
  getRecallGradeDefinition,
  scheduleNextReviewByGrade,
  type RecallGrade,
  type ReviewScheduleState,
} from '../../feature/review/reviewScheduler';
import type {
  GeneratedVariationResult,
  ProviderConfiguration,
} from '../../feature/artificial_intelligence/types';
import type { QuestionType } from '../../feature/artificial_intelligence/questionType';
import { cleanLegacyStemText } from '../../feature/capture/sectionRequirement';
import {
  UNCLASSIFIED_STUDENT_LABEL,
  UNCLASSIFIED_SUBJECT_LABEL,
} from '../../feature/dimensions/dimensionConstants';
import {
  buildDimensionConditions,
  type DimensionSelection,
} from '../../feature/dimensions/dimensionFilter';
import type { DashboardAttemptRow } from '../../feature/statistics/dashboard';
import {
  classifyErrorCause,
  parseErrorCauseCategory,
  type ErrorCauseCategory,
} from '../../feature/error_cause/errorCauseCategory';

/**
 * 设备标识不是密钥，只用于同步的 LWW 归属和配对指纹。
 * quick-crypto 的加载失败不能让首屏 effect 变成未捕获异常，因此保留纯 JS 兜底。
 */
export function generateIdentifier(): string {
  try {
    return randomUUIDv7();
  } catch {
    return `device-${Date.now().toString(36)}-${Math.random()
      .toString(36)
      .slice(2, 12)}`;
  }
}

type DatabaseRow = Record<string, unknown>;

interface SettingRow extends DatabaseRow {
  value: string;
}

interface CountRow extends DatabaseRow {
  count: number;
}


export function getDeviceIdentifier(): string {
  const rows = openDatabaseClient().query<SettingRow>(
    `SELECT value FROM ${TABLE_NAMES.applicationSetting} WHERE key = ?`,
    ['device_identifier'],
  );
  if (rows[0] !== undefined) {
    return rows[0].value;
  }
  const identifier = generateIdentifier();
  setSetting('device_identifier', identifier);
  return identifier;
}

export function getSetting(key: string): string | null {
  const rows = openDatabaseClient().query<SettingRow>(
    `SELECT value FROM ${TABLE_NAMES.applicationSetting} WHERE key = ?`,
    [key],
  );
  return rows[0]?.value ?? null;
}

export function setSetting(key: string, value: string): void {
  const now = Date.now();
  const deviceIdentifier =
    key === 'device_identifier' ? value : getSettingUnsafe();
  openDatabaseClient().execute(
    `INSERT INTO ${TABLE_NAMES.applicationSetting}
      (key, value, updated_at, modified_by_device_id, version, deleted_at)
     VALUES (?, ?, ?, ?, 1, NULL)
     ON CONFLICT(key) DO UPDATE SET
       value = excluded.value,
       updated_at = excluded.updated_at,
       modified_by_device_id = excluded.modified_by_device_id,
       version = ${TABLE_NAMES.applicationSetting}.version + 1,
       deleted_at = NULL`,
    [key, value, now, deviceIdentifier],
  );
  if (!isLocalOnlySetting(key)) {
    logLocalChange(TABLE_NAMES.applicationSetting, key, 'update');
  }
}

function getSettingUnsafe(): string {
  return getSetting('device_identifier') ?? 'unpaired-device';
}

export interface ProblemAttachmentInput {
  sha256: string;
  mimeType: string;
  byteLength: number;
  sourceType: string;
  boundingBox?: string | null;
  pageIndex?: number | null;
  /** 取图时 image picker 报告的像素尺寸；与云端输入同源，供详情页对齐题界坐标系。 */
  width?: number | null;
  height?: number | null;
}

export interface NewProblemInput {
  stemText: string;
  stemLatex: string;
  answer: string;
  analysis: string;
  errorCause: string;
  knowledgePoints: string[];
  difficulty: number;
  source: string;
  modelName: string;
  promptVersion: string;
  /** 小题指向所属大题；顶层独立题为 null。 */
  parentProblemIdentifier?: string | null;
  /** 大题只作分组容器，不进入复习排程，也不计入错题总数。 */
  isGroup?: boolean;
  /** 归属学科档案标识；null 表示尚未分类。 */
  subjectId?: string | null;
  /** 归属学生档案标识；null 表示尚未分配。 */
  studentId?: string | null;
  /** 显式错因分类；省略时按 errorCause 文本自动归类，文本为空则保持未归类。 */
  errorCauseCategory?: ErrorCauseCategory | null;
  /** 云端录入时打的题型标签；手动录入与旧题为 null。 */
  questionType?: QuestionType | null;
  attachment?: ProblemAttachmentInput;
}

export interface ProblemRecord extends DatabaseRow {
  id: string;
  stem_text: string;
  answer: string | null;
  analysis: string | null;
  mastery_level: number;
  difficulty: number;
  knowledge_point_ids: string;
  updated_at: number;
  due_at?: number;
  /** 只有复习队列查询会带上，用来预告三档各自的下次间隔。 */
  repetition_count?: number;
  parent_problem_id?: string | null;
  is_group?: number;
  subject_id?: string | null;
  student_id?: string | null;
  subject_name?: string | null;
  student_name?: string | null;
  error_cause_category?: string | null;
  /** 云端录入时打的题型标签；null 表示未标注。 */
  question_type?: string | null;
  /** 首张原图的相对路径与题界，列表缩略图与复习卡片用；没有附件时为 null。 */
  attachment_path?: string | null;
  attachment_bounding_box?: string | null;
}

export interface ProblemDetail {
  identifier: string;
  stemText: string;
  stemLatex: string;
  answer: string;
  analysis: string;
  source: string;
  difficulty: number;
  masteryLevel: number;
  knowledgePoints: string[];
  errorCause: string;
  stepByStepSolution: string;
  modelName: string;
  promptVersion: string;
  dueAt: number | null;
  repetitionCount: number;
  intervalDays: number;
  attachments: ProblemAttachmentRecord[];
  updatedAt: number;
  parentProblemIdentifier: string | null;
  parentGroupTitle: string | null;
  isGroup: boolean;
  childProblems: ProblemGroupChild[];
  subjectId: string | null;
  subjectName: string | null;
  studentId: string | null;
  studentName: string | null;
  errorCauseCategory: ErrorCauseCategory | null;
  /** 云端录入时打的题型标签；分组层再按固定枚举归一。 */
  questionType: string | null;
}

export interface ProblemGroupChild {
  identifier: string;
  stemText: string;
}

export interface ProblemAttachmentRecord {
  sha256: string;
  relativePath: string;
  mimeType: string;
  boundingBox: string | null;
  /** 原图或去手写后的空白题图；schema 6 之前的附件一律视为原图。 */
  role: ProblemAttachmentRole;
  /** 取图时记下的像素尺寸；旧附件为 null，详情页回退到从文件读取。 */
  width: number | null;
  height: number | null;
}

function relativePathForAttachment(input: ProblemAttachmentInput): string {
  const extensionByMimeType: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/heic': 'heic',
    'application/pdf': 'pdf',
  };
  const extension = extensionByMimeType[input.mimeType] ?? 'bin';
  return `${input.sha256.slice(0, 2)}/${input.sha256}.${extension}`;
}

export function insertProblem(input: NewProblemInput): string {
  const database = openDatabaseClient();
  const problemIdentifier = generateIdentifier();
  const deviceIdentifier = getDeviceIdentifier();
  const now = Date.now();
  const dueAt = now + 24 * 60 * 60 * 1000;
  const commonParameters: SqlParameter[] = [now, deviceIdentifier];
  const isGroup = input.isGroup === true;
  const parentProblemIdentifier = input.parentProblemIdentifier ?? null;

  const statements: DatabaseStatement[] = [
    {
      statement: `INSERT INTO ${TABLE_NAMES.problem}
        (id, stem_text, stem_latex, answer, analysis, source, difficulty,
         mastery_level, knowledge_point_ids, parent_problem_id, is_group,
         subject_id, student_id, error_cause_category, question_type,
         updated_at, modified_by_device_id, version, deleted_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NULL)`,
      parameters: [
        problemIdentifier,
        input.stemText,
        input.stemLatex,
        input.answer,
        input.analysis,
        input.source,
        input.difficulty,
        JSON.stringify(input.knowledgePoints),
        parentProblemIdentifier,
        isGroup ? 1 : 0,
        input.subjectId ?? null,
        input.studentId ?? null,
        input.errorCauseCategory === undefined
          ? classifyErrorCause(input.errorCause)
          : input.errorCauseCategory,
        input.questionType ?? null,
        ...commonParameters,
      ],
    },
    {
      statement: `INSERT INTO ${TABLE_NAMES.artificialIntelligenceResult}
        (problem_id, error_cause, step_by_step_solution, knowledge_points,
         model_name, prompt_version, updated_at, modified_by_device_id, version, deleted_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, NULL)`,
      parameters: [
        problemIdentifier,
        input.errorCause,
        input.analysis,
        JSON.stringify(input.knowledgePoints),
        input.modelName,
        input.promptVersion,
        ...commonParameters,
      ],
    },
  ];

  // 大题只是分组容器，不参与 SM-2 排程；这样待复习数、复习队列和统计
  // 都只包含能独立判分的小题。
  if (!isGroup) {
    statements.push({
      statement: `INSERT INTO ${TABLE_NAMES.reviewSchedule}
        (problem_id, due_at, interval_days, repetition_count, ease_factor,
         last_reviewed_at, updated_at, modified_by_device_id, version, deleted_at)
        VALUES (?, ?, 1, 0, 2.5, NULL, ?, ?, 1, NULL)`,
      parameters: [problemIdentifier, dueAt, ...commonParameters],
    });
  }

  if (input.attachment !== undefined) {
    const attachment = input.attachment;
    statements.push({
      statement: `INSERT OR IGNORE INTO ${TABLE_NAMES.attachment}
        (sha256, relative_path, mime_type, width, height, source_type, byte_length, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      parameters: [
        attachment.sha256,
        relativePathForAttachment(attachment),
        attachment.mimeType,
        attachment.width ?? null,
        attachment.height ?? null,
        attachment.sourceType,
        attachment.byteLength,
        now,
      ],
    });
    // 同一张照片被再次录入时文件已存在，旧行的尺寸仍是 NULL：补齐后
    // 详情页才能与校对页用同一个宽高比，而不是去猜 EXIF 方向。
    statements.push({
      statement: `UPDATE ${TABLE_NAMES.attachment}
        SET width = ?, height = ?
        WHERE sha256 = ? AND width IS NULL AND height IS NULL`,
      parameters: [
        attachment.width ?? null,
        attachment.height ?? null,
        attachment.sha256,
      ],
    });
    statements.push({
      statement: `INSERT OR REPLACE INTO ${TABLE_NAMES.problemAttachment}
        (problem_id, sha256, bounding_box, page_index, updated_at,
         modified_by_device_id, version, deleted_at)
        VALUES (?, ?, ?, ?, ?, ?, 1, NULL)`,
      parameters: [
        problemIdentifier,
        attachment.sha256,
        attachment.boundingBox ?? null,
        attachment.pageIndex ?? null,
        ...commonParameters,
      ],
    });
  }

  database.runInTransaction(statements);
  const changedEntityNames: TableName[] = [
    TABLE_NAMES.problem,
    TABLE_NAMES.artificialIntelligenceResult,
  ];
  if (!isGroup) {
    changedEntityNames.push(TABLE_NAMES.reviewSchedule);
  }
  for (const entityName of changedEntityNames) {
    logLocalChange(entityName, problemIdentifier, 'insert');
  }
  if (input.attachment !== undefined) {
    logLocalChange(
      TABLE_NAMES.problemAttachment,
      `${problemIdentifier}\u001f${input.attachment.sha256}`,
      'insert',
    );
  }

  return problemIdentifier;
}

export function countProblems(
  selection?: DimensionSelection,
): number {
  const dimension = buildDimensionConditions(selection, 'p');
  const conditions = [
    'p.deleted_at IS NULL',
    'p.is_group = 0',
    ...dimension.conditions,
  ];
  const rows = openDatabaseClient().query<CountRow>(
    `SELECT COUNT(*) AS count FROM ${TABLE_NAMES.problem} p
     WHERE ${conditions.join(' AND ')}`,
    dimension.parameters,
  );
  return rows[0]?.count ?? 0;
}

/**
 * 档案划分页一次 GROUP BY 拿到每个档案的题目数，替代逐档案 countProblems()
 * 的一次次 COUNT(*)。口径与 countProblems(selection) 一致：只数未删除的小题，
 * 另一维视为「全部」。
 */
export function countProblemsByDimension(
  dimension: 'student' | 'subject',
): Map<string, number> {
  const column = dimension === 'student' ? 'student_id' : 'subject_id';
  const rows = openDatabaseClient().query<DatabaseRow>(
    `SELECT ${column} AS dimension_id, COUNT(*) AS count
     FROM ${TABLE_NAMES.problem}
     WHERE deleted_at IS NULL AND is_group = 0 AND ${column} IS NOT NULL
     GROUP BY ${column}`,
  );
  const counts = new Map<string, number>();
  for (const row of rows) {
    counts.set(String(row.dimension_id), Number(row.count ?? 0));
  }
  return counts;
}

export function countDueReviews(
  now: number = Date.now(),
  selection?: DimensionSelection,
): number {
  const dimension = buildDimensionConditions(selection, 'p');
  const conditions = [
    'r.deleted_at IS NULL',
    'p.deleted_at IS NULL',
    'p.is_group = 0',
    'r.due_at <= ?',
    ...dimension.conditions,
  ];
  const rows = openDatabaseClient().query<CountRow>(
    `SELECT COUNT(*) AS count
     FROM ${TABLE_NAMES.reviewSchedule} r
     JOIN ${TABLE_NAMES.problem} p ON p.id = r.problem_id
     WHERE ${conditions.join(' AND ')}`,
    [now, ...dimension.parameters],
  );
  return rows[0]?.count ?? 0;
}

export function getWorkbenchStatistics(
  selection?: DimensionSelection,
): {
  totalProblems: number;
  dueReviews: number;
  reviewedToday: number;
  masteryDistribution: number[];
} {
  const database = openDatabaseClient();
  const dimension = buildDimensionConditions(selection, 'p');
  const masteryRows = database.query<DatabaseRow>(
    `SELECT p.mastery_level AS mastery_level, COUNT(*) AS count
     FROM ${TABLE_NAMES.problem} p
     WHERE p.deleted_at IS NULL AND p.is_group = 0
       ${dimension.conditions.length > 0 ? `AND ${dimension.conditions.join(' AND ')}` : ''}
     GROUP BY p.mastery_level`,
    dimension.parameters,
  );
  const masteryDistribution = Array.from({ length: 6 }, () => 0);
  for (const row of masteryRows) {
    const level = Math.max(0, Math.min(5, Number(row.mastery_level)));
    masteryDistribution[level] = Number(row.count);
  }
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const reviewedRows = database.query<CountRow>(
    `SELECT COUNT(*) AS count
     FROM ${TABLE_NAMES.reviewAttempt} ra
     JOIN ${TABLE_NAMES.problem} p ON p.id = ra.problem_id
     WHERE ra.deleted_at IS NULL AND p.deleted_at IS NULL AND ra.answered_at >= ?
       ${dimension.conditions.length > 0 ? `AND ${dimension.conditions.join(' AND ')}` : ''}`,
    [startOfToday.getTime(), ...dimension.parameters],
  );
  return {
    totalProblems: countProblems(selection),
    dueReviews: countDueReviews(Date.now(), selection),
    reviewedToday: reviewedRows[0]?.count ?? 0,
    masteryDistribution,
  };
}

export interface ProblemSearchFilters {
  query?: string;
  masteryLevel?: number | null;
  dueOnly?: boolean;
  knowledgePoint?: string;
  /** 默认只列可独立复习的小题；传 true 时把大题分组也列入结果。 */
  includeGroups?: boolean;
  /** 当前学生 / 当前学科；省略时不加划分条件。 */
  dimension?: DimensionSelection;
  /** 按结构化错因筛选；'uncategorized' 只列尚未归类的题。 */
  errorCauseCategory?: ErrorCauseCategory | 'uncategorized';
  /** 只列 updated_at 不早于此时间戳的题；由时间范围 chip 的本地日历日起点给出。 */
  updatedAfter?: number;
  sortOrder?: ProblemSortOrder;
  limit?: number;
  offset?: number;
}

export type ProblemSortOrder =
  | 'updated-desc'
  | 'created-desc'
  | 'due-asc'
  | 'mastery-asc';

/**
 * 「录入时间」没有独立列：id 是 UUIDv7，字典序即创建时间序。quick-crypto
 * 加载失败时的 device- 兜底标识会整体排在 UUID 之后，只影响这类极少数题目。
 */
const PROBLEM_SORT_CLAUSES: Record<ProblemSortOrder, string> = {
  'updated-desc': 'p.updated_at DESC',
  'created-desc': 'p.id DESC',
  'due-asc': 'CASE WHEN r.due_at IS NULL THEN 1 ELSE 0 END, r.due_at ASC, p.updated_at DESC',
  'mastery-asc': 'p.mastery_level ASC, p.updated_at DESC',
};

/** 每道题取一张原图（role 为空或 original），按 sha256 排序保证结果稳定。 */
const FIRST_ATTACHMENT_COLUMNS = `
  (SELECT a.relative_path FROM ${TABLE_NAMES.problemAttachment} pa
     JOIN ${TABLE_NAMES.attachment} a ON a.sha256 = pa.sha256
     WHERE pa.problem_id = p.id AND pa.deleted_at IS NULL
       AND (pa.role IS NULL OR pa.role = 'original')
     ORDER BY pa.sha256 LIMIT 1) AS attachment_path,
  (SELECT pa.bounding_box FROM ${TABLE_NAMES.problemAttachment} pa
     WHERE pa.problem_id = p.id AND pa.deleted_at IS NULL
       AND (pa.role IS NULL OR pa.role = 'original')
     ORDER BY pa.sha256 LIMIT 1) AS attachment_bounding_box`;

export function searchProblems(
  filters: ProblemSearchFilters = {},
): ProblemRecord[] {
  const conditions = ['p.deleted_at IS NULL'];
  const parameters: SqlParameter[] = [];
  if (filters.includeGroups !== true) {
    conditions.push('p.is_group = 0');
  }
  if (filters.query !== undefined && filters.query.trim().length > 0) {
    conditions.push('(p.stem_text LIKE ? OR p.answer LIKE ? OR p.analysis LIKE ?)');
    const pattern = `%${filters.query.trim()}%`;
    parameters.push(pattern, pattern, pattern);
  }
  if (filters.masteryLevel !== undefined && filters.masteryLevel !== null) {
    conditions.push('p.mastery_level = ?');
    parameters.push(filters.masteryLevel);
  }
  if (filters.knowledgePoint !== undefined && filters.knowledgePoint.length > 0) {
    conditions.push('p.knowledge_point_ids LIKE ?');
    parameters.push(`%${filters.knowledgePoint}%`);
  }
  if (filters.dueOnly === true) {
    conditions.push('r.deleted_at IS NULL AND r.due_at <= ?');
    parameters.push(Date.now());
  }
  if (typeof filters.updatedAfter === 'number' && Number.isFinite(filters.updatedAfter)) {
    conditions.push('p.updated_at >= ?');
    parameters.push(filters.updatedAfter);
  }
  if (filters.errorCauseCategory === 'uncategorized') {
    conditions.push('p.error_cause_category IS NULL');
  } else if (filters.errorCauseCategory !== undefined) {
    conditions.push('p.error_cause_category = ?');
    parameters.push(filters.errorCauseCategory);
  }
  const dimension = buildDimensionConditions(filters.dimension);
  conditions.push(...dimension.conditions);
  parameters.push(...dimension.parameters);
  parameters.push(filters.limit ?? 100, filters.offset ?? 0);

  return openDatabaseClient().query<ProblemRecord>(
    `SELECT p.id, p.stem_text, p.answer, p.analysis, p.mastery_level,
            p.difficulty, p.knowledge_point_ids, p.parent_problem_id,
            p.is_group, p.subject_id, p.student_id, p.error_cause_category,
            p.question_type,
            s.name AS subject_name, st.name AS student_name,
            p.updated_at, r.due_at, ${FIRST_ATTACHMENT_COLUMNS}
     FROM ${TABLE_NAMES.problem} p
     LEFT JOIN ${TABLE_NAMES.reviewSchedule} r ON r.problem_id = p.id
     LEFT JOIN ${TABLE_NAMES.subject} s
       ON s.id = p.subject_id AND s.deleted_at IS NULL
     LEFT JOIN ${TABLE_NAMES.student} st
       ON st.id = p.student_id AND st.deleted_at IS NULL
     WHERE ${conditions.join(' AND ')}
     ORDER BY ${PROBLEM_SORT_CLAUSES[filters.sortOrder ?? 'updated-desc']}
     LIMIT ? OFFSET ?`,
    parameters,
  );
}

export function listDueReviewProblems(
  now: number = Date.now(),
  limit = 50,
  selection?: DimensionSelection,
): ProblemRecord[] {
  const dimension = buildDimensionConditions(selection);
  const conditions = [
    'r.deleted_at IS NULL',
    'p.deleted_at IS NULL',
    'p.is_group = 0',
    'r.due_at <= ?',
    ...dimension.conditions,
  ];
  return openDatabaseClient().query<ProblemRecord>(
    `SELECT p.id, p.stem_text, p.answer, p.analysis, p.mastery_level,
            p.difficulty, p.knowledge_point_ids, p.subject_id, p.student_id,
            p.error_cause_category,
            s.name AS subject_name, st.name AS student_name,
            p.updated_at, r.due_at, r.repetition_count, ${FIRST_ATTACHMENT_COLUMNS}
     FROM ${TABLE_NAMES.reviewSchedule} r
     JOIN ${TABLE_NAMES.problem} p ON p.id = r.problem_id
     LEFT JOIN ${TABLE_NAMES.subject} s
       ON s.id = p.subject_id AND s.deleted_at IS NULL
     LEFT JOIN ${TABLE_NAMES.student} st
       ON st.id = p.student_id AND st.deleted_at IS NULL
     WHERE ${conditions.join(' AND ')}
     ORDER BY r.due_at ASC LIMIT ?`,
    [now, ...dimension.parameters, limit],
  );
}

/**
 * 单题与批量查询共用同一份字段映射，保证两条路径返回的 ProblemDetail 完全同形。
 * 行集合由调用方查好后传入，这里只做纯内存转换。
 */
function mapProblemDetail(
  identifier: string,
  problem: DatabaseRow,
  result: DatabaseRow | undefined,
  schedule: DatabaseRow | undefined,
  attachmentRows: readonly DatabaseRow[],
  parentRows: readonly DatabaseRow[],
  childRows: readonly DatabaseRow[],
): ProblemDetail {
  const parentProblemIdentifier =
    problem.parent_problem_id === null ||
    problem.parent_problem_id === undefined
      ? null
      : String(problem.parent_problem_id);
  return {
    identifier,
    stemText: String(problem.stem_text ?? ''),
    stemLatex: String(problem.stem_latex ?? ''),
    answer: String(problem.answer ?? ''),
    analysis: String(problem.analysis ?? ''),
    source: String(problem.source ?? ''),
    difficulty: Number(problem.difficulty ?? 0),
    masteryLevel: Number(problem.mastery_level ?? 0),
    knowledgePoints: parseStringArray(problem.knowledge_point_ids),
    errorCause: String(result?.error_cause ?? ''),
    stepByStepSolution: String(result?.step_by_step_solution ?? ''),
    modelName: String(result?.model_name ?? ''),
    promptVersion: String(result?.prompt_version ?? ''),
    dueAt: schedule === undefined ? null : Number(schedule.due_at),
    repetitionCount:
      schedule === undefined ? 0 : Number(schedule.repetition_count),
    intervalDays: schedule === undefined ? 1 : Number(schedule.interval_days),
    attachments: attachmentRows.map(row => ({
      sha256: String(row.sha256),
      relativePath:
        row.relative_path === null ? '' : String(row.relative_path),
      mimeType: String(row.mime_type ?? ''),
      boundingBox:
        row.bounding_box === null ? null : String(row.bounding_box),
      role: parseAttachmentRole(row.role),
      width: row.width === null || row.width === undefined ? null : Number(row.width),
      height:
        row.height === null || row.height === undefined ? null : Number(row.height),
    })),
    updatedAt: Number(problem.updated_at ?? 0),
    parentProblemIdentifier,
    parentGroupTitle:
      parentRows[0] === undefined
        ? null
        : String(parentRows[0].stem_text ?? ''),
    isGroup: Number(problem.is_group ?? 0) === 1,
    childProblems: childRows.map(row => ({
      identifier: String(row.id),
      stemText: String(row.stem_text ?? ''),
    })),
    subjectId: nullableIdentifier(problem.subject_id),
    subjectName: nullableIdentifier(problem.subject_name),
    studentId: nullableIdentifier(problem.student_id),
    studentName: nullableIdentifier(problem.student_name),
    errorCauseCategory: parseErrorCauseCategory(problem.error_cause_category),
    questionType:
      typeof problem.question_type === 'string' &&
      problem.question_type.length > 0
        ? problem.question_type
        : null,
  };
}

export function getProblemById(identifier: string): ProblemDetail | null {
  const database = openDatabaseClient();
  const problemRows = database.query<DatabaseRow>(
    `SELECT p.*, s.name AS subject_name, st.name AS student_name
     FROM ${TABLE_NAMES.problem} p
     LEFT JOIN ${TABLE_NAMES.subject} s
       ON s.id = p.subject_id AND s.deleted_at IS NULL
     LEFT JOIN ${TABLE_NAMES.student} st
       ON st.id = p.student_id AND st.deleted_at IS NULL
     WHERE p.id = ?`,
    [identifier],
  );
  const problem = problemRows[0];
  if (problem === undefined) {
    return null;
  }
  const resultRows = database.query<DatabaseRow>(
    `SELECT * FROM ${TABLE_NAMES.artificialIntelligenceResult} WHERE problem_id = ?`,
    [identifier],
  );
  // 与 searchProblems() 的 dueOnly 条件同口径：已软删除的排程不算待复习，
  // 否则组卷页本地筛选会把这道题误收进「待复习」。
  const scheduleRows = database.query<DatabaseRow>(
    `SELECT * FROM ${TABLE_NAMES.reviewSchedule}
     WHERE problem_id = ? AND deleted_at IS NULL`,
    [identifier],
  );
  const attachmentRows = database.query<DatabaseRow>(
    `SELECT pa.sha256, pa.bounding_box, pa.role, a.relative_path, a.mime_type,
            a.width, a.height
     FROM ${TABLE_NAMES.problemAttachment} pa
     LEFT JOIN ${TABLE_NAMES.attachment} a ON a.sha256 = pa.sha256
     WHERE pa.problem_id = ? AND pa.deleted_at IS NULL
     ORDER BY CASE WHEN pa.role IS NULL OR pa.role = 'original' THEN 0 ELSE 1 END,
              pa.sha256`,
    [identifier],
  );

  const parentProblemIdentifier =
    problem.parent_problem_id === null ||
    problem.parent_problem_id === undefined
      ? null
      : String(problem.parent_problem_id);
  const parentRows =
    parentProblemIdentifier === null
      ? []
      : database.query<DatabaseRow>(
          `SELECT stem_text FROM ${TABLE_NAMES.problem}
           WHERE id = ? AND deleted_at IS NULL`,
          [parentProblemIdentifier],
        );
  const childRows = database.query<DatabaseRow>(
    `SELECT id, stem_text FROM ${TABLE_NAMES.problem}
     WHERE parent_problem_id = ? AND deleted_at IS NULL
     ORDER BY updated_at ASC`,
    [identifier],
  );
  return mapProblemDetail(
    identifier,
    problem,
    resultRows[0],
    scheduleRows[0],
    attachmentRows,
    parentRows,
    childRows,
  );
}

/** SQLite 的绑定变量上限通常是 999，留出余量按 400 个标识一组分批 IN 查询。 */
export const MAXIMUM_SQL_IDENTIFIER_CHUNK_SIZE = 400;

export function chunkIdentifiers<T>(
  identifiers: readonly T[],
  chunkSize: number = MAXIMUM_SQL_IDENTIFIER_CHUNK_SIZE,
): T[][] {
  if (identifiers.length === 0 || !Number.isFinite(chunkSize) || chunkSize < 1) {
    return [];
  }
  const chunks: T[][] = [];
  for (let index = 0; index < identifiers.length; index += chunkSize) {
    chunks.push(identifiers.slice(index, index + chunkSize));
  }
  return chunks;
}

/**
 * 批量取详情：组卷页一次带最多 60 个 id，逐个 getProblemById() 会跑 6 轮 × 60
 * 次同步查询（约 360 次）。这里把每类关联数据合成一条 `IN` 查询，固定 6 轮，
 * 再在内存里按 id 归组，字段映射仍走 mapProblemDetail()。
 */
export function getProblemDetailsByIdentifiers(
  identifiers: readonly string[],
): ProblemDetail[] {
  const unique = Array.from(new Set(identifiers));
  if (unique.length === 0) {
    return [];
  }
  const database = openDatabaseClient();
  const problemMap = new Map<string, DatabaseRow>();
  const resultMap = new Map<string, DatabaseRow>();
  const scheduleMap = new Map<string, DatabaseRow>();
  const attachmentMap = new Map<string, DatabaseRow[]>();
  const childMap = new Map<string, DatabaseRow[]>();

  for (const chunk of chunkIdentifiers(unique)) {
    const placeholders = chunk.map(() => '?').join(', ');
    for (const row of database.query<DatabaseRow>(
      `SELECT p.*, s.name AS subject_name, st.name AS student_name
       FROM ${TABLE_NAMES.problem} p
       LEFT JOIN ${TABLE_NAMES.subject} s
         ON s.id = p.subject_id AND s.deleted_at IS NULL
       LEFT JOIN ${TABLE_NAMES.student} st
         ON st.id = p.student_id AND st.deleted_at IS NULL
       WHERE p.deleted_at IS NULL AND p.id IN (${placeholders})`,
      chunk,
    )) {
      problemMap.set(String(row.id), row);
    }
    for (const row of database.query<DatabaseRow>(
      `SELECT * FROM ${TABLE_NAMES.artificialIntelligenceResult}
       WHERE problem_id IN (${placeholders})`,
      chunk,
    )) {
      const key = String(row.problem_id);
      if (!resultMap.has(key)) {
        resultMap.set(key, row);
      }
    }
    for (const row of database.query<DatabaseRow>(
      `SELECT * FROM ${TABLE_NAMES.reviewSchedule}
       WHERE problem_id IN (${placeholders}) AND deleted_at IS NULL`,
      chunk,
    )) {
      const key = String(row.problem_id);
      if (!scheduleMap.has(key)) {
        scheduleMap.set(key, row);
      }
    }
    for (const row of database.query<DatabaseRow>(
      `SELECT pa.problem_id, pa.sha256, pa.bounding_box, pa.role,
              a.relative_path, a.mime_type, a.width, a.height
       FROM ${TABLE_NAMES.problemAttachment} pa
       LEFT JOIN ${TABLE_NAMES.attachment} a ON a.sha256 = pa.sha256
       WHERE pa.problem_id IN (${placeholders}) AND pa.deleted_at IS NULL
       ORDER BY pa.problem_id,
                CASE WHEN pa.role IS NULL OR pa.role = 'original' THEN 0 ELSE 1 END,
                pa.sha256`,
      chunk,
    )) {
      const key = String(row.problem_id);
      const rows = attachmentMap.get(key);
      if (rows === undefined) {
        attachmentMap.set(key, [row]);
      } else {
        rows.push(row);
      }
    }
    for (const row of database.query<DatabaseRow>(
      `SELECT id, parent_problem_id, stem_text FROM ${TABLE_NAMES.problem}
       WHERE parent_problem_id IN (${placeholders}) AND deleted_at IS NULL
       ORDER BY parent_problem_id, updated_at ASC`,
      chunk,
    )) {
      const key = String(row.parent_problem_id);
      const rows = childMap.get(key);
      if (rows === undefined) {
        childMap.set(key, [row]);
      } else {
        rows.push(row);
      }
    }
  }

  const parentIdentifiers = Array.from(
    new Set(
      Array.from(problemMap.values())
        .map(problem => problem.parent_problem_id)
        .filter(value => value !== null && value !== undefined)
        .map(String),
    ),
  );
  const parentMap = new Map<string, DatabaseRow[]>();
  for (const chunk of chunkIdentifiers(parentIdentifiers)) {
    const placeholders = chunk.map(() => '?').join(', ');
    for (const row of database.query<DatabaseRow>(
      `SELECT id, stem_text FROM ${TABLE_NAMES.problem}
       WHERE deleted_at IS NULL AND id IN (${placeholders})`,
      chunk,
    )) {
      parentMap.set(String(row.id), [row]);
    }
  }

  const details: ProblemDetail[] = [];
  for (const identifier of unique) {
    const problem = problemMap.get(identifier);
    if (problem === undefined) {
      continue;
    }
    const parentProblemIdentifier =
      problem.parent_problem_id === null ||
      problem.parent_problem_id === undefined
        ? null
        : String(problem.parent_problem_id);
    details.push(
      mapProblemDetail(
        identifier,
        problem,
        resultMap.get(identifier),
        scheduleMap.get(identifier),
        attachmentMap.get(identifier) ?? [],
        parentProblemIdentifier === null
          ? []
          : (parentMap.get(parentProblemIdentifier) ?? []),
        childMap.get(identifier) ?? [],
      ),
    );
  }
  return details;
}

export type ProblemAttachmentRole = 'original' | 'handwriting-removed';

function parseAttachmentRole(value: unknown): ProblemAttachmentRole {
  return value === 'handwriting-removed' ? 'handwriting-removed' : 'original';
}

function problemAttachmentIdentifier(problemIdentifier: string, sha256: string): string {
  return `${problemIdentifier}\u001f${sha256}`;
}

function listActiveHandwritingRemovedHashes(problemIdentifier: string): string[] {
  return openDatabaseClient()
    .query<DatabaseRow>(
      `SELECT sha256 FROM ${TABLE_NAMES.problemAttachment}
       WHERE problem_id = ? AND role = 'handwriting-removed' AND deleted_at IS NULL`,
      [problemIdentifier],
    )
    .map(row => String(row.sha256));
}

/**
 * 写入去手写后的空白题图：每道题最多保留一张，旧的写墓碑而不是物理删除，
 * 这样对端同步后也会换成新图。附件文件按 SHA-256 存储，调用前须已落盘。
 */
export function saveHandwritingRemovedAttachment(
  problemIdentifier: string,
  attachment: ProblemAttachmentInput,
): void {
  const now = Date.now();
  const deviceIdentifier = getDeviceIdentifier();
  const replacedHashes = listActiveHandwritingRemovedHashes(problemIdentifier).filter(
    sha256 => sha256 !== attachment.sha256,
  );
  const statements: DatabaseStatement[] = [
    {
      statement: `INSERT OR IGNORE INTO ${TABLE_NAMES.attachment}
        (sha256, relative_path, mime_type, width, height, source_type, byte_length, created_at)
        VALUES (?, ?, ?, NULL, NULL, ?, ?, ?)`,
      parameters: [
        attachment.sha256,
        relativePathForAttachment(attachment),
        attachment.mimeType,
        attachment.sourceType,
        attachment.byteLength,
        now,
      ],
    },
    {
      statement: `INSERT INTO ${TABLE_NAMES.problemAttachment}
        (problem_id, sha256, bounding_box, page_index, role, updated_at,
         modified_by_device_id, version, deleted_at)
        VALUES (?, ?, NULL, NULL, 'handwriting-removed', ?, ?, 1, NULL)
        ON CONFLICT(problem_id, sha256) DO UPDATE SET
          bounding_box = NULL,
          role = 'handwriting-removed',
          updated_at = excluded.updated_at,
          modified_by_device_id = excluded.modified_by_device_id,
          version = ${TABLE_NAMES.problemAttachment}.version + 1,
          deleted_at = NULL`,
      parameters: [problemIdentifier, attachment.sha256, now, deviceIdentifier],
    },
    ...replacedHashes.map(sha256 => ({
      statement: `UPDATE ${TABLE_NAMES.problemAttachment}
        SET deleted_at = ?, updated_at = ?, modified_by_device_id = ?, version = version + 1
        WHERE problem_id = ? AND sha256 = ?`,
      parameters: [now, now, deviceIdentifier, problemIdentifier, sha256],
    })),
  ];
  openDatabaseClient().runInTransaction(statements);
  logLocalChange(
    TABLE_NAMES.problemAttachment,
    problemAttachmentIdentifier(problemIdentifier, attachment.sha256),
    'insert',
  );
  for (const sha256 of replacedHashes) {
    logLocalChange(
      TABLE_NAMES.problemAttachment,
      problemAttachmentIdentifier(problemIdentifier, sha256),
      'delete',
    );
  }
}

/** 删除本题的空白题图（写墓碑），原图不受影响。返回删除的张数。 */
export function removeHandwritingRemovedAttachments(problemIdentifier: string): number {
  const hashes = listActiveHandwritingRemovedHashes(problemIdentifier);
  if (hashes.length === 0) {
    return 0;
  }
  const now = Date.now();
  const deviceIdentifier = getDeviceIdentifier();
  openDatabaseClient().runInTransaction(
    hashes.map(sha256 => ({
      statement: `UPDATE ${TABLE_NAMES.problemAttachment}
        SET deleted_at = ?, updated_at = ?, modified_by_device_id = ?, version = version + 1
        WHERE problem_id = ? AND sha256 = ?`,
      parameters: [now, now, deviceIdentifier, problemIdentifier, sha256],
    })),
  );
  for (const sha256 of hashes) {
    logLocalChange(
      TABLE_NAMES.problemAttachment,
      problemAttachmentIdentifier(problemIdentifier, sha256),
      'delete',
    );
  }
  return hashes.length;
}

function nullableIdentifier(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

function parseStringArray(value: unknown): string[] {
  if (typeof value !== 'string') {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string')
      : [];
  } catch {
    return [];
  }
}

export interface EditableProblemFields {
  stemText: string;
  stemLatex: string;
  answer: string;
  analysis: string;
  errorCause: string;
  stepByStepSolution: string;
  knowledgePoints: string[];
  difficulty: number;
  masteryLevel: number;
  subjectId: string | null;
  studentId: string | null;
  errorCauseCategory: ErrorCauseCategory | null;
}

/** 人工校对：一次事务内写 problem 与 ai_result，两个实体都登记同步日志。 */
export function updateProblemEditableFields(
  identifier: string,
  fields: EditableProblemFields,
): void {
  const now = Date.now();
  const deviceIdentifier = getDeviceIdentifier();
  const knowledgePointsJson = JSON.stringify(fields.knowledgePoints);
  openDatabaseClient().runInTransaction([
    {
      statement: `UPDATE ${TABLE_NAMES.problem} SET
        stem_text = ?, stem_latex = ?, answer = ?, analysis = ?,
        difficulty = ?, mastery_level = ?, knowledge_point_ids = ?,
        subject_id = ?, student_id = ?, error_cause_category = ?,
        updated_at = ?, modified_by_device_id = ?, version = version + 1
       WHERE id = ?`,
      parameters: [
        fields.stemText,
        fields.stemLatex,
        fields.answer,
        fields.analysis,
        fields.difficulty,
        fields.masteryLevel,
        knowledgePointsJson,
        fields.subjectId,
        fields.studentId,
        fields.errorCauseCategory,
        now,
        deviceIdentifier,
        identifier,
      ],
    },
    {
      statement: `INSERT INTO ${TABLE_NAMES.artificialIntelligenceResult}
        (problem_id, error_cause, step_by_step_solution, knowledge_points,
         model_name, prompt_version, updated_at, modified_by_device_id, version, deleted_at)
        VALUES (?, ?, ?, ?, '', '', ?, ?, 1, NULL)
        ON CONFLICT(problem_id) DO UPDATE SET
          error_cause = excluded.error_cause,
          step_by_step_solution = excluded.step_by_step_solution,
          knowledge_points = excluded.knowledge_points,
          updated_at = excluded.updated_at,
          modified_by_device_id = excluded.modified_by_device_id,
          version = ${TABLE_NAMES.artificialIntelligenceResult}.version + 1`,
      parameters: [
        identifier,
        fields.errorCause,
        fields.stepByStepSolution,
        knowledgePointsJson,
        now,
        deviceIdentifier,
      ],
    },
  ]);
  logLocalChange(TABLE_NAMES.problem, identifier);
  logLocalChange(TABLE_NAMES.artificialIntelligenceResult, identifier);
}

export function updateProblemStepByStepSolution(
  identifier: string,
  solution: string,
  modelName: string,
): void {
  const now = Date.now();
  const deviceIdentifier = getDeviceIdentifier();
  openDatabaseClient().execute(
    `UPDATE ${TABLE_NAMES.artificialIntelligenceResult} SET
       step_by_step_solution = ?, model_name = ?, updated_at = ?,
       modified_by_device_id = ?, version = version + 1
     WHERE problem_id = ?`,
    [solution, modelName, now, deviceIdentifier, identifier],
  );
  logLocalChange(TABLE_NAMES.artificialIntelligenceResult, identifier);
}

/**
 * 云端诊断写回错因文本；题目尚未归类时顺带按文本自动归类。已有分类
 * （包括用户手动选的）不覆盖，返回最终生效的分类。
 */
export function updateProblemErrorCause(
  identifier: string,
  errorCause: string,
): ErrorCauseCategory | null {
  const database = openDatabaseClient();
  const now = Date.now();
  const deviceIdentifier = getDeviceIdentifier();
  database.execute(
    `UPDATE ${TABLE_NAMES.artificialIntelligenceResult} SET
       error_cause = ?, updated_at = ?, modified_by_device_id = ?,
       version = version + 1
     WHERE problem_id = ?`,
    [errorCause, now, deviceIdentifier, identifier],
  );
  logLocalChange(TABLE_NAMES.artificialIntelligenceResult, identifier);

  const rows = database.query<DatabaseRow>(
    `SELECT error_cause_category FROM ${TABLE_NAMES.problem} WHERE id = ?`,
    [identifier],
  );
  const existing = parseErrorCauseCategory(rows[0]?.error_cause_category);
  if (existing !== null) {
    return existing;
  }
  const classified = classifyErrorCause(errorCause);
  if (classified === null) {
    return null;
  }
  database.execute(
    `UPDATE ${TABLE_NAMES.problem} SET
       error_cause_category = ?, updated_at = ?, modified_by_device_id = ?,
       version = version + 1
     WHERE id = ?`,
    [classified, now, deviceIdentifier, identifier],
  );
  logLocalChange(TABLE_NAMES.problem, identifier);
  return classified;
}

/**
 * 升级到 schema 6 时的一次性回填：按 ai_result 的错因文本给未归类题目归类。
 * 不改 updated_at / version、不登记同步日志——两端升级后各自用同一套确定性
 * 规则回填，结果一致，不需要为此产生一轮同步流量。
 */
export function backfillErrorCauseCategories(): number {
  const database = openDatabaseClient();
  const rows = database.query<DatabaseRow>(
    `SELECT p.id, r.error_cause
     FROM ${TABLE_NAMES.problem} p
     JOIN ${TABLE_NAMES.artificialIntelligenceResult} r ON r.problem_id = p.id
     WHERE p.error_cause_category IS NULL AND p.deleted_at IS NULL
       AND r.error_cause IS NOT NULL AND r.error_cause <> ''`,
  );
  const statements: DatabaseStatement[] = [];
  for (const row of rows) {
    const category = classifyErrorCause(String(row.error_cause ?? ''));
    if (category !== null) {
      statements.push({
        statement: `UPDATE ${TABLE_NAMES.problem} SET error_cause_category = ? WHERE id = ?`,
        parameters: [category, String(row.id)],
      });
    }
  }
  if (statements.length > 0) {
    database.runInTransaction(statements);
  }
  return statements.length;
}

/**
 * 一次性整理历史题干：把上一版拼出的「带编号大题要求：子题题干」改成去编号的
 * 换行两行，并清空不再显示的题干公式列。清洗规则确定性且幂等，但这里会更新
 * updated_at / version 并登记同步日志，让配对设备按 LWW 收敛到同一份文本。
 */
export function cleanLegacyStemTexts(): number {
  const database = openDatabaseClient();
  const rows = database.query<DatabaseRow>(
    `SELECT id, stem_text, stem_latex FROM ${TABLE_NAMES.problem}
     WHERE stem_text LIKE '%：%'
        OR (stem_latex IS NOT NULL AND stem_latex <> '')`,
  );
  const now = Date.now();
  const deviceIdentifier = getDeviceIdentifier();
  const statements: DatabaseStatement[] = [];
  const changeEntries: LocalChangeEntry[] = [];
  for (const row of rows) {
    const identifier = String(row.id);
    const stemText = String(row.stem_text ?? '');
    const cleaned = cleanLegacyStemText(stemText);
    const hasLatex = String(row.stem_latex ?? '').trim().length > 0;
    if (cleaned === stemText && !hasLatex) {
      continue;
    }
    statements.push({
      statement: `UPDATE ${TABLE_NAMES.problem} SET
        stem_text = ?, stem_latex = '', updated_at = ?, modified_by_device_id = ?,
        version = version + 1
       WHERE id = ?`,
      parameters: [cleaned, now, deviceIdentifier, identifier],
    });
    changeEntries.push({
      entityName: TABLE_NAMES.problem,
      entityIdentifier: identifier,
    });
  }
  if (statements.length === 0) {
    return 0;
  }
  database.runInTransaction([
    ...statements,
    ...buildLocalChangeLogStatements(changeEntries, now),
  ]);
  return changeEntries.length;
}

export interface ErrorCauseCountRow {
  category: ErrorCauseCategory | null;
  count: number;
}

/** 错因分布：只统计可独立判分的小题，口径与错题总数一致。 */
export function countProblemsByErrorCause(
  selection?: DimensionSelection,
): ErrorCauseCountRow[] {
  const dimension = buildDimensionConditions(selection, 'p');
  const conditions = [
    'p.deleted_at IS NULL',
    'p.is_group = 0',
    ...dimension.conditions,
  ];
  return openDatabaseClient()
    .query<DatabaseRow>(
      `SELECT p.error_cause_category AS category, COUNT(*) AS count
       FROM ${TABLE_NAMES.problem} p
       WHERE ${conditions.join(' AND ')}
       GROUP BY p.error_cause_category`,
      dimension.parameters,
    )
    .map(row => ({
      category: parseErrorCauseCategory(row.category),
      count: Number(row.count ?? 0),
    }));
}

/** 软删除保留墓碑，保证两端同步后删除动作也能传播。 */
export function softDeleteProblem(identifier: string): void {
  const now = Date.now();
  const deviceIdentifier = getDeviceIdentifier();
  openDatabaseClient().runInTransaction([
    {
      statement: `UPDATE ${TABLE_NAMES.problem} SET deleted_at = ?,
        updated_at = ?, modified_by_device_id = ?, version = version + 1
       WHERE id = ?`,
      parameters: [now, now, deviceIdentifier, identifier],
    },
    {
      statement: `UPDATE ${TABLE_NAMES.artificialIntelligenceResult} SET deleted_at = ?,
        updated_at = ?, modified_by_device_id = ?, version = version + 1
       WHERE problem_id = ?`,
      parameters: [now, now, deviceIdentifier, identifier],
    },
    {
      statement: `UPDATE ${TABLE_NAMES.reviewSchedule} SET deleted_at = ?,
        updated_at = ?, modified_by_device_id = ?, version = version + 1
       WHERE problem_id = ?`,
      parameters: [now, now, deviceIdentifier, identifier],
    },
  ]);
  for (const entityName of [
    TABLE_NAMES.problem,
    TABLE_NAMES.artificialIntelligenceResult,
    TABLE_NAMES.reviewSchedule,
  ]) {
    logLocalChange(entityName, identifier, 'delete');
  }
}

/** 批量删除：每道题按单题删除的同一口径写墓碑，整批一个事务。 */
export function softDeleteProblems(identifiers: readonly string[]): number {
  const unique = Array.from(new Set(identifiers));
  if (unique.length === 0) {
    return 0;
  }
  const now = Date.now();
  const deviceIdentifier = getDeviceIdentifier();
  const statements: DatabaseStatement[] = [];
  for (const identifier of unique) {
    statements.push(
      {
        statement: `UPDATE ${TABLE_NAMES.problem} SET deleted_at = ?,
          updated_at = ?, modified_by_device_id = ?, version = version + 1
         WHERE id = ? AND deleted_at IS NULL`,
        parameters: [now, now, deviceIdentifier, identifier],
      },
      {
        statement: `UPDATE ${TABLE_NAMES.artificialIntelligenceResult} SET deleted_at = ?,
          updated_at = ?, modified_by_device_id = ?, version = version + 1
         WHERE problem_id = ? AND deleted_at IS NULL`,
        parameters: [now, now, deviceIdentifier, identifier],
      },
      {
        statement: `UPDATE ${TABLE_NAMES.reviewSchedule} SET deleted_at = ?,
          updated_at = ?, modified_by_device_id = ?, version = version + 1
         WHERE problem_id = ? AND deleted_at IS NULL`,
        parameters: [now, now, deviceIdentifier, identifier],
      },
    );
  }
  const changeEntries: LocalChangeEntry[] = [];
  for (const identifier of unique) {
    for (const entityName of [
      TABLE_NAMES.problem,
      TABLE_NAMES.artificialIntelligenceResult,
      TABLE_NAMES.reviewSchedule,
    ]) {
      changeEntries.push({ entityName, entityIdentifier: identifier, operation: 'delete' });
    }
  }
  openDatabaseClient().runInTransaction([
    ...statements,
    ...buildLocalChangeLogStatements(changeEntries, now),
  ]);
  return unique.length;
}

/**
 * 批量改归属：只改传入的字段（undefined 表示不动，null 表示改成未分类 / 未分配）。
 * 大题分组一并改，子题与大题保持同一归属由调用方的选择决定。
 */
export function updateProblemsAssignment(
  identifiers: readonly string[],
  assignment: {
    subjectId?: string | null;
    studentId?: string | null;
    errorCauseCategory?: ErrorCauseCategory | null;
  },
): number {
  const unique = Array.from(new Set(identifiers));
  const assignments: string[] = [];
  const values: SqlParameter[] = [];
  if (assignment.subjectId !== undefined) {
    assignments.push('subject_id = ?');
    values.push(assignment.subjectId);
  }
  if (assignment.studentId !== undefined) {
    assignments.push('student_id = ?');
    values.push(assignment.studentId);
  }
  if (assignment.errorCauseCategory !== undefined) {
    assignments.push('error_cause_category = ?');
    values.push(assignment.errorCauseCategory);
  }
  if (unique.length === 0 || assignments.length === 0) {
    return 0;
  }
  const now = Date.now();
  const deviceIdentifier = getDeviceIdentifier();
  openDatabaseClient().runInTransaction([
    ...unique.map<DatabaseStatement>(identifier => ({
      statement: `UPDATE ${TABLE_NAMES.problem} SET ${assignments.join(', ')},
        updated_at = ?, modified_by_device_id = ?, version = version + 1
       WHERE id = ? AND deleted_at IS NULL`,
      parameters: [...values, now, deviceIdentifier, identifier],
    })),
    ...buildLocalChangeLogStatements(
      unique.map(identifier => ({
        entityName: TABLE_NAMES.problem,
        entityIdentifier: identifier,
      })),
      now,
    ),
  ]);
  return unique.length;
}

/** 组卷打印用：按传入顺序返回题目详情，已删除或不存在的题跳过。 */
export function getProblemsByIdentifiers(
  identifiers: readonly string[],
): ProblemDetail[] {
  return getProblemDetailsByIdentifiers(identifiers);
}

/** 复习提醒快照：全部学生、全部学科下仍有效的小题到期时间。 */
export function listActiveDueTimestamps(): number[] {
  return openDatabaseClient()
    .query<DatabaseRow>(
      `SELECT r.due_at FROM ${TABLE_NAMES.reviewSchedule} r
       JOIN ${TABLE_NAMES.problem} p ON p.id = r.problem_id
       WHERE r.deleted_at IS NULL AND p.deleted_at IS NULL AND p.is_group = 0
       ORDER BY r.due_at ASC`,
    )
    .map(row => Number(row.due_at))
    .filter(value => Number.isFinite(value));
}

export interface ReviewAnswerInput {
  problemIdentifier: string;
  /** 二档口径；同时给了 recallGrade 时以三档为准。 */
  isCorrect?: boolean;
  recallGrade?: RecallGrade;
  answeredAt?: number;
}

export function recordReviewAnswer(input: ReviewAnswerInput): void {
  const database = openDatabaseClient();
  const now = input.answeredAt ?? Date.now();
  const deviceIdentifier = getDeviceIdentifier();
  const scheduleRows = database.query<DatabaseRow>(
    `SELECT * FROM ${TABLE_NAMES.reviewSchedule} WHERE problem_id = ?`,
    [input.problemIdentifier],
  );
  const schedule = scheduleRows[0];
  if (schedule === undefined) {
    throw new Error('该题目没有复习排程');
  }

  const state: ReviewScheduleState = {
    problemIdentifier: input.problemIdentifier,
    dueAt: Number(schedule.due_at),
    intervalDays: Number(schedule.interval_days),
    repetitionCount: Number(schedule.repetition_count),
    easeFactor: Number(schedule.ease_factor),
    lastReviewedAt:
      schedule.last_reviewed_at === null
        ? null
        : Number(schedule.last_reviewed_at),
  };
  const grade: RecallGrade =
    input.recallGrade ?? (input.isCorrect === true ? 'recalled' : 'forgot');
  const gradeDefinition = getRecallGradeDefinition(grade);
  const next = scheduleNextReviewByGrade(state, grade, now);

  const problemRows = database.query<DatabaseRow>(
    `SELECT mastery_level FROM ${TABLE_NAMES.problem} WHERE id = ?`,
    [input.problemIdentifier],
  );
  const currentMastery = Number(problemRows[0]?.mastery_level ?? 0);
  const nextMastery = applyMasteryDelta(currentMastery, grade);
  const attemptIdentifier = generateIdentifier();

  database.runInTransaction([
    {
      statement: `UPDATE ${TABLE_NAMES.reviewSchedule} SET
        due_at = ?, interval_days = ?, repetition_count = ?,
        last_reviewed_at = ?, updated_at = ?, modified_by_device_id = ?,
        version = version + 1
       WHERE problem_id = ?`,
      parameters: [
        next.dueAt,
        next.intervalDays,
        next.repetitionCount,
        next.lastReviewedAt,
        now,
        deviceIdentifier,
        input.problemIdentifier,
      ],
    },
    {
      statement: `INSERT INTO ${TABLE_NAMES.reviewAttempt}
        (id, problem_id, is_correct, answered_at, device_id, recall_grade,
         updated_at, modified_by_device_id, version, deleted_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, NULL)`,
      parameters: [
        attemptIdentifier,
        input.problemIdentifier,
        gradeDefinition.isCorrect ? 1 : 0,
        now,
        deviceIdentifier,
        RECALL_GRADE_VALUES[grade],
        now,
        deviceIdentifier,
      ],
    },
    {
      statement: `UPDATE ${TABLE_NAMES.problem} SET
        mastery_level = ?, updated_at = ?, modified_by_device_id = ?,
        version = version + 1
       WHERE id = ?`,
      parameters: [
        nextMastery,
        now,
        deviceIdentifier,
        input.problemIdentifier,
      ],
    },
  ]);
  logLocalChange(TABLE_NAMES.reviewSchedule, input.problemIdentifier);
  logLocalChange(TABLE_NAMES.reviewAttempt, attemptIdentifier, 'insert');
  logLocalChange(TABLE_NAMES.problem, input.problemIdentifier);
}

function mapProviderRow(row: DatabaseRow): ProviderConfiguration {
  return {
    identifier: String(row.id),
    providerName: String(row.provider_name),
    baseUrl: String(row.base_url),
    modelName: String(row.model_name),
    temperature: Number(row.temperature),
    promptTemplate:
      row.prompt_template === null ? null : String(row.prompt_template),
    isEnabled: Number(row.is_enabled) === 1,
    updatedAt: Number(row.updated_at),
    modifiedByDeviceId: String(row.modified_by_device_id),
    version: Number(row.version),
    deletedAt: row.deleted_at === null ? null : Number(row.deleted_at),
  };
}

export function saveProviderConfiguration(
  configuration: Omit<
    ProviderConfiguration,
    'updatedAt' | 'modifiedByDeviceId' | 'version' | 'deletedAt'
  >,
): void {
  const now = Date.now();
  const deviceIdentifier = getDeviceIdentifier();
  openDatabaseClient().execute(
    `INSERT INTO ${TABLE_NAMES.artificialIntelligenceProviderConfiguration}
      (id, provider_name, base_url, model_name, temperature, prompt_template,
       is_enabled, updated_at, modified_by_device_id, version, deleted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NULL)
     ON CONFLICT(id) DO UPDATE SET
       provider_name = excluded.provider_name,
       base_url = excluded.base_url,
       model_name = excluded.model_name,
       temperature = excluded.temperature,
       prompt_template = excluded.prompt_template,
       is_enabled = excluded.is_enabled,
       updated_at = excluded.updated_at,
       modified_by_device_id = excluded.modified_by_device_id,
       version = ${TABLE_NAMES.artificialIntelligenceProviderConfiguration}.version + 1`,
    [
      configuration.identifier,
      configuration.providerName,
      configuration.baseUrl,
      configuration.modelName,
      configuration.temperature,
      configuration.promptTemplate,
      configuration.isEnabled ? 1 : 0,
      now,
      deviceIdentifier,
    ],
  );
  logLocalChange(
    TABLE_NAMES.artificialIntelligenceProviderConfiguration,
    configuration.identifier,
  );
}

export function getEnabledProviderConfiguration(): ProviderConfiguration | null {
  const rows = openDatabaseClient().query<DatabaseRow>(
    `SELECT * FROM ${TABLE_NAMES.artificialIntelligenceProviderConfiguration}
     WHERE is_enabled = 1 AND deleted_at IS NULL
     ORDER BY updated_at DESC LIMIT 1`,
  );
  return rows[0] === undefined ? null : mapProviderRow(rows[0]);
}

export function listProviderConfigurations(): ProviderConfiguration[] {
  return openDatabaseClient()
    .query<DatabaseRow>(
      `SELECT * FROM ${TABLE_NAMES.artificialIntelligenceProviderConfiguration}
       WHERE deleted_at IS NULL ORDER BY updated_at DESC`,
    )
    .map(mapProviderRow);
}

export interface PairedDeviceRecord {
  deviceIdentifier: string;
  displayName: string;
  fingerprint: string;
  pairedAt: number;
  lastSyncedAt: number | null;
}

export function upsertPairedDevice(
  deviceIdentifier: string,
  displayName: string,
  fingerprint: string,
  pairedAt: number,
): void {
  openDatabaseClient().execute(
    `INSERT INTO ${TABLE_NAMES.pairedDevice}
      (device_id, display_name, public_key_fingerprint, paired_at, last_synced_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(device_id) DO UPDATE SET
       display_name = excluded.display_name,
       public_key_fingerprint = excluded.public_key_fingerprint,
       paired_at = excluded.paired_at,
       last_synced_at = excluded.last_synced_at`,
    [deviceIdentifier, displayName, fingerprint, pairedAt, pairedAt],
  );
}

export function listPairedDevices(): PairedDeviceRecord[] {
  return openDatabaseClient()
    .query<DatabaseRow>(
      `SELECT * FROM ${TABLE_NAMES.pairedDevice} ORDER BY paired_at DESC`,
    )
    .map(row => ({
      deviceIdentifier: String(row.device_id),
      displayName: String(row.display_name),
      fingerprint: String(row.public_key_fingerprint),
      pairedAt: Number(row.paired_at),
      lastSyncedAt:
        row.last_synced_at === null ? null : Number(row.last_synced_at),
    }));
}

export function markLocalChange(
  entityName: string,
  identifier: string,
  operation: LocalOperation = 'update',
): void {
  logLocalChange(entityName, identifier, operation);
}

/* -------------------------------------------------------------------------- */
/* P1：举一反三变式题                                                          */
/* -------------------------------------------------------------------------- */

export interface GeneratedVariationRecord {
  identifier: string;
  sourceProblemIdentifier: string;
  stemText: string;
  answer: string;
  analysis: string;
  updatedAt: number;
}

export interface VariationAttemptRecord {
  identifier: string;
  variationIdentifier: string;
  studentAnswer: string;
  isCorrect: boolean | null;
  answeredAt: number;
}

/** 生成结果写 generated_variation，一批变式题在同一个事务里落库并登记同步日志。 */
export function insertGeneratedVariations(
  sourceProblemIdentifier: string,
  variations: readonly GeneratedVariationResult[],
): string[] {
  if (variations.length === 0) {
    return [];
  }
  const now = Date.now();
  const deviceIdentifier = getDeviceIdentifier();
  const statements: Array<{
    statement: string;
    parameters: readonly SqlParameter[];
  }> = [];
  const identifiers: string[] = [];

  for (const variation of variations) {
    const identifier = generateIdentifier();
    identifiers.push(identifier);
    statements.push({
      statement: `INSERT INTO ${TABLE_NAMES.generatedVariation}
        (id, source_problem_id, stem_text, answer, analysis,
         updated_at, modified_by_device_id, version, deleted_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 1, NULL)`,
      parameters: [
        identifier,
        sourceProblemIdentifier,
        variation.stemText,
        variation.answer,
        variation.analysis,
        now,
        deviceIdentifier,
      ],
    });
  }

  openDatabaseClient().runInTransaction([
    ...statements,
    ...buildLocalChangeLogStatements(
      identifiers.map(identifier => ({
        entityName: TABLE_NAMES.generatedVariation,
        entityIdentifier: identifier,
        operation: 'insert' as const,
      })),
      now,
    ),
  ]);
  return identifiers;
}

export function listGeneratedVariations(
  sourceProblemIdentifier: string,
): GeneratedVariationRecord[] {
  return openDatabaseClient()
    .query<DatabaseRow>(
      `SELECT * FROM ${TABLE_NAMES.generatedVariation}
       WHERE source_problem_id = ? AND deleted_at IS NULL
       ORDER BY updated_at ASC, id ASC`,
      [sourceProblemIdentifier],
    )
    .map(row => ({
      identifier: String(row.id),
      sourceProblemIdentifier: String(row.source_problem_id),
      stemText: String(row.stem_text ?? ''),
      answer: String(row.answer ?? ''),
      analysis: String(row.analysis ?? ''),
      updatedAt: Number(row.updated_at ?? 0),
    }));
}

/** 变式题作答是 append-only 记录，不回写变式题本身，便于两端同步。 */
export function recordVariationAnswer(
  variationIdentifier: string,
  studentAnswer: string,
  isCorrect: boolean | null,
): string {
  const identifier = generateIdentifier();
  const now = Date.now();
  const deviceIdentifier = getDeviceIdentifier();
  openDatabaseClient().execute(
    `INSERT INTO ${TABLE_NAMES.variationAttempt}
      (id, variation_id, student_answer, is_correct, answered_at, device_id,
       updated_at, modified_by_device_id, version, deleted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, NULL)`,
    [
      identifier,
      variationIdentifier,
      studentAnswer,
      isCorrect === null ? null : isCorrect ? 1 : 0,
      now,
      deviceIdentifier,
      now,
      deviceIdentifier,
    ],
  );
  logLocalChange(TABLE_NAMES.variationAttempt, identifier, 'insert');
  return identifier;
}

export function listVariationAttempts(
  sourceProblemIdentifier: string,
): VariationAttemptRecord[] {
  return openDatabaseClient()
    .query<DatabaseRow>(
      `SELECT va.* FROM ${TABLE_NAMES.variationAttempt} va
       JOIN ${TABLE_NAMES.generatedVariation} gv ON gv.id = va.variation_id
       WHERE gv.source_problem_id = ? AND va.deleted_at IS NULL
       ORDER BY va.answered_at ASC`,
      [sourceProblemIdentifier],
    )
    .map(row => ({
      identifier: String(row.id),
      variationIdentifier: String(row.variation_id),
      studentAnswer: String(row.student_answer ?? ''),
      isCorrect: row.is_correct === null ? null : Number(row.is_correct) === 1,
      answeredAt: Number(row.answered_at ?? 0),
    }));
}

/* -------------------------------------------------------------------------- */
/* P1：AI 流式讲解会话持久化                                                    */
/* -------------------------------------------------------------------------- */

export interface AiConversationRecord {
  identifier: string;
  problemIdentifier: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messageCount: number;
}

export type AiConversationRole = 'user' | 'assistant';

export interface AiConversationMessageRecord {
  identifier: string;
  conversationIdentifier: string;
  role: AiConversationRole;
  content: string;
  createdAt: number;
}

export function createAiConversation(
  problemIdentifier: string,
  title: string,
): string {
  const identifier = generateIdentifier();
  const now = Date.now();
  const deviceIdentifier = getDeviceIdentifier();
  openDatabaseClient().execute(
    `INSERT INTO ${TABLE_NAMES.artificialIntelligenceConversation}
      (id, problem_id, title, created_at, updated_at,
       modified_by_device_id, version, deleted_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, NULL)`,
    [identifier, problemIdentifier, title, now, now, deviceIdentifier],
  );
  logLocalChange(
    TABLE_NAMES.artificialIntelligenceConversation,
    identifier,
    'insert',
  );
  return identifier;
}

export function listAiConversations(
  problemIdentifier: string,
): AiConversationRecord[] {
  return openDatabaseClient()
    .query<DatabaseRow>(
      `SELECT c.*,
        (SELECT COUNT(*) FROM ${TABLE_NAMES.artificialIntelligenceConversationMessage} m
          WHERE m.conversation_id = c.id AND m.deleted_at IS NULL) AS message_count
       FROM ${TABLE_NAMES.artificialIntelligenceConversation} c
       WHERE c.problem_id = ? AND c.deleted_at IS NULL
       ORDER BY c.updated_at DESC`,
      [problemIdentifier],
    )
    .map(row => ({
      identifier: String(row.id),
      problemIdentifier: String(row.problem_id),
      title: String(row.title ?? ''),
      createdAt: Number(row.created_at ?? 0),
      updatedAt: Number(row.updated_at ?? 0),
      messageCount: Number(row.message_count ?? 0),
    }));
}

export function appendAiConversationMessage(
  conversationIdentifier: string,
  role: AiConversationRole,
  content: string,
): string {
  const identifier = generateIdentifier();
  const now = Date.now();
  const deviceIdentifier = getDeviceIdentifier();
  openDatabaseClient().runInTransaction([
    {
      statement: `INSERT INTO ${TABLE_NAMES.artificialIntelligenceConversationMessage}
        (id, conversation_id, role, content, created_at, updated_at,
         modified_by_device_id, version, deleted_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 1, NULL)`,
      parameters: [
        identifier,
        conversationIdentifier,
        role,
        content,
        now,
        now,
        deviceIdentifier,
      ],
    },
    {
      statement: `UPDATE ${TABLE_NAMES.artificialIntelligenceConversation} SET
         updated_at = ?, modified_by_device_id = ?, version = version + 1
        WHERE id = ?`,
      parameters: [now, deviceIdentifier, conversationIdentifier],
    },
  ]);
  logLocalChange(
    TABLE_NAMES.artificialIntelligenceConversationMessage,
    identifier,
    'insert',
  );
  logLocalChange(
    TABLE_NAMES.artificialIntelligenceConversation,
    conversationIdentifier,
  );
  return identifier;
}

export function listAiConversationMessages(
  conversationIdentifier: string,
): AiConversationMessageRecord[] {
  return openDatabaseClient()
    .query<DatabaseRow>(
      `SELECT * FROM ${TABLE_NAMES.artificialIntelligenceConversationMessage}
       WHERE conversation_id = ? AND deleted_at IS NULL
       ORDER BY created_at ASC, id ASC`,
      [conversationIdentifier],
    )
    .map(row => ({
      identifier: String(row.id),
      conversationIdentifier: String(row.conversation_id),
      role: String(row.role) === 'assistant' ? 'assistant' : 'user',
      content: String(row.content ?? ''),
      createdAt: Number(row.created_at ?? 0),
    }));
}

export function softDeleteAiConversation(conversationIdentifier: string): void {
  const now = Date.now();
  const deviceIdentifier = getDeviceIdentifier();
  openDatabaseClient().execute(
    `UPDATE ${TABLE_NAMES.artificialIntelligenceConversation} SET
       deleted_at = ?, updated_at = ?, modified_by_device_id = ?,
       version = version + 1
     WHERE id = ?`,
    [now, now, deviceIdentifier, conversationIdentifier],
  );
  logLocalChange(
    TABLE_NAMES.artificialIntelligenceConversation,
    conversationIdentifier,
    'delete',
  );
}

/* -------------------------------------------------------------------------- */
/* P1：统计 Dashboard 明细                                                     */
/* -------------------------------------------------------------------------- */

export function listReviewAttemptDetails(): DashboardAttemptRow[] {
  return openDatabaseClient()
    .query<DatabaseRow>(
      `SELECT ra.problem_id, ra.is_correct, ra.answered_at,
              p.knowledge_point_ids, p.difficulty,
              p.subject_id, p.student_id,
              s.name AS subject_name, st.name AS student_name
       FROM ${TABLE_NAMES.reviewAttempt} ra
       JOIN ${TABLE_NAMES.problem} p ON p.id = ra.problem_id
       LEFT JOIN ${TABLE_NAMES.subject} s
         ON s.id = p.subject_id AND s.deleted_at IS NULL
       LEFT JOIN ${TABLE_NAMES.student} st
         ON st.id = p.student_id AND st.deleted_at IS NULL
       WHERE ra.deleted_at IS NULL AND p.deleted_at IS NULL
       ORDER BY ra.answered_at ASC`,
    )
    .map(row => ({
      problemIdentifier: String(row.problem_id),
      isCorrect: Number(row.is_correct) === 1,
      answeredAt: Number(row.answered_at ?? 0),
      knowledgePoints: parseStringArray(row.knowledge_point_ids),
      difficulty: Number(row.difficulty ?? 0),
      subjectId: nullableIdentifier(row.subject_id),
      subjectLabel:
        nullableIdentifier(row.subject_name) ?? UNCLASSIFIED_SUBJECT_LABEL,
      studentId: nullableIdentifier(row.student_id),
      studentLabel:
        nullableIdentifier(row.student_name) ?? UNCLASSIFIED_STUDENT_LABEL,
    }));
}
