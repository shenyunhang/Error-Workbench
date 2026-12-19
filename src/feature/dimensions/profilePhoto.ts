/**
 * 学生头像 / 学科照片的取图、落盘与展示路径。
 *
 * 复用错题原图那套内容寻址附件：文件写进 attachments/<sha256 前两位>/<sha256>.<ext>，
 * 并登记进 attachment 表。登记之后它自动进入 listAttachmentInventory()，因此
 * 局域网同步与 .ewbbackup 备份会把照片一起带走；档案表只存 photo_sha256 摘要，
 * 同步协议与附件载荷格式都不需要改。
 */
import { launchCamera, launchImageLibrary } from 'react-native-image-picker';
import { createHash } from 'react-native-quick-crypto';
import {
  buildAttachmentRelativePath,
  resolveAttachmentAbsolutePath,
  writeAttachment,
} from '../../data/attachment_store';
import { openDatabaseClient } from '../../data/database/client';
import { TABLE_NAMES } from '../../data/database/schema';
import { buildPermissionGuidance } from '../../platform/permissions';
import { normalizeProfilePhotoSha256 } from './dimensionAppearance';
import {
  PROFILE_PHOTO_MAXIMUM_EDGE,
  PROFILE_PHOTO_QUALITY,
  PROFILE_PHOTO_SOURCE_TYPE,
} from './dimensionConstants';

export type ProfilePhotoSource = 'camera' | 'library';

export interface PickedProfilePhoto {
  base64Data: string;
  mimeType: string;
  byteLength: number;
  sha256: string;
  width: number | null;
  height: number | null;
}

const PICKER_OPTIONS = {
  mediaType: 'photo' as const,
  quality: PROFILE_PHOTO_QUALITY,
  includeBase64: true,
  maxWidth: PROFILE_PHOTO_MAXIMUM_EDGE,
  maxHeight: PROFILE_PHOTO_MAXIMUM_EDGE,
};

/**
 * 顶栏、抽屉、档案列表在 render 期间都要解析头像 URI。附件清单是内容寻址且
 * 不可覆盖的，成功解析过的摘要可以常驻内存缓存，避免每次重渲染都跑一遍
 * 同步 SQLite 查询。只缓存成功的相对路径：清单暂时缺行（照片还没同步过来）
 * 时不缓存 null，落地后下一次读取就能自动恢复。
 */
const resolvedPathCache = new Map<string, string>();

/** 仅供换库 / 单元测试重置。 */
export function resetProfilePhotoPathCache(): void {
  resolvedPathCache.clear();
}

interface AttachmentMimeRow extends Record<string, unknown> {
  mime_type: string;
}

/** 取消取图返回 null；权限不足与其它失败抛中文 Error，交给编辑页提示。 */
export async function pickProfilePhoto(
  source: ProfilePhotoSource,
): Promise<PickedProfilePhoto | null> {
  const response =
    source === 'camera'
      ? await launchCamera(PICKER_OPTIONS)
      : await launchImageLibrary(PICKER_OPTIONS);

  if (response.didCancel) {
    return null;
  }
  if (response.errorCode === 'permission') {
    throw new Error(buildPermissionGuidance('camera'));
  }
  if (response.errorCode !== undefined) {
    throw new Error(response.errorMessage ?? '取图失败');
  }
  const asset = response.assets?.[0];
  if (asset?.base64 === undefined || asset.base64.length === 0) {
    throw new Error('没有拿到图片数据');
  }
  const hash = createHash('sha256');
  hash.update(asset.base64, 'base64');
  return {
    base64Data: asset.base64,
    mimeType: asset.type ?? 'image/jpeg',
    byteLength: asset.fileSize ?? 0,
    sha256: hash.digest('hex'),
    width: typeof asset.width === 'number' ? asset.width : null,
    height: typeof asset.height === 'number' ? asset.height : null,
  };
}

/**
 * 把照片写进附件目录并登记清单，返回写进 photo_sha256 的摘要。
 * 内容寻址且不可覆盖：同一张图重复选只会命中已有文件，不产生第二条清单。
 */
export async function persistProfilePhoto(
  photo: PickedProfilePhoto,
): Promise<string> {
  const sha256 = normalizeProfilePhotoSha256(photo.sha256);
  if (sha256 === null) {
    throw new Error('照片摘要不合法');
  }
  const relativePath = await writeAttachment(
    sha256,
    photo.mimeType,
    photo.base64Data,
  );
  openDatabaseClient().execute(
    `INSERT OR IGNORE INTO ${TABLE_NAMES.attachment}
      (sha256, relative_path, mime_type, width, height, source_type, byte_length, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      sha256,
      relativePath,
      photo.mimeType,
      photo.width,
      photo.height,
      PROFILE_PHOTO_SOURCE_TYPE,
      photo.byteLength,
      Date.now(),
    ],
  );
  return sha256;
}

/**
 * 按 photo_sha256 查附件清单拿 mime_type，拼出附件目录内的相对路径。
 * 小头像的 file:// URI 与全屏查看器的 ImageViewerTarget 都从这一份结果派生，
 * 避免两处各查一次 SQL 或对扩展名口径分叉。摘要非法、附件还没同步落地或
 * 清单缺行时返回 null，由外观层回退到 emoji。
 */
export function resolveProfilePhotoAttachmentPath(
  photoSha256: string | null | undefined,
): string | null {
  const sha256 = normalizeProfilePhotoSha256(photoSha256);
  if (sha256 === null) {
    return null;
  }
  const cached = resolvedPathCache.get(sha256);
  if (cached !== undefined) {
    return cached;
  }
  const rows = openDatabaseClient().query<AttachmentMimeRow>(
    `SELECT mime_type FROM ${TABLE_NAMES.attachment} WHERE sha256 = ?`,
    [sha256],
  );
  const mimeType = rows[0]?.mime_type;
  if (typeof mimeType !== 'string' || mimeType.length === 0) {
    return null;
  }
  const relativePath = buildAttachmentRelativePath(sha256, mimeType);
  resolvedPathCache.set(sha256, relativePath);
  return relativePath;
}

/** 展示层用的 file:// 路径；为空时外观层回退到 emoji。 */
export function resolveProfilePhotoUri(
  photoSha256: string | null | undefined,
): string | null {
  const relativePath = resolveProfilePhotoAttachmentPath(photoSha256);
  return relativePath === null
    ? null
    : `file://${resolveAttachmentAbsolutePath(relativePath)}`;
}
