import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Image,
  PanResponder,
  StatusBar,
  Text,
  TouchableOpacity,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from 'react-native';
import { resolveAttachmentAbsolutePath } from '../../data/attachment_store';
import { parseNormalizedBoundingBox } from '../../feature/capture/boundingBox';
import {
  DOUBLE_TAP_WINDOW_MS,
  IDENTITY_TRANSFORM,
  clampTranslation,
  computeContainedScale,
  computeContainedSize,
  distanceBetween,
  focusOnBoundingBox,
  midpointBetween,
  toggleDoubleTapZoom,
  zoomAroundFocalPoint,
  type Point,
  type Size,
  type ZoomTransform,
} from '../../feature/image_viewer/zoomGeometry';
import type { ImageViewerTarget } from '../navigationStack';
import { CircularBackButton } from '../components';
import { applicationStyles } from '../styles';

interface ImageViewerScreenProps {
  target: ImageViewerTarget;
  backLabel: string;
  onBack: () => void;
}

interface GestureStart {
  transform: ZoomTransform;
  /** 双指开始时的指间距与中点；单指拖动时为 null。 */
  pinchDistance: number | null;
  pinchMidpoint: Point | null;
  touchPoint: Point;
}

function touchesOf(event: GestureResponderEvent): Point[] {
  return event.nativeEvent.touches.map(touch => ({
    x: touch.locationX,
    y: touch.locationY,
  }));
}

/**
 * 全屏原图查看器：双指缩放（以捏合中点为不动点）、单指拖动、双击放大/复位，
 * 「只看本题」把题界框放大到视口中央；详情页带 focusProblemOnOpen 时打开即聚焦。
 * 图片按原图像素尺寸解码、内层 transform 等比缩到 contain 尺寸，避免 Android
 * 按显示尺寸降采样后放大本题糊成一片。整个页面在导航栈里，返回键直接关闭。
 * 只用 RN 自带的 PanResponder + Animated，不引入手势库。
 */
