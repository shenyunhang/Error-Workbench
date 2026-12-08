import { TABLE_NAMES } from '../../data/database/schema';
import type { SynchronizedEntityName } from './protocol';

export const SYNCHRONIZATION_METADATA_COLUMNS: readonly string[] = [
  'updated_at',
  'modified_by_device_id',
  'version',
  'deleted_at',
];

export const RECORD_IDENTIFIER_SEPARATOR = '\u001f';

export interface SynchronizedEntityDefinition {
  entityName: SynchronizedEntityName;
  identifierColumns: readonly string[];
  /** 参与业务字段同步的列，包含主键列，便于直接构造 INSERT。 */
  fieldColumns: readonly string[];
}

export const SYNCHRONIZED_ENTITY_DEFINITIONS: readonly SynchronizedEntityDefinition[] =
  [
    {
      entityName: TABLE_NAMES.student,
      identifierColumns: ['id'],
      // photo_sha256 从 schema 5 起就是同步字段；学生与学科的照片文件登记进
      // attachment 表后由附件清单传播，这一列只存内容摘要。
      fieldColumns: [
        'id',
        'name',
        'grade',
        'note',
        'avatar_emoji',
        'avatar_color',
        'photo_sha256',
      ],
    },
    {
      entityName: TABLE_NAMES.subject,
      identifierColumns: ['id'],
      // schema 9 起学科不再有 grade；学生档案的 grade 仍参与同步。
      fieldColumns: [
        'id',
        'name',
        'sort_order',
        'icon_emoji',
        'icon_color',
        'photo_sha256',
      ],
    },
    {
      entityName: TABLE_NAMES.knowledgePoint,
      identifierColumns: ['id'],
      fieldColumns: ['id', 'subject_id', 'parent_id', 'name', 'chapter'],
    },
    {
      entityName: TABLE_NAMES.problem,
      identifierColumns: ['id'],
      fieldColumns: [
        'id',
        'stem_text',
        'stem_latex',
        'answer',
        'analysis',
        'source',
        'difficulty',
        'mastery_level',
        'knowledge_point_ids',
        'parent_problem_id',
        'is_group',
        'subject_id',
        'student_id',
        'error_cause_category',
        'question_type',
      ],
    },
    {
      entityName: TABLE_NAMES.problemAttachment,
      identifierColumns: ['problem_id', 'sha256'],
      fieldColumns: [
        'problem_id',
        'sha256',
        'bounding_box',
        'page_index',
        'role',
      ],
    },
    {
      entityName: TABLE_NAMES.artificialIntelligenceResult,
      identifierColumns: ['problem_id'],
      fieldColumns: [
        'problem_id',
        'error_cause',
        'step_by_step_solution',
        'knowledge_points',
        'model_name',
        'prompt_version',
      ],
    },
    {
      entityName: TABLE_NAMES.reviewSchedule,
      identifierColumns: ['problem_id'],
      fieldColumns: [
        'problem_id',
        'due_at',
        'interval_days',
        'repetition_count',
        'ease_factor',
        'last_reviewed_at',
      ],
    },
    {
      entityName: TABLE_NAMES.reviewAttempt,
      identifierColumns: ['id'],
      fieldColumns: [
        'id',
        'problem_id',
        'is_correct',
        'answered_at',
        'device_id',
        'recall_grade',
      ],
    },
    {
      entityName: TABLE_NAMES.generatedVariation,
      identifierColumns: ['id'],
      fieldColumns: [
        'id',
        'source_problem_id',
        'stem_text',
        'answer',
        'analysis',
      ],
    },
    {
      entityName: TABLE_NAMES.variationAttempt,
      identifierColumns: ['id'],
      fieldColumns: [
        'id',
        'variation_id',
        'student_answer',
        'is_correct',
        'answered_at',
        'device_id',
      ],
    },
    {
      entityName: TABLE_NAMES.artificialIntelligenceConversation,
      identifierColumns: ['id'],
      fieldColumns: ['id', 'problem_id', 'title', 'created_at'],
    },
    {
      entityName: TABLE_NAMES.artificialIntelligenceConversationMessage,
      identifierColumns: ['id'],
      fieldColumns: [
        'id',
        'conversation_id',
        'role',
        'content',
        'created_at',
      ],
    },
    {
      entityName: TABLE_NAMES.artificialIntelligenceProviderConfiguration,
      identifierColumns: ['id'],
      fieldColumns: [
        'id',
        'provider_name',
        'base_url',
        'model_name',
        'temperature',
        'prompt_template',
        'is_enabled',
      ],
    },
    {
      entityName: TABLE_NAMES.applicationSetting,
      identifierColumns: ['key'],
      fieldColumns: ['key', 'value'],
    },
  ];

const DEFINITION_BY_ENTITY_NAME = new Map<
  SynchronizedEntityName,
  SynchronizedEntityDefinition
>(
  SYNCHRONIZED_ENTITY_DEFINITIONS.map(definition => [
    definition.entityName,
    definition,
  ]),
);

export function getEntityDefinition(
  entityName: SynchronizedEntityName,
): SynchronizedEntityDefinition {
  const definition = DEFINITION_BY_ENTITY_NAME.get(entityName);
  if (definition === undefined) {
    throw new Error(`未知的同步实体：${entityName}`);
  }
  return definition;
}

export function isSynchronizedEntityName(
  value: string,
): value is SynchronizedEntityName {
  return DEFINITION_BY_ENTITY_NAME.has(value as SynchronizedEntityName);
}

export function buildRecordIdentifier(
  definition: SynchronizedEntityDefinition,
  fields: Record<string, unknown>,
): string {
  return definition.identifierColumns
    .map(column => String(fields[column] ?? ''))
    .join(RECORD_IDENTIFIER_SEPARATOR);
}

export function splitRecordIdentifier(
  definition: SynchronizedEntityDefinition,
  identifier: string,
): string[] {
  const parts = identifier.split(RECORD_IDENTIFIER_SEPARATOR);
  if (parts.length !== definition.identifierColumns.length) {
    throw new Error(`${definition.entityName} 的记录标识格式不合法`);
  }
  return parts;
}
