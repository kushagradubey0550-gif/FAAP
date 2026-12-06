/**
 * Pinch-zoom / double-tap-zoom / pan-when-zoomed container for one comic page.
 *
 * Transform model: the content is translated by (tx, ty) and then scaled by `s`
 * around its centre. A content point p (relative to the centre) appears on screen
 * at  tx + s·p. To keep the point under the fingers fixed while pinching we solve
 * for tx:  tx = f − s·(f − tx0)/s0  where f is the focal point and (tx0, s0) the
 * values when the gesture started.
 *
 * Single taps are reported to the parent (overlay toggle / tap-to-turn), after
 * waiting for a possible double tap. Shared values use .get()/.set() so the
 * component stays React-Compiler friendly.
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  GestureDetector,
  useExclusiveGestures,
  usePanGesture,
  usePinchGesture,
  useSimultaneousGestures,
  useTapGesture,
} from 'react-native-gesture-handler';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withDecay,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

const MAX_SCALE = 4;
const DOUBLE_TAP_SCALE = 2.5;
const ZOOM_EPSILON = 1.01;

interface Props {
  width: number;
  height: number;
  children: ReactNode;
  /** When false (e.g. the page was turned with a tap or the slider), zoom resets. */
  active?: boolean;
  /** Parents lock list scrolling while a page is zoomed. */
  onZoomChange?: (zoomed: boolean) => void;
  /** x/y relative to this view. */
  onSingleTap?: (x: number, y: number) => void;
  /**
   * Size of the visible content inside the frame (centered), e.g. a page fitted with
   * `contain`. Panning is clamped to the content, so you can't pan into letterbox bars.
   * Defaults to the frame size.
   */
  contentWidth?: number;
  contentHeight?: number;
  /** UI-thread zoom state shared with the reader (updated synchronously when a gesture settles). */
  zoomedState?: SharedValue<boolean>;
  /** Worklet called when a pinch ends (after `zoomedState` is updated); see usePinchGuard. */
  onPinchEnd?: () => void;
}

