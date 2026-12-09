/**
 * 档案照片的全屏放大入口。
 *
 * 复用错题原图那套 image-viewer 路由与 ImageViewerScreen：target 只给
 * relativePath，boundingBox 传 null，查看器因此不渲染橙框与「只看本题」按钮，
 * 双指缩放、拖动、双击复位与返回键关闭都照常可用。头像外观由调用方自己渲染，
 * 这里只负责「有已保存照片才可点」这一层包装，四种尺寸/圆角不用各写一份点击逻辑。
 */
import React from 'react';
import { TouchableOpacity } from 'react-native';
import { resolveProfilePhotoAttachmentPath } from '../feature/dimensions/profilePhoto';
import type { ImageViewerTarget } from './navigationStack';

/** 摘要非法、附件未落地或清单缺行时返回 null，调用方保持不可点。 */
export function buildProfilePhotoViewerTarget(
  photoSha256: string | null | undefined,
  title: string,
): ImageViewerTarget | null {
  const relativePath = resolveProfilePhotoAttachmentPath(photoSha256);
  return relativePath === null
    ? null
    : { relativePath, boundingBox: null, title };
}

export function ProfilePhotoPressable({
  photoSha256,
  title,
  onOpenImageViewer,
  children,
}: {
  photoSha256: string | null | undefined;
  title: string;
  onOpenImageViewer: (target: ImageViewerTarget) => void;
  children: React.ReactNode;
}): React.ReactElement {
  const target = buildProfilePhotoViewerTarget(photoSha256, title);
  if (target === null) {
    return <>{children}</>;
  }
  return (
    <TouchableOpacity
      onPress={() => onOpenImageViewer(target)}
      activeOpacity={0.8}
      accessibilityRole="button"
      accessibilityLabel={`放大${title}的档案照片`}>
      {children}
    </TouchableOpacity>
  );
}
