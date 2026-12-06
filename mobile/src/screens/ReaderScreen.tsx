import { useKeepAwake } from 'expo-keep-awake';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppConfig, useEpisode } from '../api/queries';
import { EngagementBar } from '../components/EngagementBar';
import { EndOfEpisodeCard } from '../components/reader/EndOfEpisodeCard';
import { HorizontalReader } from '../components/reader/HorizontalReader';
import { NextEpisodePrefetcher } from '../components/reader/NextEpisodePrefetcher';
import { ReaderOverlay } from '../components/reader/ReaderOverlay';
import type { ReaderHandle } from '../components/reader/types';
import { VerticalReader } from '../components/reader/VerticalReader';
import { Skeleton } from '../components/Skeleton';
import { ErrorState } from '../components/StateViews';
import { useReaderBrightness, useScreenCaptureBlock } from '../hooks/useReaderSystem';
import type { ScreenProps } from '../navigation/types';
import { useAuth } from '../store/auth';
import { useDownloaded } from '../store/downloads';
import { resumePoint, useProgress } from '../store/progress';
import { useReaderPrefs } from '../store/readerPrefs';
import { useSettings } from '../store/settings';
import { colors, font, spacing } from '../theme';
import { withDownload } from '../utils/offline';

const OVERLAY_AUTO_HIDE_MS = 2500;