export function ZoomableView(props: Props) {
  const { width, height, children, active = true, onZoomChange, onSingleTap, zoomedState, onPinchEnd } = props;
  const contentW = props.contentWidth ?? width;
  const contentH = props.contentHeight ?? height;
  const scale = useSharedValue(1);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  // Values captured when a gesture starts.
  const startScale = useSharedValue(1);
  const startTx = useSharedValue(0);
  const startTy = useSharedValue(0);
  const originX = useSharedValue(0);
  const originY = useSharedValue(0);
  // Panning is only enabled while zoomed; at 1× the parent list handles swipes/scrolls.
  // This must be a plain boolean: a pan whose `enabled` is a SharedValue still blocks
  // the list's native scroll on Android (Gesture Handler 3), even while false.
  const [zoomed, setZoomed] = useState(false);
  // Reset when the page becomes inactive (React's "adjust state on prop change" pattern).
  const [prevActive, setPrevActive] = useState(active);
  if (active !== prevActive) {
    setPrevActive(active);
    if (!active) setZoomed(false);
  }

  const reportZoom = useCallback(
    (z: boolean) => {
      setZoomed(z);
      onZoomChange?.(z);
    },
    [onZoomChange],
  );
  const handleSingleTap = useCallback((x: number, y: number) => onSingleTap?.(x, y), [onSingleTap]);

  // Reset zoom when this page stops being the active one.
  useEffect(() => {
    if (active) return;
    scale.set(1);
    tx.set(0);
    ty.set(0);
  }, [active, scale, tx, ty]);

  /** How far the content may move from centre at scale `s` before its edge enters the frame. */
  const maxOffsetX = (s: number) => {
    'worklet';
    return Math.max(0, (contentW * s - width) / 2);
  };
  const maxOffsetY = (s: number) => {
    'worklet';
    return Math.max(0, (contentH * s - height) / 2);
  };

  /** Animates to a valid state (scale within [1, MAX], content covering the view) and reports zoom. */
  const settle = (targetScale: number, targetX: number, targetY: number) => {
    'worklet';
    const s = Math.min(MAX_SCALE, Math.max(1, targetScale));
    const maxX = maxOffsetX(s);
    const maxY = maxOffsetY(s);
    scale.set(withTiming(s, { duration: 200 }));
    tx.set(withTiming(Math.min(maxX, Math.max(-maxX, targetX)), { duration: 200 }));
    ty.set(withTiming(Math.min(maxY, Math.max(-maxY, targetY)), { duration: 200 }));
    zoomedState?.set(s > ZOOM_EPSILON);
    scheduleOnRN(reportZoom, s > ZOOM_EPSILON);
  };

  const pinch = usePinchGesture({
    onActivate: (e) => {
      startScale.set(scale.get());
      startTx.set(tx.get());
      startTy.set(ty.get());
      originX.set(e.focalX - width / 2);
      originY.set(e.focalY - height / 2);
    },
    onUpdate: (e) => {
      // Allow slight over/under-shoot while pinching; `settle` springs back.
      const s = Math.min(MAX_SCALE * 1.25, Math.max(0.75, startScale.get() * e.scale));
      const ratio = s / startScale.get();
      const ox = originX.get();
      const oy = originY.get();
      // Zoom around the starting focal point, and follow the fingers if they move.
      tx.set(ox - ratio * (ox - startTx.get()) + (e.focalX - width / 2 - ox));
      ty.set(oy - ratio * (oy - startTy.get()) + (e.focalY - height / 2 - oy));
      scale.set(s);
    },
    onDeactivate: () => {
      settle(scale.get(), tx.get(), ty.get());
    },
    onFinalize: () => {
      onPinchEnd?.();
    },
  });

  const pan = usePanGesture({
    enabled: zoomed,
    maxPointers: 1,
    onActivate: () => {
      startTx.set(tx.get());
      startTy.set(ty.get());
    },
    onUpdate: (e) => {
      const maxX = maxOffsetX(scale.get());
      const maxY = maxOffsetY(scale.get());
      tx.set(Math.min(maxX, Math.max(-maxX, startTx.get() + e.translationX)));
      ty.set(Math.min(maxY, Math.max(-maxY, startTy.get() + e.translationY)));
    },
    onDeactivate: (e) => {
      const maxX = maxOffsetX(scale.get());
      const maxY = maxOffsetY(scale.get());
      tx.set(withDecay({ velocity: e.velocityX, clamp: [-maxX, maxX] }));
      ty.set(withDecay({ velocity: e.velocityY, clamp: [-maxY, maxY] }));
    },
  });

  const doubleTap = useTapGesture({
    numberOfTaps: 2,
    maxDelay: 250,
    maxDistance: 20,
    onActivate: (e) => {
      if (scale.get() > ZOOM_EPSILON) {
        settle(1, 0, 0);
        return;
      }
      // Zoom in so the tapped point stays under the finger.
      const s = DOUBLE_TAP_SCALE;
      settle(s, (e.x - width / 2) * (1 - s), (e.y - height / 2) * (1 - s));
    },
  });

  const singleTap = useTapGesture({
    numberOfTaps: 1,
    // Without a distance limit, a quick drag that ends on a screen edge also counts as a
    // tap (taps run simultaneously with the pan) and would turn the page.
    maxDistance: 10,
    maxDuration: 400,
    onActivate: (e) => {
      scheduleOnRN(handleSingleTap, e.x, e.y);
    },
  });

  const taps = useExclusiveGestures(doubleTap, singleTap);
  const gesture = useSimultaneousGestures(pinch, pan, taps);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: tx.get() }, { translateY: ty.get() }, { scale: scale.get() }],
  }));

  return (
    <GestureDetector gesture={gesture}>
      <View style={[styles.frame, { width, height }]} collapsable={false}>
        <Animated.View style={[{ width, height }, animatedStyle]}>{children}</Animated.View>
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  frame: { overflow: 'hidden' },
});
