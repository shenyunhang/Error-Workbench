import { logLocalChange } from '../../data/database/changeLog';
import { openDatabaseClient } from '../../data/database/client';
import { generateIdentifier, getDeviceIdentifier } from '../../data/database/repository';
import { TABLE_NAMES } from '../../data/database/schema';
import {
  normalizeDimensionColor,
  normalizeDimensionEmoji,
  normalizeProfilePhotoSha256,
} from './dimensionAppearance';
import { isSystemDefaultStudentProfile } from './dimensionConstants';

export interface StudentProfile {
  id: string;
  name: string;
  grade: string | null;
  note: string | null;
  avatarEmoji: string | null;
  avatarColor: string | null;
  /** 头像照片在 attachment 表里的 sha256；null 表示回到 emoji / 配色。 */
  photoSha256: string | null;
  updatedAt: number;
}

export interface SubjectProfile {
  id: string;
  name: string;
  grade: string | null;
  sortOrder: number;
  iconEmoji: string | null;
  iconColor: string | null;
  /** 学科照片在 attachment 表里的 sha256；null 表示回到 emoji / 配色。 */
  photoSha256: string | null;
  updatedAt: number;
}

interface StudentRow extends Record<string, unknown> {
  id: string;
  name: string;
  grade: string | null;
  note: string | null;
  avatar_emoji: string | null;
  avatar_color: string | null;
  photo_sha256: string | null;
  updated_at: number;
}

interface SubjectRow extends Record<string, unknown> {
  id: string;
  name: string;
  grade: string | null;
  sort_order: number;
  icon_emoji: string | null;
  icon_color: string | null;
  photo_sha256: string | null;
  updated_at: number;
}

