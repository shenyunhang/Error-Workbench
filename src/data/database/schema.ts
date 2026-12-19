/**
 * v2 新增 variation_attempt / ai_conversation / ai_conversation_message。
 * v3 给 problem 增加 parent_problem_id / is_group，支持「大题 → 小题」两级结构。
 * v4 新增 student 档案表，并给 problem 增加 subject_id / student_id，支持学科与学生划分。
 * v5 给 student 增加 avatar_emoji / avatar_color 与预留的 photo_sha256，给 subject
 *    增加 icon_emoji / icon_color，让头像与学科图标成为可编辑、可同步的业务数据。
 * v6 给 problem 增加 error_cause_category（结构化错因），给 review_attempt 增加
 *    recall_grade（不会 / 模糊 / 会了三档自评），给 problem_attachment 增加 role
 *    （区分原图与去手写后的空白题图）。三列都可为 null，旧数据按「未归类 /
 *    二档作答 / 原图」解释。
 * v7 给 problem 增加 question_type（云端录入时打的题型标签），供错题库按题型
 *    分组。可为 null，旧数据与手动录入按「未标注题型」解释，不猜题型。
 * v8 给 subject 增加 photo_sha256，与学生档案已有的同名列一起承载头像照片；
 *    照片文件登记进 attachment 表后随局域网同步与备份传播，字段只存内容摘要。
 * v9 去掉 subject.grade：学科档案不再有年级，学生档案的 grade 保留。
 *    新建库的表定义直接去掉该列；已有库靠 TABLE_REBUILD_MIGRATIONS 重建表删列。
 *
 * 新建表靠 CREATE TABLE IF NOT EXISTS；给已存在的表加列必须走 ALTER，
 * 由 openDatabaseClient() 在每次冷启动时按 PRAGMA table_info 判断后执行；
 * 删列不能依赖 ALTER TABLE DROP COLUMN（Android 系统 SQLite 版本不保证支持），
 * 因此走「建新表 → 复制 → 删旧表 → 改名」的重建迁移。
 */
export const SCHEMA_VERSION = 9;

export const TABLE_NAMES = {
  student: 'student',
  subject: 'subject',
  knowledgePoint: 'knowledge_point',
  problem: 'problem',
  attachment: 'attachment',
  problemAttachment: 'problem_attachment',
  artificialIntelligenceResult: 'ai_result',
  reviewSchedule: 'review_schedule',
  reviewAttempt: 'review_attempt',
  generatedVariation: 'generated_variation',
  variationAttempt: 'variation_attempt',
  artificialIntelligenceConversation: 'ai_conversation',
  artificialIntelligenceConversationMessage: 'ai_conversation_message',
  artificialIntelligenceProviderConfiguration: 'ai_provider_config',
  applicationSetting: 'app_setting',
  pairedDevice: 'paired_device',
  synchronizationOperationLog: 'sync_operation_log',
  schemaMigration: 'schema_migration',
} as const;

export type TableName = (typeof TABLE_NAMES)[keyof typeof TABLE_NAMES];

export const SYNCHRONIZED_TABLE_NAMES: readonly TableName[] = [
  TABLE_NAMES.student,
  TABLE_NAMES.subject,
  TABLE_NAMES.knowledgePoint,
  TABLE_NAMES.problem,
  TABLE_NAMES.problemAttachment,
  TABLE_NAMES.artificialIntelligenceResult,
  TABLE_NAMES.reviewSchedule,
  TABLE_NAMES.reviewAttempt,
  TABLE_NAMES.generatedVariation,
  TABLE_NAMES.variationAttempt,
  TABLE_NAMES.artificialIntelligenceConversation,
  TABLE_NAMES.artificialIntelligenceConversationMessage,
  TABLE_NAMES.artificialIntelligenceProviderConfiguration,
  TABLE_NAMES.applicationSetting,
];

export interface ColumnMigration {
  tableName: TableName;
  columnName: string;
  addColumnStatement: string;
}

