import { createHash } from 'react-native-quick-crypto';
import {
  buildAttachmentRelativePath,
  readAttachmentBase64,
  writeAttachment,
} from '../../data/attachment_store';
import { openDatabaseClient } from '../../data/database/client';
import { TABLE_NAMES } from '../../data/database/schema';

export interface AttachmentDescriptor {
  sha256: string;
  mimeType: string;
  byteLength: number;
  /** 可选：原图像素尺寸，随附件一起同步，让对端详情页也用同一套题界坐标系。 */
  width?: number | null;
  height?: number | null;
}

export interface AttachmentPayload extends AttachmentDescriptor {
  base64Data: string;
}

interface AttachmentRow extends Record<string, unknown> {
  sha256: string;
  mime_type: string;
  byte_length: number;
  width?: number | null;
  height?: number | null;
}

function optionalDimension(value: number | null | undefined): number | null {
  return value === null || value === undefined ? null : Number(value);
}

export function listAttachmentInventory(): AttachmentDescriptor[] {
  const rows = openDatabaseClient().query<AttachmentRow>(
    `SELECT sha256, mime_type, byte_length, width, height
     FROM ${TABLE_NAMES.attachment}
     ORDER BY sha256 ASC`,
  );
  return rows.map(row => ({
    sha256: String(row.sha256),
    mimeType: String(row.mime_type),
    byteLength: Number(row.byte_length),
    width: optionalDimension(row.width),
    height: optionalDimension(row.height),
  }));
}

export function hasAttachment(sha256: string): boolean {
  const rows = openDatabaseClient().query<AttachmentRow>(
    `SELECT sha256 FROM ${TABLE_NAMES.attachment} WHERE sha256 = ?`,
    [sha256],
  );
  return rows[0] !== undefined;
}

export function registerAttachmentRecord(
  descriptor: AttachmentDescriptor,
  relativePath: string,
): void {
  openDatabaseClient().execute(
    `INSERT OR IGNORE INTO ${TABLE_NAMES.attachment}
      (sha256, relative_path, mime_type, width, height, source_type, byte_length, created_at)
     VALUES (?, ?, ?, ?, ?, 'synchronization', ?, ?)`,
    [
      descriptor.sha256,
      relativePath,
      descriptor.mimeType,
      descriptor.width ?? null,
      descriptor.height ?? null,
      descriptor.byteLength,
      Date.now(),
    ],
  );
}

export async function readAttachmentPayload(
  sha256: string,
): Promise<AttachmentPayload | null> {
  const rows = openDatabaseClient().query<AttachmentRow>(
    `SELECT sha256, mime_type, byte_length, width, height
     FROM ${TABLE_NAMES.attachment}
     WHERE sha256 = ?`,
    [sha256],
  );
  const row = rows[0];
  if (row === undefined) {
    return null;
  }
  const relativePath = buildAttachmentRelativePath(
    String(row.sha256),
    String(row.mime_type),
  );
  try {
    const base64Data = await readAttachmentBase64(relativePath);
    return {
      sha256: String(row.sha256),
      mimeType: String(row.mime_type),
      byteLength: Number(row.byte_length),
      width: optionalDimension(row.width),
      height: optionalDimension(row.height),
      base64Data,
    };
  } catch {
    return null;
  }
}

function computeSha256OfBase64(base64Data: string): string {
  const hash = createHash('sha256');
  hash.update(base64Data, 'base64');
  return hash.digest('hex');
}

/** 附件内容寻址且不可覆盖：哈希不匹配的载荷直接拒绝。 */
export async function writeAttachmentPayload(
  payload: AttachmentPayload,
): Promise<boolean> {
  if (!/^[0-9a-f]{64}$/i.test(payload.sha256)) {
    return false;
  }
  if (computeSha256OfBase64(payload.base64Data) !== payload.sha256.toLowerCase()) {
    return false;
  }
  const relativePath = await writeAttachment(
    payload.sha256,
    payload.mimeType,
    payload.base64Data,
  );
  registerAttachmentRecord(
    {
      sha256: payload.sha256,
      mimeType: payload.mimeType,
      byteLength: payload.byteLength,
      width: payload.width ?? null,
      height: payload.height ?? null,
    },
    relativePath,
  );
  return true;
}

export function findMissingAttachments(
  local: readonly AttachmentDescriptor[],
  remote: readonly AttachmentDescriptor[],
): AttachmentDescriptor[] {
  const localHashes = new Set(local.map(entry => entry.sha256));
  return remote.filter(entry => !localHashes.has(entry.sha256));
}
