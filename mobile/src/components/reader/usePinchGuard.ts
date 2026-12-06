import type { Component } from 'react';
import { useManualGesture } from 'react-native-gesture-handler';
import { setNativeProps, useSharedValue, type AnimatedRef, type SharedValue } from 'react-native-reanimated';

/**
 * Lets two-finger pinches win over the reader list's native scrolling.
 *
 * Android's ScrollView reacts to raw touches on its own: once the first finger passes the
 * touch slop it starts scrolling and cancels every other gesture, so a pinch whose fingers
 * spread along the scroll axis (sideways in page mode, up/down in webtoon mode) never zooms.
 * Gesture Handler relations such as `requireToFail` can't prevent that.
 *
 * The guard wraps the list and watches touches on the UI thread. The moment a second finger
 * lands it disables the list's scrolling synchronously (before the slop is reached), so the
 * page's pinch gesture gets the touches. Scrolling is restored by `release()`:
 *   - from the page's pinch `onFinalize` (ZoomableView `onPinchEnd`), after the zoom state
 *     has been updated, or
 *   - when all fingers lift without a pinch ever activating.
 * `zoomed` is the reader's UI-thread zoom state: a zoomed page keeps list scrolling off.
 */
export function usePinchGuard<T extends Component>(listRef: AnimatedRef<T>, zoomed: SharedValue<boolean>) {
  const blocking = useSharedValue(false);

  const release = () => {
    'worklet';
    if (!blocking.get()) return;
    blocking.set(false);
    setNativeProps(listRef, { scrollEnabled: !zoomed.get() } as never);
  };

  const gesture = useManualGesture({
    onTouchesDown: (e) => {
      if (e.numberOfTouches >= 2 && !blocking.get()) {
        blocking.set(true);
        setNativeProps(listRef, { scrollEnabled: false } as never);
      }
    },
    onTouchesUp: (e) => {
      if (e.numberOfTouches === 0) release();
    },
    // When the pinch activates this guard gets cancelled; the pinch releases it when it ends.
  });

  return { gesture, release };
}