/** v3 起各版本的新列；旧库靠这组语句补齐，新库已由 CREATE TABLE 直接带上。 */
export const COLUMN_MIGRATIONS: readonly ColumnMigration[] = [
  {
    tableName: TABLE_NAMES.problem,
    columnName: 'parent_problem_id',
    addColumnStatement: 'ALTER TABLE problem ADD COLUMN parent_problem_id TEXT',
  },
  {
    tableName: TABLE_NAMES.problem,
    columnName: 'is_group',
    addColumnStatement:
      'ALTER TABLE problem ADD COLUMN is_group INTEGER NOT NULL DEFAULT 0',
  },
  {
    tableName: TABLE_NAMES.problem,
    columnName: 'subject_id',
    addColumnStatement: 'ALTER TABLE problem ADD COLUMN subject_id TEXT',
  },
  {
    tableName: TABLE_NAMES.problem,
    columnName: 'student_id',
    addColumnStatement: 'ALTER TABLE problem ADD COLUMN student_id TEXT',
  },
  {
    tableName: TABLE_NAMES.student,
    columnName: 'avatar_emoji',
    addColumnStatement: 'ALTER TABLE student ADD COLUMN avatar_emoji TEXT',
  },
  {
    tableName: TABLE_NAMES.student,
    columnName: 'avatar_color',
    addColumnStatement: 'ALTER TABLE student ADD COLUMN avatar_color TEXT',
  },
  {
    tableName: TABLE_NAMES.student,
    columnName: 'photo_sha256',
    addColumnStatement: 'ALTER TABLE student ADD COLUMN photo_sha256 TEXT',
  },
  {
    tableName: TABLE_NAMES.subject,
    columnName: 'icon_emoji',
    addColumnStatement: 'ALTER TABLE subject ADD COLUMN icon_emoji TEXT',
  },
  {
    tableName: TABLE_NAMES.subject,
    columnName: 'icon_color',
    addColumnStatement: 'ALTER TABLE subject ADD COLUMN icon_color TEXT',
  },
  {
    tableName: TABLE_NAMES.problem,
    columnName: 'error_cause_category',
    addColumnStatement: 'ALTER TABLE problem ADD COLUMN error_cause_category TEXT',
  },
  {
    tableName: TABLE_NAMES.reviewAttempt,
    columnName: 'recall_grade',
    addColumnStatement: 'ALTER TABLE review_attempt ADD COLUMN recall_grade INTEGER',
  },
  {
    tableName: TABLE_NAMES.problemAttachment,
    columnName: 'role',
    addColumnStatement: 'ALTER TABLE problem_attachment ADD COLUMN role TEXT',
  },
  {
    tableName: TABLE_NAMES.problem,
    columnName: 'question_type',
    addColumnStatement: 'ALTER TABLE problem ADD COLUMN question_type TEXT',
  },
  {
    tableName: TABLE_NAMES.subject,
    columnName: 'photo_sha256',
    addColumnStatement: 'ALTER TABLE subject ADD COLUMN photo_sha256 TEXT',
  },
];

export interface TableRebuildMigration {
  tableName: TableName;
  /** PRAGMA table_info 里还能查到这一列时，说明旧表尚未重建。 */
  obsoleteColumnName: string;
  /** 整组在单条事务里执行，任何一步失败都回滚到重建前。 */
  statements: readonly string[];
}

/**
 * 必须在 COLUMN_MIGRATIONS 之后、POST_MIGRATION_STATEMENTS 之前执行：复制语句
 * 要读 subject.photo_sha256，而这一列由 COLUMN_MIGRATIONS 给旧库补齐。
 *
 * 建表列要与 CREATE_TABLE_STATEMENTS 里的 subject 定义一致（含同步元数据列），
 * 复制语句的十列一一对应；subject 表自身没有索引，重建不会丢索引。
 */
export const TABLE_REBUILD_MIGRATIONS: readonly TableRebuildMigration[] = [
  {
    tableName: TABLE_NAMES.subject,
    obsoleteColumnName: 'grade',
    statements: [
      `DROP TABLE IF EXISTS subject_schema9`,
      `CREATE TABLE subject_schema9 (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        icon_emoji TEXT,
        icon_color TEXT,
        photo_sha256 TEXT,
        updated_at INTEGER NOT NULL,
        modified_by_device_id TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        deleted_at INTEGER
      )`,
      `INSERT INTO subject_schema9
        (id, name, sort_order, icon_emoji, icon_color, photo_sha256,
         updated_at, modified_by_device_id, version, deleted_at)
       SELECT id, name, sort_order, icon_emoji, icon_color, photo_sha256,
              updated_at, modified_by_device_id, version, deleted_at
       FROM subject`,
      `DROP TABLE subject`,
      `ALTER TABLE subject_schema9 RENAME TO subject`,
    ],
  },
];

