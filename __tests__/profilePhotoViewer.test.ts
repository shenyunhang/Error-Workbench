/// <reference types="node" />
/* 点有照片的头像放大：查看目标纯函数、四处接线与文档预览同步。 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

jest.mock('../src/feature/dimensions/profilePhoto', () => ({
  resolveProfilePhotoAttachmentPath: jest.fn(),
}));

import { resolveProfilePhotoAttachmentPath } from '../src/feature/dimensions/profilePhoto';
import { buildProfilePhotoViewerTarget } from '../src/app/ProfilePhotoViewer';

const REPOSITORY_ROOT = join(__dirname, '..');
function readSource(relativePath: string): string {
  return readFileSync(join(REPOSITORY_ROOT, relativePath), 'utf8');
}

const viewerSource = readSource('src/app/ProfilePhotoViewer.tsx');
const photoSource = readSource('src/feature/dimensions/profilePhoto.ts');
const appSource = readSource('src/app/App.tsx');
const summarySource = readSource('src/app/DimensionSummaryBar.tsx');
const drawerSource = readSource('src/app/DimensionDrawer.tsx');
const listSource = readSource('src/app/screens/DimensionManagementScreen.tsx');
const editorSource = readSource(
  'src/app/screens/DimensionProfileEditorScreen.tsx',
);
const imageViewerSource = readSource('src/app/screens/ImageViewerScreen.tsx');
const navigationSource = readSource('src/app/navigationStack.ts');
const readmeSource = readSource('README.md');
const designSource = readSource('docs/architecture-design.md');
const previewSource = readSource('docs/ui-preview.html');

const mockAttachmentPath = resolveProfilePhotoAttachmentPath as jest.Mock;

describe('查看目标只吃已登记的附件相对路径', () => {
  beforeEach(() => {
    mockAttachmentPath.mockReset();
  });

  test('摘要非法、清单缺行或附件未落地时返回 null', () => {
    mockAttachmentPath.mockReturnValue(null);
    expect(buildProfilePhotoViewerTarget(null, '小禾')).toBeNull();
    expect(buildProfilePhotoViewerTarget('not-a-hash', '小禾')).toBeNull();
    expect(mockAttachmentPath).toHaveBeenCalledTimes(2);
  });

  test('有相对路径时构造不带题界的 ImageViewerTarget', () => {
    const relativePath = 'aa/' + 'a'.repeat(64) + '.jpg';
    mockAttachmentPath.mockReturnValue(relativePath);
    expect(buildProfilePhotoViewerTarget('a'.repeat(64), '小禾')).toEqual({
      relativePath,
      boundingBox: null,
      title: '小禾',
    });
  });

  test('纯函数与包装组件都在共享文件里，无照片时不包可点层', () => {
    expect(viewerSource).toContain('export function buildProfilePhotoViewerTarget(');
    expect(viewerSource).toContain('export function ProfilePhotoPressable(');
    expect(viewerSource).toContain('{ relativePath, boundingBox: null, title }');
    expect(viewerSource).toContain('if (target === null) {');
    expect(viewerSource).toContain('accessibilityRole="button"');
    expect(viewerSource).toContain('放大${title}的档案照片');
    expect(viewerSource).toContain('onPress={() => onOpenImageViewer(target)}');
  });
});

describe('相对路径与展示路径同源', () => {
  test('抽出 resolveProfilePhotoAttachmentPath，file:// 路径复用它', () => {
    expect(photoSource).toContain(
      'export function resolveProfilePhotoAttachmentPath(',
    );
    expect(photoSource).toContain(
      'SELECT mime_type FROM ${TABLE_NAMES.attachment} WHERE sha256 = ?',
    );
    expect(photoSource).toContain(
      'const relativePath = buildAttachmentRelativePath(sha256, mimeType);',
    );
    expect(photoSource).toContain('resolvedPathCache.set(sha256, relativePath);');
    expect(photoSource).toContain('export function resetProfilePhotoPathCache()');
    const uriFunction = photoSource
      .split('export function resolveProfilePhotoUri(')[1]
      .split('}')[0];
    expect(uriFunction).toContain(
      'resolveProfilePhotoAttachmentPath(photoSha256)',
    );
    expect(uriFunction).toContain('resolveAttachmentAbsolutePath(relativePath)');
  });

  test('复用原图查看器：无题界时不渲染橙框与题界按钮', () => {
    expect(navigationSource).toContain(
      "{ kind: 'image-viewer'; target: ImageViewerTarget }",
    );
    expect(imageViewerSource).toContain(
      "file://${resolveAttachmentAbsolutePath(target.relativePath)}",
    );
    expect(imageViewerSource).toContain('showBoundingBox && boundingBox !== null');
    expect(imageViewerSource).toContain('{boundingBox !== null ? (');
    expect(imageViewerSource).toContain('◎ 只看本题');
    expect(appSource).toContain(
      "openRoute(current, { kind: 'image-viewer', target })",
    );
  });
});

describe('四处头像入口与 App 传参', () => {
  test('四个组件都用 ProfilePhotoPressable 且各自传档案名', () => {
    for (const source of [summarySource, drawerSource, listSource, editorSource]) {
      expect(source).toContain('<ProfilePhotoPressable');
      expect(source).toContain('onOpenImageViewer={onOpenImageViewer}');
    }
    expect(summarySource).toContain('photoSha256={student?.photoSha256}');
    expect(summarySource).toContain('title={studentLabel}');
    expect(drawerSource).toContain('photoSha256={choice.photoSha256}');
    expect(drawerSource).toContain('title={choice.label}');
    // 两个 DrawerChoiceRow + 行内 ProfilePhotoPressable 各传一次。
    expect(drawerSource.match(/onOpenImageViewer={onOpenImageViewer}/g)).toHaveLength(3);
    expect(listSource).toContain('photoSha256={profile.photoSha256}');
    expect(listSource).toContain('title={profile.name}');
    expect(listSource.match(/onOpenImageViewer={onOpenImageViewer}/g)).toHaveLength(3);
  });

  test('App 给摘要条、抽屉、列表页与编辑页传同一个 handler', () => {
    // 原有题目详情等两处入口 + 本次新增四处头像入口。
    expect(
      appSource.match(/onOpenImageViewer={handleOpenImageViewer}/g),
    ).toHaveLength(6);
    expect(appSource).toContain(
      'const handleOpenImageViewer = useCallback((target: ImageViewerTarget) => {',
    );
  });

  test('编辑页未保存的照片与 emoji 头像不响应', () => {
    expect(editorSource).toContain(
      'photoSha256={pendingPhoto === null ? form.photoSha256 : null}',
    );
    expect(editorSource).toContain("title={form.name.trim() || '档案照片'}");
    expect(editorSource).toContain('pendingPhoto !== null');
    // 包装组件只在 target 非空时渲染 TouchableOpacity。
    expect(viewerSource).toContain('return <>{children}</>;');
    expect(viewerSource).not.toContain('resizeMode="cover"');
  });
});

describe('文档与静态预览同步', () => {
  test('README 与架构文档写明复用查看器与未保存照片边界', () => {
    expect(readmeSource).toContain('头像放大查看');
    expect(readmeSource).toContain('ProfilePhotoViewer.tsx');
    expect(readmeSource).toContain('未保存的 `data:` 照片不进查看器');
    expect(readmeSource).toContain('内层按钮独占');
    expect(designSource).toContain('**头像放大查看**');
    expect(designSource).toContain('buildProfilePhotoViewerTarget(');
    expect(designSource).toContain('| P1 | 头像放大查看 |');
    expect(designSource).toContain('第十三屏原图查看示意');
  });

  test('预览的档案、抽屉、编辑页与原图查看屏都补上放大示意', () => {
    function section(startLabel: string, endLabel: string): string {
      return (previewSource.split(`<p class="phone-label">${startLabel}`)[1] ?? '')
        .split(`<p class="phone-label">${endLabel}`)[0];
    }
    expect(section('05 / 学科与学生档案', '06 /')).toContain('点有照片的头像可全屏放大');
    expect(section('08 / 学科与学生抽屉', '09 /')).toContain('点有照片的头像可全屏放大');
    expect(section('09 / 档案编辑页', '10 /')).toContain('刚选但没保存的照片不放大');
    expect(section('13 / 原图查看 · 空白题图', '14 /')).toContain('档案照片复用同一查看器');
    expect(previewSource.match(/<div\b/g)).toHaveLength(
      (previewSource.match(/<\/div>/g) ?? []).length,
    );
    expect(previewSource.match(/<span\b/g)).toHaveLength(
      (previewSource.match(/<\/span>/g) ?? []).length,
    );
  });
});