export default function ImageViewerScreen({
  target,
  backLabel,
  onBack,
}: ImageViewerScreenProps) {
  const [viewport, setViewport] = useState<Size>({ width: 0, height: 0 });
  const [imageSize, setImageSize] = useState<Size | null>(null);
  const [imageLoadFailed, setImageLoadFailed] = useState(false);
  const [showBoundingBox, setShowBoundingBox] = useState(true);
  const [scaleLabel, setScaleLabel] = useState('100%');

  const imageUri = `file://${resolveAttachmentAbsolutePath(target.relativePath)}`;
  const boundingBox = useMemo(
    () => parseNormalizedBoundingBox(target.boundingBox),
    [target.boundingBox],
  );
  const contained = useMemo(
    () => computeContainedSize(viewport, imageSize),
    [viewport, imageSize],
  );
  const decodeScale = useMemo(
    () => computeContainedScale(viewport, imageSize),
    [viewport, imageSize],
  );

  const scale = useRef(new Animated.Value(1)).current;
  const translateX = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(0)).current;
  const transformRef = useRef<ZoomTransform>(IDENTITY_TRANSFORM);
  const gestureStartRef = useRef<GestureStart | null>(null);
  const lastTapRef = useRef<{ at: number; point: Point } | null>(null);
  const movedRef = useRef(false);
  const geometryRef = useRef({ viewport, contained });
  geometryRef.current = { viewport, contained };

  useEffect(() => {
    let isMounted = true;
    Image.getSize(
      imageUri,
      (width, height) => {
        if (isMounted) {
          setImageSize({ width, height });
          setImageLoadFailed(false);
        }
      },
      () => {
        if (isMounted) {
          setImageSize(null);
          setImageLoadFailed(true);
        }
      },
    );
    return () => {
      isMounted = false;
    };
  }, [imageUri]);

  const applyTransform = useCallback(
    (next: ZoomTransform, animated: boolean) => {
      transformRef.current = next;
      setScaleLabel(`${Math.round(next.scale * 100)}%`);
      if (animated) {
        Animated.parallel([
          Animated.spring(scale, { toValue: next.scale, useNativeDriver: true, friction: 8 }),
          Animated.spring(translateX, { toValue: next.translateX, useNativeDriver: true, friction: 8 }),
          Animated.spring(translateY, { toValue: next.translateY, useNativeDriver: true, friction: 8 }),
        ]).start();
        return;
      }
      scale.setValue(next.scale);
      translateX.setValue(next.translateX);
      translateY.setValue(next.translateY);
    },
    [scale, translateX, translateY],
  );

  const beginGesture = useCallback((event: GestureResponderEvent) => {
    const touches = touchesOf(event);
    const first = touches[0] ?? { x: 0, y: 0 };
    gestureStartRef.current = {
      transform: transformRef.current,
      pinchDistance: touches.length >= 2 ? distanceBetween(touches[0], touches[1]) : null,
      pinchMidpoint: touches.length >= 2 ? midpointBetween(touches[0], touches[1]) : null,
      touchPoint: first,
    };
  }, []);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: event => {
          movedRef.current = false;
          beginGesture(event);
        },
        onPanResponderMove: (event, gesture) => {
          const start = gestureStartRef.current;
          if (start === null) {
            return;
          }
          const { viewport: currentViewport, contained: currentContained } =
            geometryRef.current;
          const touches = touchesOf(event);
          // 单指 ↔ 双指切换时以当前状态为新起点，避免画面跳动。
          if ((touches.length >= 2) !== (start.pinchDistance !== null)) {
            beginGesture(event);
            return;
          }
          if (Math.abs(gesture.dx) > 4 || Math.abs(gesture.dy) > 4 || touches.length >= 2) {
            movedRef.current = true;
          }
          if (touches.length >= 2 && start.pinchDistance !== null && start.pinchMidpoint !== null) {
            const distance = distanceBetween(touches[0], touches[1]);
            const midpoint = midpointBetween(touches[0], touches[1]);
            const zoomed = zoomAroundFocalPoint(
              start.transform,
              start.transform.scale * (distance / Math.max(1, start.pinchDistance)),
              start.pinchMidpoint,
              currentViewport,
            );
            applyTransform(
              clampTranslation(
                {
                  ...zoomed,
                  translateX: zoomed.translateX + (midpoint.x - start.pinchMidpoint.x),
                  translateY: zoomed.translateY + (midpoint.y - start.pinchMidpoint.y),
                },
                currentViewport,
                currentContained,
              ),
              false,
            );
            return;
          }
          applyTransform(
            clampTranslation(
              {
                scale: start.transform.scale,
                translateX: start.transform.translateX + gesture.dx,
                translateY: start.transform.translateY + gesture.dy,
              },
              currentViewport,
              currentContained,
            ),
            false,
          );
        },
        onPanResponderRelease: () => {
          const start = gestureStartRef.current;
          gestureStartRef.current = null;
          if (movedRef.current || start === null) {
            return;
          }
          const now = Date.now();
          const lastTap = lastTapRef.current;
          if (lastTap !== null && now - lastTap.at <= DOUBLE_TAP_WINDOW_MS) {
            lastTapRef.current = null;
            const { viewport: currentViewport, contained: currentContained } =
              geometryRef.current;
            applyTransform(
              toggleDoubleTapZoom(
                transformRef.current,
                start.touchPoint,
                currentViewport,
                currentContained,
              ),
              true,
            );
            return;
          }
          lastTapRef.current = { at: now, point: start.touchPoint };
        },
      }),
    [applyTransform, beginGesture],
  );

  const handleLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setViewport({ width, height });
  }, []);

  const handleReset = useCallback(() => {
    applyTransform(IDENTITY_TRANSFORM, true);
  }, [applyTransform]);

  const handleFocusProblem = useCallback(() => {
    if (boundingBox === null) {
      return;
    }
    applyTransform(focusOnBoundingBox(boundingBox, viewport, contained), true);
  }, [applyTransform, boundingBox, contained, viewport]);

  // 详情页的「点击放大」带 focusProblemOnOpen：视口与原图尺寸都就绪后直接
  // 把本题放到视口中央，不用再点一次「只看本题」。只在打开时做一次。
  const autoFocusedRef = useRef(false);
  useEffect(() => {
    if (
      !target.focusProblemOnOpen ||
      autoFocusedRef.current ||
      boundingBox === null ||
      imageSize === null ||
      viewport.width <= 0 ||
      contained.width <= 0
    ) {
      return;
    }
    autoFocusedRef.current = true;
    applyTransform(focusOnBoundingBox(boundingBox, viewport, contained), false);
  }, [
    applyTransform,
    boundingBox,
    contained,
    imageSize,
    target.focusProblemOnOpen,
    viewport,
  ]);

  return (
    <View style={applicationStyles.imageViewerRoot}>
      <StatusBar barStyle="light-content" />
      <View style={applicationStyles.imageViewerToolbar}>
        <CircularBackButton
          label={backLabel}
          onPress={onBack}
          tone="light"
        />
        <Text style={applicationStyles.imageViewerTitle} numberOfLines={1}>
          {target.title}
        </Text>
        <Text style={applicationStyles.imageViewerScale}>{scaleLabel}</Text>
      </View>

      <View
        style={applicationStyles.imageViewerStage}
        onLayout={handleLayout}
        {...panResponder.panHandlers}>
        <Animated.View
          pointerEvents="none"
          style={{
            width: contained.width,
            height: contained.height,
            transform: [{ translateX }, { translateY }, { scale }],
          }}>
          <Image
            source={{ uri: imageUri }}
            style={
              imageSize === null
                ? applicationStyles.imageViewerImage
                : [
                    applicationStyles.imageViewerImage,
                    applicationStyles.imageViewerDecodedImage,
                    {
                      width: imageSize.width,
                      height: imageSize.height,
                      left: (contained.width - imageSize.width) / 2,
                      top: (contained.height - imageSize.height) / 2,
                      transform: [{ scale: decodeScale }],
                    },
                  ]
            }
            resizeMode="stretch"
          />
          {showBoundingBox && boundingBox !== null ? (
            <View
              style={[
                applicationStyles.boundingBox,
                {
                  left: `${boundingBox.x * 100}%`,
                  top: `${boundingBox.y * 100}%`,
                  width: `${boundingBox.width * 100}%`,
                  height: `${boundingBox.height * 100}%`,
                },
              ]}
            />
          ) : null}
        </Animated.View>
      </View>

      <View style={applicationStyles.imageViewerFooter}>
        {boundingBox !== null ? (
          <>
            <TouchableOpacity
              style={applicationStyles.imageViewerFooterButton}
              onPress={handleFocusProblem}>
              <Text style={applicationStyles.imageViewerToolbarText}>◎ 只看本题</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={applicationStyles.imageViewerFooterButton}
              onPress={() => setShowBoundingBox(current => !current)}>
              <Text style={applicationStyles.imageViewerToolbarText}>
                {showBoundingBox ? '▢ 隐藏题界' : '▣ 显示题界'}
              </Text>
            </TouchableOpacity>
          </>
        ) : null}
        <TouchableOpacity
          style={applicationStyles.imageViewerFooterButton}
          onPress={handleReset}>
          <Text style={applicationStyles.imageViewerToolbarText}>↺ 复位</Text>
        </TouchableOpacity>
      </View>
      {imageLoadFailed ? (
        <Text style={applicationStyles.imageViewerWarningHint}>
          原图文件不在本机，可能还没从其它设备同步过来。同步完成后重新打开即可查看。
        </Text>
      ) : null}
      <Text style={applicationStyles.imageViewerHint}>双指缩放 · 拖动查看 · 双击放大或复位 · 复位可看整页</Text>
    </View>
  );
}