/**
 * 必须在 COLUMN_MIGRATIONS 之后执行：旧库在没有 parent_problem_id / subject_id /
 * student_id 列时建这些索引会直接报错，导致冷启动失败。
 *
 * 后面一组是覆盖实际查询主导谓词的复合 / 部分索引。所有高频查询都带
 * `deleted_at IS NULL`（多数还带 `is_group = 0`），因此用
 * `WHERE deleted_at IS NULL` 的部分索引：既让 SQLite 直接命中活跃行，又避免
 * 为软删除墓碑维护索引项。每条都是 IF NOT EXISTS，覆盖升级幂等。
 */
export const POST_MIGRATION_STATEMENTS: readonly string[] = [
  `CREATE INDEX IF NOT EXISTS index_problem_parent ON problem (parent_problem_id)`,
  `CREATE INDEX IF NOT EXISTS index_problem_subject ON problem (subject_id)`,
  `CREATE INDEX IF NOT EXISTS index_problem_student ON problem (student_id)`,
  `CREATE INDEX IF NOT EXISTS index_problem_error_cause ON problem (error_cause_category)`,
  `CREATE INDEX IF NOT EXISTS index_problem_question_type ON problem (question_type)`,
  `CREATE INDEX IF NOT EXISTS index_problem_active_updated
     ON problem (is_group, updated_at DESC) WHERE deleted_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS index_problem_active_created
     ON problem (is_group, id DESC) WHERE deleted_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS index_problem_active_dimension
     ON problem (student_id, subject_id, is_group) WHERE deleted_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS index_problem_active_mastery
     ON problem (is_group, mastery_level, updated_at DESC) WHERE deleted_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS index_problem_active_cause
     ON problem (is_group, error_cause_category) WHERE deleted_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS index_problem_active_question_type
     ON problem (is_group, question_type) WHERE deleted_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS index_problem_active_updated_at_only
     ON problem (updated_at) WHERE deleted_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS index_problem_active_parent
     ON problem (parent_problem_id, updated_at) WHERE deleted_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS index_problem_attachment_active
     ON problem_attachment (problem_id, sha256) WHERE deleted_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS index_review_schedule_active_due
     ON review_schedule (due_at, problem_id) WHERE deleted_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS index_review_attempt_active_answered
     ON review_attempt (answered_at, problem_id) WHERE deleted_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS index_ai_result_active_problem
     ON ai_result (problem_id) WHERE deleted_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS index_conversation_active_problem
     ON ai_conversation (problem_id, created_at) WHERE deleted_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS index_conversation_message_active
     ON ai_conversation_message (conversation_id, created_at) WHERE deleted_at IS NULL`,
];

