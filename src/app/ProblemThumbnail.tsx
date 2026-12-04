import React, { useEffect, useState } from 'react';
import { Image, Text, TouchableOpacity, View } from 'react-native';
import { resolveAttachmentAbsolutePath } from '../data/attachment_store';
import { parseNormalizedBoundingBox } from '../feature/capture/boundingBox';
import { computeThumbnailLayout } from '../feature/image_viewer/thumbnailCrop';
import { usePalette } from './components';
import { applicationStyles } from './styles';

type ImageSize = { width: number; height: number };

// 列表滚动时同一张照片会反复出现，原图尺寸只读一次。失败记为 null，不再重试。
const imageSizeCache = new Map<string, ImageSize | null>();
const pendingSizeRequests = new Map<string, Promise<ImageSize | null>>();

export function readCachedImageSize(uri: string): Promise<ImageSize | null> {
  if (imageSizeCache.has(uri)) {
    return Promise.resolve(imageSizeCache.get(uri) ?? null);
  }
  const pending = pendingSizeRequests.get(uri);
  if (pending !== undefined) {
    return pending;
  }
  const request = new Promise<ImageSize | null>(resolve => {
    Image.getSize(
      uri,
      (width, height) => resolve({ width, height }),
      () => resolve(null),
    );
  }).then(size => {
    imageSizeCache.set(uri, size);
    pendingSizeRequests.delete(uri);
    return size;
  });
  pendingSizeRequests.set(uri, request);
  return request;
}

interface ProblemThumbnailProps {
  relativePath: string | null | undefined;
  boundingBox: string | null | undefined;
  isDarkMode: boolean;
  width?: number;
  height?: number;
  /** 传入时缩略图可点击（例如打开原图查看器）。 */
  onPress?: () => void;
  placeholder?: string;
}

/** 按题界裁切的题目缩略图：只显示本题区域，没有原图时显示占位符。 */
export function ProblemThumbnail({
  relativePath,
  boundingBox,
  isDarkMode,
  width = 72,
  height = 72,
  onPress,
  placeholder = '✎',
}: ProblemThumbnailProps) {
  const palette = usePalette(isDarkMode);
  const uri =
    relativePath === null ||
    relativePath === undefined ||
    relativePath.length === 0
      ? null
      : `file://${resolveAttachmentAbsolutePath(relativePath)}`;
  const [size, setSize] = useState<ImageSize | null>(() =>
    uri === null ? null : imageSizeCache.get(uri) ?? null,
  );
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let isActive = true;
    setFailed(false);
    if (uri === null) {
      setSize(null);
      return undefined;
    }
    readCachedImageSize(uri).then(result => {
      if (!isActive) {
        return;
      }
      if (result === null) {
        setFailed(true);
      }
      setSize(result);
    });
    return () => {
      isActive = false;
    };
  }, [uri]);

  if (uri === null || failed) {
    return (
      <View
        style={[
          applicationStyles.thumbnailPlaceholder,
          { width, height, backgroundColor: palette.surfaceAlt },
        ]}
      >
        <Text
          style={[
            applicationStyles.thumbnailPlaceholderText,
            { color: palette.mutedText },
          ]}
        >
          {placeholder}
        </Text>
      </View>
    );
  }

  const layout =
    size === null
      ? null
      : computeThumbnailLayout(
          size,
          parseNormalizedBoundingBox(boundingBox),
          width,
          height,
        );
  const frame = (
    <View
      style={[
        applicationStyles.thumbnailFrame,
        { width, height, backgroundColor: palette.surfaceAlt },
      ]}
    >
      {layout === null ? null : (
        <Image
          source={{ uri }}
          resizeMode="stretch"
          style={[
            applicationStyles.thumbnailImage,
            {
              width: layout.width,
              height: layout.height,
              left: layout.left,
              top: layout.top,
            },
          ]}
        />
      )}
    </View>
  );
  if (onPress === undefined) {
    return frame;
  }
  return (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.85}
      accessibilityLabel="查看原图"
    >
      {frame}
    </TouchableOpacity>
  );
}