export function ReaderScreen({ route, navigation }: ScreenProps<'Reader'>) {
  const { episodeId } = route.params;
  // This device's entry as it was when the reader opened (later saves must not move the start).
  const [localAtOpen] = useState(() => useProgress.getState().entries[episodeId]);
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  useKeepAwake();
  const config = useAppConfig();
  useScreenCaptureBlock(config.data?.readerScreenshotBlock);
  const { brightness, setBrightness } = useReaderBrightness();

  const signedIn = useAuth((s) => !!s.refreshToken);
  const episode = useEpisode(episodeId, { fresh: signedIn });
  // Downloaded: pages come from the device, and the episode opens even without a connection.
  const download = useDownloaded(episodeId);
  const ep = useMemo(() => withDownload(episode.data, download), [episode.data, download]);

  // Mode/direction: the choice made in the reader for this series, else the global setting,
  // else the series default.
  const override = useReaderPrefs((s) => (ep ? s.overrides[ep.series.id] : undefined));
  const setOverride = useReaderPrefs((s) => s.setOverride);
  const globalMode = useSettings((s) => s.readingMode);
  const globalDirection = useSettings((s) => s.readingDirection);
  const dataSaver = useSettings((s) => s.dataSaver);
  const mode = override?.mode ?? globalMode ?? ep?.series.readingMode ?? 'vertical';
  const direction = override?.direction ?? globalDirection ?? ep?.series.readingDirection ?? 'ltr';

  // Start page: an explicit one (Continue) wins; otherwise, once the episode loads, the newer of
  // this device's and the account's saved page. Finished episodes start over.
  // Signed in: wait for the fresh fetch, so a newer page from another device isn't missed.
  const [page, setPage] = useState<number | null>(route.params.initialPage ?? null);
  // (Downloaded episodes don't wait: the device's progress is synced at app start/foreground.)
  const progressReady = !signedIn || episode.isFetchedAfterMount || episode.isError || !!download;
  if (ep && progressReady && page === null) {
    setPage(Math.min(resumePoint(localAtOpen, ep.progress).page, Math.max(0, ep.pages.length - 1)));
  }
  const [atEnd, setAtEnd] = useState(false);
  const [overlay, setOverlay] = useState(true);
  const readerRef = useRef<ReaderHandle>(null);

  // Show the overlay briefly when an episode opens, then get out of the way.
  // (Each episode gets a fresh screen via navigation.replace, so this runs once per episode.)
  useEffect(() => {
    const t = setTimeout(() => setOverlay(false), OVERLAY_AUTO_HIDE_MS);
    return () => clearTimeout(t);
  }, []);

  // Record reading progress on the device (services/account syncs it to the account).
  const saveComic = useProgress((s) => s.saveComic);
  useEffect(() => {
    if (ep && page !== null && ep.pages.length > 0) saveComic(ep, atEnd ? ep.pages.length - 1 : Math.min(page, ep.pages.length - 1));
  }, [ep, page, atEnd, saveComic]);

  const toggleOverlay = useCallback(() => setOverlay((v) => !v), []);
  const goToEpisode = useCallback((id: string) => navigation.replace('Reader', { episodeId: id }), [navigation]);
  const backToSeries = useCallback(() => {
    if (navigation.canGoBack()) navigation.goBack();
    else if (ep) navigation.replace('SeriesDetails', { seriesId: ep.series.id });
  }, [navigation, ep]);
  // Signed URLs may have expired: refetch the episode to get fresh ones.
  const retry = useCallback(() => void episode.refetch(), [episode]);

  if (episode.isError && !ep) {
    return (
      <View style={[styles.fill, { paddingTop: insets.top }]}>
        <StatusBar style="light" />
        <ErrorState dark message={episode.error.message} onRetry={retry} />
        <Pressable onPress={() => navigation.goBack()} style={styles.backFallback}>
          <Text style={styles.backFallbackText}>‹ Back</Text>
        </Pressable>
      </View>
    );
  }

  if (!ep || page === null) {
    return (
      <View style={[styles.fill, styles.loading, { paddingTop: insets.top }]}>
        <StatusBar style="light" />
        <Skeleton style={{ width: width - spacing.xl * 2, height: height * 0.6, backgroundColor: '#15171c' }} />
      </View>
    );
  }

  if (ep.pages.length === 0) {
    return (
      <View style={styles.fill}>
        <ErrorState dark message="This episode has no pages yet." onRetry={retry} />
      </View>
    );
  }

  const endCard = (
    <EndOfEpisodeCard
      episodeNumber={ep.number}
      hasNext={!!ep.nextEpisodeId}
      onNext={() => ep.nextEpisodeId && goToEpisode(ep.nextEpisodeId)}
      onBackToSeries={backToSeries}
      engagement={ep.engagement ? <EngagementBar episode={ep} compact /> : undefined}
    />
  );

  const readerProps = {
    ref: readerRef,
    pages: ep.pages,
    width,
    height,
    direction,
    initialPage: page,
    onPageChange: setPage,
    onEndReached: setAtEnd,
    onToggleOverlay: toggleOverlay,
    onRetry: retry,
    endCard,
  };

  return (
    <View style={styles.fill}>
      <StatusBar hidden={!overlay} style="light" />
      {/* Remount on rotation / mode / direction change so the list re-lays out at the current page. */}
      {mode === 'vertical' ? (
        <VerticalReader key={`v-${width}`} {...readerProps} />
      ) : (
        <HorizontalReader key={`h-${direction}-${width}`} {...readerProps} />
      )}

      <ReaderOverlay
        visible={overlay}
        title={`Ep ${ep.number} · ${ep.title}`}
        subtitle={ep.series.title}
        page={page}
        total={ep.pages.length}
        mode={mode}
        direction={direction}
        brightness={brightness}
        onBack={backToSeries}
        onSeek={(i) => readerRef.current?.scrollToPage(i)}
        onToggleMode={() => setOverride(ep.series.id, { mode: mode === 'vertical' ? 'horizontal' : 'vertical' })}
        onToggleDirection={() => setOverride(ep.series.id, { direction: direction === 'rtl' ? 'ltr' : 'rtl' })}
        onBrightness={setBrightness}
        onPrevEpisode={ep.prevEpisodeId ? () => goToEpisode(ep.prevEpisodeId!) : undefined}
        onNextEpisode={ep.nextEpisodeId ? () => goToEpisode(ep.nextEpisodeId!) : undefined}
      />

      {/* Near the end: warm up the next episode's first pages (skipped in data saver mode). */}
      {!dataSaver && ep.nextEpisodeId && (atEnd || page >= ep.pages.length - 3) && (
        <NextEpisodePrefetcher episodeId={ep.nextEpisodeId} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: '#000' },
  loading: { alignItems: 'center', justifyContent: 'center' },
  backFallback: { position: 'absolute', top: 48, left: spacing.lg, padding: spacing.sm },
  backFallbackText: { color: colors.text, fontSize: font.lg },
});