export const CREATE_TABLE_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS student (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    grade TEXT,
    note TEXT,
    avatar_emoji TEXT,
    avatar_color TEXT,
    photo_sha256 TEXT,
    updated_at INTEGER NOT NULL,
    modified_by_device_id TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    deleted_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS subject (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    icon_emoji TEXT,
    icon_color TEXT,
    photo_sha256 TEXT,
    updated_at INTEGER NOT NULL,
    modified_by_device_id TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    deleted_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS knowledge_point (
    id TEXT PRIMARY KEY NOT NULL,
    subject_id TEXT NOT NULL,
    parent_id TEXT,
    name TEXT NOT NULL,
    chapter TEXT,
    updated_at INTEGER NOT NULL,
    modified_by_device_id TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    deleted_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS problem (
    id TEXT PRIMARY KEY NOT NULL,
    stem_text TEXT NOT NULL,
    stem_latex TEXT,
    answer TEXT,
    analysis TEXT,
    source TEXT,
    difficulty INTEGER NOT NULL DEFAULT 0,
    mastery_level INTEGER NOT NULL DEFAULT 0,
    knowledge_point_ids TEXT NOT NULL DEFAULT '[]',
    parent_problem_id TEXT,
    is_group INTEGER NOT NULL DEFAULT 0,
    subject_id TEXT,
    student_id TEXT,
    error_cause_category TEXT,
    question_type TEXT,
    updated_at INTEGER NOT NULL,
    modified_by_device_id TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    deleted_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS attachment (
    sha256 TEXT PRIMARY KEY NOT NULL,
    relative_path TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    width INTEGER,
    height INTEGER,
    source_type TEXT NOT NULL,
    byte_length INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS problem_attachment (
    problem_id TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    bounding_box TEXT,
    page_index INTEGER,
    role TEXT,
    updated_at INTEGER NOT NULL,
    modified_by_device_id TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    deleted_at INTEGER,
    PRIMARY KEY (problem_id, sha256)
  )`,
  `CREATE TABLE IF NOT EXISTS ai_result (
    problem_id TEXT PRIMARY KEY NOT NULL,
    error_cause TEXT,
    step_by_step_solution TEXT,
    knowledge_points TEXT NOT NULL DEFAULT '[]',
    model_name TEXT,
    prompt_version TEXT,
    updated_at INTEGER NOT NULL,
    modified_by_device_id TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    deleted_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS review_schedule (
    problem_id TEXT PRIMARY KEY NOT NULL,
    due_at INTEGER NOT NULL,
    interval_days INTEGER NOT NULL DEFAULT 1,
    repetition_count INTEGER NOT NULL DEFAULT 0,
    ease_factor REAL NOT NULL DEFAULT 2.5,
    last_reviewed_at INTEGER,
    updated_at INTEGER NOT NULL,
    modified_by_device_id TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    deleted_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS review_attempt (
    id TEXT PRIMARY KEY NOT NULL,
    problem_id TEXT NOT NULL,
    is_correct INTEGER NOT NULL,
    answered_at INTEGER NOT NULL,
    device_id TEXT NOT NULL,
    recall_grade INTEGER,
    updated_at INTEGER NOT NULL,
    modified_by_device_id TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    deleted_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS generated_variation (
    id TEXT PRIMARY KEY NOT NULL,
    source_problem_id TEXT NOT NULL,
    stem_text TEXT NOT NULL,
    answer TEXT,
    analysis TEXT,
    updated_at INTEGER NOT NULL,
    modified_by_device_id TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    deleted_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS variation_attempt (
    id TEXT PRIMARY KEY NOT NULL,
    variation_id TEXT NOT NULL,
    student_answer TEXT,
    is_correct INTEGER,
    answered_at INTEGER NOT NULL,
    device_id TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    modified_by_device_id TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    deleted_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS ai_conversation (
    id TEXT PRIMARY KEY NOT NULL,
    problem_id TEXT NOT NULL,
    title TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    modified_by_device_id TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    deleted_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS ai_conversation_message (
    id TEXT PRIMARY KEY NOT NULL,
    conversation_id TEXT NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    modified_by_device_id TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    deleted_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS ai_provider_config (
    id TEXT PRIMARY KEY NOT NULL,
    provider_name TEXT NOT NULL,
    base_url TEXT NOT NULL,
    model_name TEXT NOT NULL,
    temperature REAL NOT NULL DEFAULT 0.2,
    prompt_template TEXT,
    is_enabled INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL,
    modified_by_device_id TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    deleted_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS app_setting (
    key TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    modified_by_device_id TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    deleted_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS paired_device (
    device_id TEXT PRIMARY KEY NOT NULL,
    display_name TEXT NOT NULL,
    public_key_fingerprint TEXT NOT NULL,
    paired_at INTEGER NOT NULL,
    last_synced_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS sync_operation_log (
    sequence INTEGER PRIMARY KEY AUTOINCREMENT,
    entity_name TEXT NOT NULL,
    entity_identifier TEXT NOT NULL,
    operation TEXT NOT NULL,
    occurred_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS schema_migration (
    version INTEGER PRIMARY KEY NOT NULL,
    applied_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS index_problem_mastery ON problem (mastery_level)`,
  `CREATE INDEX IF NOT EXISTS index_problem_updated ON problem (updated_at)`,
  `CREATE INDEX IF NOT EXISTS index_review_schedule_due ON review_schedule (due_at)`,
  `CREATE INDEX IF NOT EXISTS index_review_attempt_problem ON review_attempt (problem_id)`,
  `CREATE INDEX IF NOT EXISTS index_variation_source ON generated_variation (source_problem_id)`,
  `CREATE INDEX IF NOT EXISTS index_variation_attempt_variation ON variation_attempt (variation_id)`,
  `CREATE INDEX IF NOT EXISTS index_conversation_problem ON ai_conversation (problem_id)`,
  `CREATE INDEX IF NOT EXISTS index_conversation_message_conversation ON ai_conversation_message (conversation_id)`,
  `CREATE INDEX IF NOT EXISTS index_sync_log_sequence ON sync_operation_log (sequence)`,
];