function readNullableText(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

export function listStudentProfiles(): StudentProfile[] {
  return openDatabaseClient()
    .query<StudentRow>(
      `SELECT id, name, grade, note, avatar_emoji, avatar_color, photo_sha256, updated_at
       FROM ${TABLE_NAMES.student}
       WHERE deleted_at IS NULL
       ORDER BY updated_at ASC, name ASC`,
    )
    .map(row => ({
      id: String(row.id),
      name: String(row.name),
      grade: readNullableText(row.grade),
      note: readNullableText(row.note),
      avatarEmoji: readNullableText(row.avatar_emoji),
      avatarColor: readNullableText(row.avatar_color),
      photoSha256: readNullableText(row.photo_sha256),
      updatedAt: Number(row.updated_at ?? 0),
    }));
}

export function listSubjectProfiles(): SubjectProfile[] {
  return openDatabaseClient()
    .query<SubjectRow>(
      `SELECT id, name, grade, sort_order, icon_emoji, icon_color, photo_sha256, updated_at
       FROM ${TABLE_NAMES.subject}
       WHERE deleted_at IS NULL
       ORDER BY sort_order ASC, name ASC`,
    )
    .map(row => ({
      id: String(row.id),
      name: String(row.name),
      grade: readNullableText(row.grade),
      sortOrder: Number(row.sort_order ?? 0),
      iconEmoji: readNullableText(row.icon_emoji),
      iconColor: readNullableText(row.icon_color),
      photoSha256: readNullableText(row.photo_sha256),
      updatedAt: Number(row.updated_at ?? 0),
    }));
}

export interface StudentProfileInput {
  name: string;
  grade?: string | null;
  note?: string | null;
  /** 必须显式传；null 表示清空并回到按名称自动映射。 */
  avatarEmoji: string | null;
  /** 必须显式传；只能是 DIMENSION_COLOR_CHOICES 里的色值，非法值按 null 处理。 */
  avatarColor: string | null;
  /** 必须显式传；null 表示移除照片回到 emoji，非法摘要按 null 处理。 */
  photoSha256: string | null;
}

export interface SubjectProfileInput {
  name: string;
  grade?: string | null;
  /** 必须显式传；null 表示清空并回到按名称自动映射。 */
  iconEmoji: string | null;
  /** 必须显式传；只能是 DIMENSION_COLOR_CHOICES 里的色值，非法值按 null 处理。 */
  iconColor: string | null;
  /** 必须显式传；null 表示移除照片回到 emoji，非法摘要按 null 处理。 */
  photoSha256: string | null;
}

export function createStudentProfile(input: StudentProfileInput): string {
  const identifier = generateIdentifier();
  const now = Date.now();
  openDatabaseClient().execute(
    `INSERT INTO ${TABLE_NAMES.student}
      (id, name, grade, note, avatar_emoji, avatar_color, photo_sha256,
       updated_at, modified_by_device_id, version, deleted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NULL)`,
    [
      identifier,
      input.name.trim(),
      input.grade?.trim() || null,
      input.note?.trim() || null,
      normalizeDimensionEmoji(input.avatarEmoji),
      normalizeDimensionColor(input.avatarColor),
      normalizeProfilePhotoSha256(input.photoSha256),
      now,
      getDeviceIdentifier(),
    ],
  );
  logLocalChange(TABLE_NAMES.student, identifier, 'insert');
  return identifier;
}

export function updateStudentProfile(
  identifier: string,
  input: StudentProfileInput,
): void {
  const now = Date.now();
  openDatabaseClient().execute(
    `UPDATE ${TABLE_NAMES.student}
      SET name = ?, grade = ?, note = ?, avatar_emoji = ?, avatar_color = ?,
          photo_sha256 = ?, updated_at = ?, modified_by_device_id = ?,
          version = version + 1
     WHERE id = ?`,
    [
      input.name.trim(),
      input.grade?.trim() || null,
      input.note?.trim() || null,
      normalizeDimensionEmoji(input.avatarEmoji),
      normalizeDimensionColor(input.avatarColor),
      normalizeProfilePhotoSha256(input.photoSha256),
      now,
      getDeviceIdentifier(),
      identifier,
    ],
  );
  logLocalChange(TABLE_NAMES.student, identifier);
}

export function createSubjectProfile(input: SubjectProfileInput): string {
  const identifier = generateIdentifier();
  const now = Date.now();
  const sortOrderRows = openDatabaseClient().query<
    Record<string, unknown> & { next_sort_order: number }
  >(
    `SELECT COALESCE(MAX(sort_order), 0) + 1 AS next_sort_order
     FROM ${TABLE_NAMES.subject}`,
  );
  openDatabaseClient().execute(
    `INSERT INTO ${TABLE_NAMES.subject}
      (id, name, grade, sort_order, icon_emoji, icon_color, photo_sha256,
       updated_at, modified_by_device_id, version, deleted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NULL)`,
    [
      identifier,
      input.name.trim(),
      input.grade?.trim() || null,
      Number(sortOrderRows[0]?.next_sort_order ?? 1),
      normalizeDimensionEmoji(input.iconEmoji),
      normalizeDimensionColor(input.iconColor),
      normalizeProfilePhotoSha256(input.photoSha256),
      now,
      getDeviceIdentifier(),
    ],
  );
  logLocalChange(TABLE_NAMES.subject, identifier, 'insert');
  return identifier;
}

export function updateSubjectProfile(
  identifier: string,
  input: SubjectProfileInput,
): void {
  const now = Date.now();
  openDatabaseClient().execute(
    `UPDATE ${TABLE_NAMES.subject}
      SET name = ?, grade = ?, icon_emoji = ?, icon_color = ?, photo_sha256 = ?,
          updated_at = ?, modified_by_device_id = ?, version = version + 1
     WHERE id = ?`,
    [
      input.name.trim(),
      input.grade?.trim() || null,
      normalizeDimensionEmoji(input.iconEmoji),
      normalizeDimensionColor(input.iconColor),
      normalizeProfilePhotoSha256(input.photoSha256),
      now,
      getDeviceIdentifier(),
      identifier,
    ],
  );
  logLocalChange(TABLE_NAMES.subject, identifier);
}

/** 软删除保留墓碑，另一端同步后也会移除该档案；已归档题目仍保留原归属标识。 */
export function softDeleteDimensionProfile(
  entityName: typeof TABLE_NAMES.student | typeof TABLE_NAMES.subject,
  identifier: string,
): void {
  // 默认学生是 captureAssignment 的兜底目标，删掉会让新题落到不存在的档案上。
  if (
    entityName === TABLE_NAMES.student &&
    isSystemDefaultStudentProfile(identifier)
  ) {
    return;
  }
  const now = Date.now();
  openDatabaseClient().execute(
    `UPDATE ${entityName}
      SET deleted_at = ?, updated_at = ?, modified_by_device_id = ?,
          version = version + 1
     WHERE id = ?`,
    [now, now, getDeviceIdentifier(), identifier],
  );
  logLocalChange(entityName, identifier, 'delete');
}
