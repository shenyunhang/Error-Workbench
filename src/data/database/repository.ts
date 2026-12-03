import { randomUUIDv7 } from 'react-native-quick-crypto';
import { openDatabaseClient, type SqlParameter } from './client';
import { TABLE_NAMES } from './schema';
import type { ProviderConfiguration } from '../../feature/artificial_intelligence/types';

export function generateIdentifier(): string {
  return randomUUIDv7();
}

interface SettingRow extends Record<string, unknown> {
  value: string;
}

interface CountRow extends Record<string, unknown> {
  count: number;
}

export function getDeviceIdentifier(): string {
  const database = openDatabaseClient();
  const rows = database.query<SettingRow>(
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
  const deviceIdentifier = key === 'device_identifier' ? value : getSettingUnsafe();
  openDatabaseClient().execute(
    `INSERT INTO ${TABLE_NAMES.applicationSetting}
      (key, value, updated_at, modified_by_device_id, version, deleted_at)
     VALUES (?, ?, ?, ?, 1, NULL)
     ON CONFLICT(key) DO UPDATE SET
       value = excluded.value,
       updated_at = excluded.updated_at,
       modified_by_device_id = excluded.modified_by_device_id,
       version = ${TABLE_NAMES.applicationSetting}.version + 1`,
    [key, value, now, deviceIdentifier],
  );
}

function getSettingUnsafe(): string {
  return getSetting('device_identifier') ?? 'unpaired-device';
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
}

export interface ProblemRecord extends Record<string, unknown> {
  id: string;
  stem_text: string;
  answer: string | null;
  analysis: string | null;
  mastery_level: number;
  updated_at: number;
}

export function insertProblem(input: NewProblemInput): string {
  const database = openDatabaseClient();
  const problemIdentifier = generateIdentifier();
  const deviceIdentifier = getDeviceIdentifier();
  const now = Date.now();
  const dueAt = now + 24 * 60 * 60 * 1000;
  const commonParameters: SqlParameter[] = [now, deviceIdentifier];

  database.runInTransaction([
    {
      statement: `INSERT INTO ${TABLE_NAMES.problem}
        (id, stem_text, stem_latex, answer, analysis, source, difficulty,
         mastery_level, knowledge_point_ids, updated_at, modified_by_device_id, version, deleted_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 1, NULL)`,
      parameters: [
        problemIdentifier,
        input.stemText,
        input.stemLatex,
        input.answer,
        input.analysis,
        input.source,
        input.difficulty,
        JSON.stringify(input.knowledgePoints),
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
    {
      statement: `INSERT INTO ${TABLE_NAMES.reviewSchedule}
        (problem_id, due_at, interval_days, repetition_count, ease_factor,
         last_reviewed_at, updated_at, modified_by_device_id, version, deleted_at)
        VALUES (?, ?, 1, 0, 2.5, NULL, ?, ?, 1, NULL)`,
      parameters: [problemIdentifier, dueAt, ...commonParameters],
    },
    {
      statement: `INSERT INTO ${TABLE_NAMES.synchronizationOperationLog}
        (entity_name, entity_identifier, operation, occurred_at) VALUES (?, ?, ?, ?)`,
      parameters: [TABLE_NAMES.problem, problemIdentifier, 'insert', now],
    },
  ]);

  return problemIdentifier;
}

export function countProblems(): number {
  const rows = openDatabaseClient().query<CountRow>(
    `SELECT COUNT(*) AS count FROM ${TABLE_NAMES.problem} WHERE deleted_at IS NULL`,
  );
  return rows[0]?.count ?? 0;
}

export function listProblems(limit = 50, offset = 0): ProblemRecord[] {
  return openDatabaseClient().query<ProblemRecord>(
    `SELECT id, stem_text, answer, analysis, mastery_level, updated_at
     FROM ${TABLE_NAMES.problem}
     WHERE deleted_at IS NULL
     ORDER BY updated_at DESC
     LIMIT ? OFFSET ?`,
    [limit, offset],
  );
}

export function countDueReviews(now: number = Date.now()): number {
  const rows = openDatabaseClient().query<CountRow>(
    `SELECT COUNT(*) AS count
     FROM ${TABLE_NAMES.reviewSchedule}
     WHERE deleted_at IS NULL AND due_at <= ?`,
    [now],
  );
  return rows[0]?.count ?? 0;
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
}

export function getEnabledProviderConfiguration(): ProviderConfiguration | null {
  const rows = openDatabaseClient().query<Record<string, unknown>>(
    `SELECT * FROM ${TABLE_NAMES.artificialIntelligenceProviderConfiguration}
     WHERE is_enabled = 1 AND deleted_at IS NULL
     ORDER BY updated_at DESC LIMIT 1`,
  );
  const row = rows[0];
  if (row === undefined) {
    return null;
  }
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
