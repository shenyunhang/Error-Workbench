/// <reference types="node" />
/* 学生头像 / 学科照片：内容寻址、同步字段与四处展示的回归。 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildStudentDrawerChoices,
  buildSubjectDrawerChoices,
  normalizeProfilePhotoSha256,
} from '../src/feature/dimensions/dimensionAppearance';

const REPOSITORY_ROOT = join(__dirname, '..');
function readSource(relativePath: string): string {
  return readFileSync(join(REPOSITORY_ROOT, relativePath), 'utf8');
}

const schemaSource = readSource('src/data/database/schema.ts');
const entitiesSource = readSource(
  'src/feature/synchronization/entityDefinitions.ts',
);
const archiveSource = readSource('src/feature/backup/archiveFormat.ts');
const repositorySource = readSource(
  'src/feature/dimensions/dimensionRepository.ts',
);
const photoSource = readSource('src/feature/dimensions/profilePhoto.ts');
const constantsSource = readSource(
  'src/feature/dimensions/dimensionConstants.ts',
);
const editorSource = readSource(
  'src/app/screens/DimensionProfileEditorScreen.tsx',
);
const listSource = readSource('src/app/screens/DimensionManagementScreen.tsx');
const sharedFormSource = readSource('src/app/screens/dimensionProfileForm.tsx');
const drawerSource = readSource('src/app/DimensionDrawer.tsx');
const summarySource = readSource('src/app/DimensionSummaryBar.tsx');
const previewSource = readSource('docs/ui-preview.html');
const readmeSource = readSource('README.md');
const architectureSource = readSource('docs/architecture-design.md');

const VALID_SHA256 = 'a'.repeat(64);

describe('照片摘要的收敛与抽屉选项', () => {
  test('只接受 64 位十六进制，统一成小写；脏值按没有照片处理', () => {
    expect(normalizeProfilePhotoSha256(VALID_SHA256)).toBe(VALID_SHA256);
    expect(normalizeProfilePhotoSha256('  ' + 'A'.repeat(64) + '  ')).toBe(
      'a'.repeat(64),
    );
    for (const invalid of [
      null,
      undefined,
      12,
      '',
      'abc',
      'z'.repeat(64),
      'a'.repeat(63),
      'a'.repeat(65),
      'attachments/aa/avatar.jpg',
    ]) {
      expect(normalizeProfilePhotoSha256(invalid)).toBeNull();
    }
  });

  test('学生选项带出照片摘要，特殊行与非法摘要一律为 null', () => {
    const choices = buildStudentDrawerChoices([
      { id: 'student-1', name: '小明', grade: null, avatarEmoji: null, avatarColor: null, photoSha256: VALID_SHA256 },
      { id: 'student-2', name: '小禾', grade: null, avatarEmoji: '🐱', avatarColor: null, photoSha256: 'not-a-hash' },
      { id: 'student-3', name: '小满', grade: null, avatarEmoji: null, avatarColor: null },
    ]);
    expect(choices).toHaveLength(4);
    expect(choices[0].photoSha256).toBeNull();
    expect(choices[1].photoSha256).toBe(VALID_SHA256);
    expect(choices[2].photoSha256).toBeNull();
    expect(choices[3].photoSha256).toBeNull();
  });

  test('学科选项也带出照片摘要，特殊行不受影响', () => {
    const choices = buildSubjectDrawerChoices([
      { id: 'subject-1', name: '数学', iconEmoji: '📐', iconColor: null, photoSha256: 'B'.repeat(64) },
      { id: 'subject-2', name: '语文', iconEmoji: null, iconColor: null },
    ]);
    expect(choices).toHaveLength(4);
    expect(choices[1].photoSha256).toBe('b'.repeat(64));
    expect(choices[2].photoSha256).toBeNull();
    expect(choices[0].isSpecial).toBe(true);
  });
});

describe('schema 9 与同步、备份接线', () => {
  test('subject 有 photo_sha256 建表列与 ALTER 迁移，schema 版本为 9', () => {
    expect(schemaSource).toContain('export const SCHEMA_VERSION = 9;');
    const subjectTable = schemaSource
      .split('CREATE TABLE IF NOT EXISTS subject')[1]
      .split('`,')[0];
    expect(subjectTable).toContain('photo_sha256 TEXT');
    expect(subjectTable).not.toContain('grade TEXT');
    expect(schemaSource).toContain(
      'ALTER TABLE subject ADD COLUMN photo_sha256 TEXT',
    );
  });

  test('student 与 subject 的同步字段都带照片摘要', () => {
    const studentFields = (entitiesSource.split('entityName: TABLE_NAMES.student')[1] ?? '')
      .split('entityName: TABLE_NAMES.subject')[0];
    const subjectFields = (entitiesSource.split('entityName: TABLE_NAMES.subject')[1] ?? '')
      .split('entityName: TABLE_NAMES.knowledgePoint')[0];
    expect(studentFields).toContain("'photo_sha256'");
    expect(subjectFields).toContain("'photo_sha256'");
  });

  test('旧归档的 subject 补齐照片列，schema 5/6/7 单独走 v8 分支', () => {
    expect(archiveSource).toContain("'photo_sha256',");
    expect(archiveSource).toContain('schemaVersion < 8 &&');
    expect(archiveSource).toContain("defaults.push(['photo_sha256', null])");
  });

  test('四个档案 CRUD 都显式传照片摘要并由归一化函数收敛', () => {
    expect(repositorySource).toContain('normalizeProfilePhotoSha256(');
    expect(
      repositorySource.match(/normalizeProfilePhotoSha256\(input\.photoSha256\)/g),
    ).toHaveLength(4);
    expect(repositorySource).toContain('photo_sha256,');
    expect(repositorySource).toContain('photoSha256: string | null;');
    expect(repositorySource).toContain('photoSha256: readNullableText(row.photo_sha256)');
  });
});

describe('取图、落盘与展示路径', () => {
  test('取图参数压到 512 长边并带 base64，取消返回 null', () => {
    expect(constantsSource).toContain('PROFILE_PHOTO_MAXIMUM_EDGE = 512');
    expect(constantsSource).toContain('PROFILE_PHOTO_QUALITY = 0.8 as const');
    expect(constantsSource).toContain("PROFILE_PHOTO_SOURCE_TYPE = 'profile-photo'");
    for (const entry of [
      'launchCamera(PICKER_OPTIONS)',
      'launchImageLibrary(PICKER_OPTIONS)',
      'if (response.didCancel)',
      'return null;',
      'maxWidth: PROFILE_PHOTO_MAXIMUM_EDGE',
      'maxHeight: PROFILE_PHOTO_MAXIMUM_EDGE',
      'includeBase64: true',
    ]) {
      expect(photoSource).toContain(entry);
    }
  });

  test('照片写进内容寻址附件并登记 attachment 清单', () => {
    for (const entry of [
      'await writeAttachment(',
      'INSERT OR IGNORE INTO ${TABLE_NAMES.attachment}',
      'PROFILE_PHOTO_SOURCE_TYPE',
      'normalizeProfilePhotoSha256(photo.sha256)',
      'return sha256;',
    ]) {
      expect(photoSource).toContain(entry);
    }
  });

  test('展示路径按 sha256 查 mime_type 再拼 file://，缺行返回 null', () => {
    for (const entry of [
      'export function resolveProfilePhotoUri(',
      'SELECT mime_type FROM ${TABLE_NAMES.attachment} WHERE sha256 = ?',
      'buildAttachmentRelativePath(sha256, mimeType)',
      'resolveAttachmentAbsolutePath(',
      'return null;',
    ]) {
      expect(photoSource).toContain(entry);
    }
  });
});

describe('四处界面与编辑操作接线', () => {
  test('编辑页有拍照、相册、移除照片，保存时才落盘', () => {
    for (const entry of [
      'label="拍照"',
      'label="从相册选"',
      'label="移除照片"',
      "handlePickPhoto('camera')",
      "handlePickPhoto('library')",
      'setPendingPhoto(photo)',
      'await persistProfilePhoto(pendingPhoto)',
      'setForm(current => ({ ...current, photoSha256: \'\' }))',
      'data:${pendingPhoto.mimeType};base64,${pendingPhoto.base64Data}',
      'photoSha256,',
    ]) {
      expect(editorSource).toContain(entry);
    }
    expect(editorSource).toContain('照片保存失败');
    expect(editorSource).toContain('取图失败');
  });

  test('共用外观圆标、列表卡片、抽屉行与顶部摘要条都按照片覆盖字形', () => {
    expect(sharedFormSource).toContain('<Image');
    expect(sharedFormSource).toContain('photoUri?: string | null');
    expect(sharedFormSource).toContain('resizeMode="cover"');
    expect(listSource).toContain('photoUri={resolveProfilePhotoUri(profile.photoSha256)}');
    expect(drawerSource).toContain('const photoUri = resolveProfilePhotoUri(choice.photoSha256)');
    expect(drawerSource).toContain('photoUri !== null ? (');
    expect(summarySource).toContain('const studentPhotoUri = resolveProfilePhotoUri(student?.photoSha256)');
    expect(summarySource).toContain('accessibilityLabel="当前学生头像"');
  });

  test('表单状态带照片摘要，取消编辑不会写附件', () => {
    expect(sharedFormSource).toContain('photoSha256: string;');
    expect(sharedFormSource).toContain("photoSha256: '',");
    expect(sharedFormSource).toContain('photoSha256: profile.photoSha256 ?? ');
  });
});

describe('静态预览与文档同步', () => {
  function previewSection(startLabel: string, endLabel: string): string {
    return (previewSource.split(startLabel)[1] ?? '').split(endLabel)[0];
  }

  test('档案划分屏与编辑页示意照片入口', () => {
    expect(previewSection('05 / 学科与学生档案', '06 /')).toContain(
      '有照片时头像直接显示照片',
    );
    const editor = previewSection('09 / 档案编辑页', '10 /');
    for (const entry of ['头像照片', '拍照', '从相册选', '移除照片', '当前预览 · 照片']) {
      expect(editor).toContain(entry);
    }
  });

  test('抽屉屏与顶栏示意照片头像，预览结构仍平衡', () => {
    const drawer = previewSection('08 / 学科与学生抽屉', '09 /');
    expect(drawer).toContain('topbar-photo avatar-photo');
    expect(drawer).toContain('drawer-avatar avatar-photo');
    expect(previewSource.match(/<div\b/g)).toHaveLength(
      (previewSource.match(/<\/div>/g) ?? []).length,
    );
    expect(previewSource.match(/<span\b/g)).toHaveLength(
      (previewSource.match(/<\/span>/g) ?? []).length,
    );
    expect(
      previewSource.match(/<div class="circular-back">‹<\/div>/g),
    ).toHaveLength(9);
  });

  test('README 与架构文档写明照片链路与 schema 8', () => {
    expect(readmeSource).toContain('profilePhoto.ts');
    expect(readmeSource).toContain('schema 8');
    expect(architectureSource).toContain('profilePhoto.ts');
    expect(architectureSource).toContain('schema 8');
  });
});
