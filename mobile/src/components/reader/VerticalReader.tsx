/**
 * Webtoon-style reader: pages stacked edge to edge in one continuous scroll.
 * Page heights are known up front (from the API's width/height), so the list
 * can jump to any page precisely without measuring.
 */
import { forwardRef, useCallback, useImperativeHandle, useMemo, useRef, useState } from 'react';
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

export const VerticalReader = forwardRef<ReaderHandle, ReaderModeProps>(function VerticalReader(props, ref) {
  const { pages, width, height, initialPage, onPageChange, onEndReached, onToggleOverlay, onRetry, endCard } = props;
  const listRef = useAnimatedRef<RNFlatList<Page>>();
  // Two-finger pinches must beat the list's native scroll (see usePinchGuard).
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
  const current = useRef(initialPage);
  const atEnd = useRef(false);

  const heights = useMemo(() => pages.map((p) => Math.round((width * p.height) / p.width)), [pages, width]);
  const offsets = useMemo(() => {
    let acc = 0;
    return heights.map((h) => {
      const offset = acc;
      acc += h;
      return offset;
    });
  }, [heights]);
  const totalHeight = (offsets.at(-1) ?? 0) + (heights.at(-1) ?? 0);

  useImperativeHandle(
    ref,
    () => ({
      scrollToPage: (index, animated = false) =>
        listRef.current?.scrollToOffset({ offset: offsets[index] ?? 0, animated }),
    }),
    [offsets, listRef],
  );

  const getItemLayout = useCallback(
    (_: unknown, index: number) => ({ length: heights[index] ?? 0, offset: offsets[index] ?? 0, index }),
    [heights, offsets],
  );

  const onScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const y = e.nativeEvent.contentOffset.y;
      // The "current" page is the one under a line 30% down the screen.
      const probe = y + height * 0.3;
      let lo = 0;
      let hi = offsets.length - 1;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if ((offsets[mid] ?? 0) <= probe) lo = mid;
        else hi = mid - 1;
      }
      if (lo !== current.current) {
        current.current = lo;
        onPageChange(lo);
      }
      const end = y + height > totalHeight + 40;
      if (end !== atEnd.current) {
        atEnd.current = end;
        onEndReached(end);
      }
    },
    [height, offsets, totalHeight, onPageChange, onEndReached],
  );

  const renderItem = useCallback(
    ({ item, index }: { item: Page; index: number }) => (
      <ZoomableView
        width={width}
        height={heights[index] ?? width}
        onZoomChange={handleZoomChange}
        zoomedState={zoomedSV}
        onPinchEnd={pinchGuard.release}
        onSingleTap={onToggleOverlay}
      >
        <PageImage page={item} width={width} height={heights[index] ?? width} onRetry={onRetry} />
      </ZoomableView>
    ),
    [width, heights, onToggleOverlay, onRetry, handleZoomChange, zoomedSV, pinchGuard.release],
  );

  return (
    <GestureDetector gesture={pinchGuard.gesture}>
      <View style={StyleSheet.absoluteFill}>
        <FlatList
          ref={listRef}
          data={pages}
          keyExtractor={(p) => p.cacheKey}
          renderItem={renderItem}
          getItemLayout={getItemLayout}
          initialScrollIndex={Math.min(initialPage, pages.length - 1)}
          scrollEnabled={!zoomLocked}
          onScroll={onScroll}
          scrollEventThrottle={32}
          // Keep a few screens of pages mounted ahead/behind so upcoming pages preload.
          windowSize={7}
          initialNumToRender={3}
          maxToRenderPerBatch={3}
          removeClippedSubviews
          showsVerticalScrollIndicator={false}
          ListFooterComponent={<>{endCard}</>}
        />
      </View>
    </GestureDetector>
  );
});
