import { NativeModules, Platform } from 'react-native';
import type { NormalizedBoundingBox } from '../feature/artificial_intelligence/types';

interface ImageCropNativeModule {
  cropToJpeg(
    sourcePath: string,
    x: number,
    y: number,
    width: number,
    height: number,
    maxLongSide: number,
    destinationPath: string,
  ): Promise<{ width: number; height: number }>;
}

const imageCrop = NativeModules.ImageCrop as ImageCropNativeModule | undefined;

export function isImageCropAvailable(): boolean {
  return Platform.OS === 'android' && imageCrop !== undefined;
}

/** 按归一化区域裁剪并缩放成 JPEG；路径均为不带 file:// 前缀的绝对路径。 */
export async function cropImageToJpeg(
  sourcePath: string,
  region: NormalizedBoundingBox,
  maxLongSide: number,
  destinationPath: string,
): Promise<{ width: number; height: number }> {
  if (imageCrop === undefined) {
    throw new Error('当前设备不支持题图裁剪');
  }
  return imageCrop.cropToJpeg(
    sourcePath,
    region.x,
    region.y,
    region.width,
    region.height,
    maxLongSide,
    destinationPath,
  );
}
