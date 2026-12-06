/**
 * Page-by-page reader. One page per screen; swipe or tap the screen edges to turn.
 * RTL (manga) uses an inverted list, so page 1 starts on the right and you swipe
 * left-to-right to advance. The end-of-episode card is the last "page".
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useState } from 'react';
import {
  StyleSheet,
  View,
  type FlatList as RNFlatList,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { FlatList, GestureDetector } from 'react-native-gesture-handler';
import { useAnimatedRef, useSharedValue } from 'react-native-reanimated';
import type { Page } from '../../api/types';
import { PageImage } from './PageImage';
import { usePinchGuard } from './usePinchGuard';
import type { ReaderHandle, ReaderModeProps } from './types';
import { ZoomableView } from './ZoomableView';

type Item = { type: 'page'; page: Page } | { type: 'end' };

export const HorizontalReader = forwardRef<ReaderHandle, ReaderModeProps>(function HorizontalReader(props, ref) {
  const {
    pages,
    width,
    height,
    direction,
    initialPage,
    onPageChange,
    onEndReached,
    onToggleOverlay,
    onRetry,
    endCard,
  } = props;
  const listRef = useAnimatedRef<RNFlatList<Item>>();
  // Two-finger pinches must beat the list's native scroll (see usePinchGuard).
  const [index, setIndex] = useState(Math.min(initialPage, pages.length - 1));
  const [zoomLocked, setZoomLocked] = useState(false);
  // UI-thread copy of the zoom lock, read by the pinch guard when fingers lift.
  const zoomedSV = useSharedValue(false);
  const handleZoomChange = useCallback(
    (z: boolean) => {
      zoomedSV.set(z);
      setZoomLocked(z);
    },
    [zoomedSV],
  );
  // Two-finger pinches must beat the list's native scroll (see usePinchGuard).
  const pinchGuard = usePinchGuard(listRef, zoomedSV);
  const rtl = direction === 'rtl';

  const items = useMemo<Item[]>(
    () => [...pages.map((page) => ({ type: 'page' as const, page })), { type: 'end' }],
    [pages],
  );

  const goTo = useCallback(
    (next: number, animated = true) => {
      const clamped = Math.max(0, Math.min(items.length - 1, next));
      listRef.current?.scrollToIndex({ index: clamped, animated });
      setIndex(clamped);
      zoomedSV.set(false); // the previous page's zoom resets when it becomes inactive
      setZoomLocked(false);
    },
    [items.length, listRef, zoomedSV],
  );

  useImperativeHandle(ref, () => ({ scrollToPage: (i, animated = false) => goTo(i, animated) }), [goTo]);

  // Report page / end-card changes to the screen.
  useEffect(() => {
    onPageChange(Math.min(index, pages.length - 1));
    onEndReached(index >= pages.length);
  }, [index, pages.length, onPageChange, onEndReached]);

  const onMomentumEnd = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => setIndex(Math.round(e.nativeEvent.contentOffset.x / width)),
    [width],
  );

  /** Left/right thirds turn pages (mirrored for RTL); the middle toggles the overlay. */
  const onTap = useCallback(
    (x: number) => {
      const third = width / 3;
      if (x < third) goTo(index + (rtl ? 1 : -1));
      else if (x > third * 2) goTo(index + (rtl ? -1 : 1));
      else onToggleOverlay();
    },
    [width, rtl, index, goTo, onToggleOverlay],
  );

  const renderItem = useCallback(
    ({ item, index: i }: { item: Item; index: number }) => {
      if (item.type === 'end') return <View style={{ width, height, justifyContent: 'center' }}>{endCard}</View>;
      return (
        <ZoomableView
          width={width}
          height={height}
          // The page is drawn with contain: zoom/pan bounds follow the fitted image.
          contentWidth={item.page.width * Math.min(width / item.page.width, height / item.page.height)}
          contentHeight={item.page.height * Math.min(width / item.page.width, height / item.page.height)}
          active={i === index}
          onZoomChange={handleZoomChange}
          zoomedState={zoomedSV}
          onPinchEnd={pinchGuard.release}
          onSingleTap={onTap}
        >
          <PageImage page={item.page} width={width} height={height} onRetry={onRetry} />
        </ZoomableView>
      );
    },
    [width, height, index, onTap, onRetry, endCard, handleZoomChange, zoomedSV, pinchGuard.release],
  );

  return (
    <GestureDetector gesture={pinchGuard.gesture}>
      <View style={StyleSheet.absoluteFill}>
        <FlatList
          ref={listRef}
          horizontal
          pagingEnabled
          inverted={rtl}
          data={items}
          keyExtractor={(item) => (item.type === 'page' ? item.page.cacheKey : 'end')}
          renderItem={renderItem}
          extraData={index}
          getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
          initialScrollIndex={index}
          scrollEnabled={!zoomLocked}
          onMomentumScrollEnd={onMomentumEnd}
          // Neighbouring pages stay mounted, which preloads the next 2 pages.
          windowSize={5}
          initialNumToRender={3}
          maxToRenderPerBatch={2}
          showsHorizontalScrollIndicator={false}
        />
      </View>
    </GestureDetector>
  );
});
