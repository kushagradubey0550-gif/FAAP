import { useIsFocused } from '@react-navigation/native';
import { useEvent, useEventListener } from 'expo';
import { useKeepAwake } from 'expo-keep-awake';
import { StatusBar } from 'expo-status-bar';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import YoutubeIframe, { type YoutubeIframeProps, type YoutubeIframeRef } from 'react-native-youtube-iframe';
import { useEpisode } from '../api/queries';
import type { EpisodeDetail } from '../api/types';
import { EngagementBar } from '../components/EngagementBar';
import { ErrorState } from '../components/StateViews';
import { useLatest } from '../hooks/useLatest';
import type { ScreenProps } from '../navigation/types';
import { useAuth } from '../store/auth';
import { useDownloaded } from '../store/downloads';
import { resumePoint, useProgress } from '../store/progress';
import { useSettings } from '../store/settings';
import { colors, font, radius, spacing } from '../theme';
import { formatDuration } from '../utils/format';
import { withDownload } from '../utils/offline';
import { storedImage } from '../utils/imageSource';
import { CoverImage } from '../components/MatureCover';

// The library's typings use React.VFC (gone in React 19 types); restore props + ref typing.
const YoutubePlayer = YoutubeIframe as unknown as React.ComponentType<
  YoutubeIframeProps & { ref?: React.Ref<YoutubeIframeRef> }
>;

/** How often watch position is written while playing (also on pause/background/exit). */
const SAVE_EVERY_SEC = 10;
const UP_NEXT_SECONDS = 5;

type SaveFn = (positionSec: number, durationSec: number, ended?: boolean) => void;

export function VideoScreen({ route, navigation }: ScreenProps<'Video'>) {
  const { episodeId } = route.params;
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const landscape = width > height;
  useKeepAwake();

  const signedIn = useAuth((s) => !!s.refreshToken);
  const episode = useEpisode(episodeId, { fresh: signedIn });
  // Downloaded: plays the file on the device, with or without a connection.
  const download = useDownloaded(episodeId);
  const ep = useMemo(() => withDownload(episode.data, download), [episode.data, download]);
  const saveVideo = useProgress((s) => s.saveVideo);

  const autoplayNext = useSettings((s) => s.autoplayNext);
  // Paused while another screen (comments, series) is on top, so it never navigates away under it.
  const focused = useIsFocused();

  // Resume point, fixed once the episode loads: the newer of this device's entry (as it was when
  // the screen opened; later saves here must not move it) and the account's saved position.
  const [localAtOpen] = useState(() => useProgress.getState().entries[episodeId]);
  // Signed in: wait for the fresh fetch, so a newer position from another device isn't missed.
  const [resumeAt, setResumeAt] = useState<number | null>(null);
  const progressReady = !signedIn || episode.isFetchedAfterMount || episode.isError || !!download;
  if (ep && progressReady && resumeAt === null) setResumeAt(resumePoint(localAtOpen, ep.progress).positionSec);
  const [ended, setEnded] = useState(false);
  // Bumped by "Try again" to remount the player, resuming where it failed.
  const [attempt, setAttempt] = useState(0);

  const save = useCallback<SaveFn>(
    (pos, dur, done) => {
      if (ep) saveVideo(ep, pos, dur || ep.playback?.durationSec || 0, done);
    },
    [ep, saveVideo],
  );

  const goToEpisode = useCallback((id: string) => navigation.replace('Video', { episodeId: id }), [navigation]);
  const goBack = useCallback(() => {
    if (navigation.canGoBack()) navigation.goBack();
    else if (ep) navigation.replace('SeriesDetails', { seriesId: ep.series.id });
  }, [navigation, ep]);

  /** Fetch a fresh signed URL (the old one may have expired) and remount the player. */
  const retry = useCallback(
    async (positionSec: number) => {
      setResumeAt(positionSec);
      await episode.refetch();
      setAttempt((a) => a + 1);
    },
    [episode],
  );

  const playerBox: ViewStyle = landscape ? { width, height } : { width, height: Math.round((width * 9) / 16) };

  const backButton = (
    <Pressable onPress={goBack} hitSlop={12} style={[styles.back, { top: (landscape ? 0 : insets.top) + spacing.sm }]}>
      <Text style={styles.backText}>‹</Text>
    </Pressable>
  );

  if (episode.isError && !ep) {
    return (
      <View style={[styles.fill, { paddingTop: insets.top }]}>
        <StatusBar style="light" />
        <ErrorState dark message={episode.error.message} onRetry={() => void episode.refetch()} />
        {backButton}
      </View>
    );
  }

  let player: React.ReactNode;
  if (!ep || resumeAt === null) {
    player = (
      <Centered>
        <ActivityIndicator color={colors.accent} size="large" />
      </Centered>
    );
  } else if (ep.playback?.source === 'r2') {
    player = (
      <R2Player
        key={attempt}
        url={ep.playback.streamUrl}
        startAt={resumeAt}
        durationHint={ep.playback.durationSec}
        landscapeVideo={(ep.video?.width ?? 16) >= (ep.video?.height ?? 9)}
        save={save}
        onEnded={() => setEnded(true)}
        onRetry={retry}
      />
    );
  } else if (ep.playback?.source === 'youtube' && ep.playback.youtubeId) {
    player = (
      <YouTubeEmbed
        key={attempt}
        videoId={ep.playback.youtubeId}
        startAt={resumeAt}
        width={width}
        height={playerBox.height as number}
        save={save}
        onEnded={() => setEnded(true)}
        onRetry={(pos) => {
          setResumeAt(pos);
          setAttempt((a) => a + 1);
        }}
      />
    );
  } else {
    player = <PlayerMessage text="This video isn't available yet." />;
  }

  return (
    <View style={[styles.fill, landscape && { backgroundColor: '#000' }]}>
      <StatusBar hidden={landscape} style="light" />
      {!landscape && <View style={{ height: insets.top, backgroundColor: '#000' }} />}
      <View style={[playerBox, styles.playerBox]}>
        {player}
        {ended && ep?.nextEpisodeId && (
          <UpNext
            nextEpisodeId={ep.nextEpisodeId}
            countdown={autoplayNext && focused}
            onPlay={() => goToEpisode(ep.nextEpisodeId!)}
            onCancel={() => setEnded(false)}
          />
        )}
      </View>
      {backButton}

      {!landscape && ep && (
        <ScrollView
          style={styles.info}
          contentContainerStyle={{ padding: spacing.lg, gap: spacing.sm, paddingBottom: insets.bottom + spacing.xl }}
        >
          <Text style={styles.epNumber}>Episode {ep.number}</Text>
          <Text style={styles.title}>{ep.title}</Text>
          <Pressable
            onPress={() => navigation.navigate('SeriesDetails', { seriesId: ep.series.id, title: ep.series.title })}
          >
            <Text style={styles.series}>{ep.series.title} ›</Text>
          </Pressable>
          <Text style={styles.meta}>
            {[
              ep.playback?.durationSec ? formatDuration(ep.playback.durationSec) : null,
              ep.playback?.source === 'youtube' ? 'Plays from YouTube' : null,
              download ? 'Downloaded' : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </Text>
          {ep.engagement && (
            <View style={styles.engagement}>
              <EngagementBar episode={ep} />
            </View>
          )}
          <View style={styles.navRow}>
            <NavButton label="‹ Previous" disabled={!ep.prevEpisodeId} onPress={() => goToEpisode(ep.prevEpisodeId!)} />
            <NavButton
              label="Next ›"
              primary
              disabled={!ep.nextEpisodeId}
              onPress={() => goToEpisode(ep.nextEpisodeId!)}
            />
          </View>
          {ended && !ep.nextEpisodeId && <Text style={styles.meta}>You&apos;re all caught up on this series.</Text>}
        </ScrollView>
      )}
    </View>
  );
}

/** Our own MP4 on R2 / local storage, played with the platform player (ExoPlayer / AVPlayer). */
function R2Player(props: {
  url: string;
  startAt: number;
  durationHint: number;
  landscapeVideo: boolean;
  save: SaveFn;
  onEnded: () => void;
  onRetry: (positionSec: number) => Promise<void>;
}) {
  // Freeze the source: a refetched episode carries a new signed URL, and a changed source
  // would make expo-video reload and lose the position. Retry remounts this component instead.
  const [source] = useState(() => ({ uri: props.url }));
  const player = useVideoPlayer(source, (p) => {
    p.timeUpdateEventInterval = 1;
    p.keepScreenOnWhilePlaying = true;
  });
  const { status, error } = useEvent(player, 'statusChange', { status: player.status });

  const position = useRef(props.startAt);
  const lastSaved = useRef(props.startAt);
  const pendingSeek = useRef<number | null>(props.startAt);
  /** Resume target until playback has actually reached it (seeks are async). */
  const seekTarget = useRef<number | null>(null);
  const saveRef = useLatest(props.save);
  const duration = () => (player.duration > 0 ? player.duration : props.durationHint);

  useEventListener(player, 'statusChange', ({ status: s }) => {
    // First "ready": jump to the resume point, then start. Later readies are just rebuffers.
    if (s === 'readyToPlay' && pendingSeek.current !== null) {
      // seekBy from 0 (a method call; the React Compiler lint rejects assigning player.currentTime).
      if (pendingSeek.current > 1) {
        player.seekBy(pendingSeek.current);
        seekTarget.current = pendingSeek.current;
      }
      pendingSeek.current = null;
      player.play();
    }
  });
  useEventListener(player, 'timeUpdate', ({ currentTime }) => {
    // While loading (before the resume seek) the player reports 0: don't let that overwrite the resume point.
    if (pendingSeek.current !== null) return;
    if (seekTarget.current !== null) {
      if (currentTime < seekTarget.current - 1) return;
      seekTarget.current = null;
    }
    position.current = currentTime;
    if (Math.abs(currentTime - lastSaved.current) >= SAVE_EVERY_SEC) {
      lastSaved.current = currentTime;
      saveRef.current(currentTime, duration());
    }
  });
  useEventListener(player, 'playingChange', ({ isPlaying }) => {
    if (!isPlaying && pendingSeek.current === null) saveRef.current(position.current, duration());
  });
  useEventListener(player, 'playToEnd', () => {
    position.current = duration();
    saveRef.current(duration(), duration(), true);
    props.onEnded();
  });

  // Save when the app goes to the background and when leaving the screen.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active' && pendingSeek.current === null) saveRef.current(position.current, duration());
    });
    return () => {
      sub.remove();
      // Reading the refs at cleanup time is the point: save the latest position.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      if (pendingSeek.current === null) saveRef.current(position.current, duration());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once per player instance
  }, []);

  return (
    <>
      <VideoView
        player={player}
        style={StyleSheet.absoluteFill}
        contentFit="contain"
        nativeControls
        allowsPictureInPicture={false}
        fullscreenOptions={{ enable: true, orientation: props.landscapeVideo ? 'landscape' : 'default' }}
      />
      {status === 'loading' && (
        <View style={styles.spinner} pointerEvents="none">
          <ActivityIndicator color="#fff" size="large" />
        </View>
      )}
      {status === 'error' && (
        <PlayerMessage
          text={error?.message ? "Couldn't play this video. Check your connection." : 'Playback failed.'}
          onRetry={() => void props.onRetry(position.current)}
        />
      )}
    </>
  );
}

/** Unlisted YouTube overflow videos, via the official iframe embed (no scraping, no downloads). */
function YouTubeEmbed(props: {
  videoId: string;
  startAt: number;
  width: number;
  height: number;
  save: SaveFn;
  onEnded: () => void;
  onRetry: (positionSec: number) => void;
}) {
  const ref = useRef<YoutubeIframeRef>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  // `wantPlay` is our request to the embed; `playing` is what YouTube reports (autoplay may be refused).
  const [wantPlay, setWantPlay] = useState(true);
  const [playing, setPlaying] = useState(false);
  const position = useRef(props.startAt);
  const duration = useRef(0);
  const saveRef = useLatest(props.save);

  // The iframe API has no time events: poll the position while playing.
  useEffect(() => {
    if (!ready || !playing) return;
    let ticks = 0;
    let inFlight = false; // each call waits for a WebView reply; never stack them
    const t = setInterval(() => {
      const player = ref.current;
      if (!player || inFlight) return;
      inFlight = true;
      void Promise.all([player.getCurrentTime(), player.getDuration()])
        .then(([cur, dur]) => {
          position.current = cur;
          duration.current = dur;
          if (++ticks % (SAVE_EVERY_SEC / 2) === 0) saveRef.current(cur, dur);
        })
        .catch(() => undefined)
        .finally(() => {
          inFlight = false;
        });
    }, 2000);
    return () => clearInterval(t);
  }, [ready, playing, saveRef]);

  useEffect(
    () => () => {
      // Latest values at unmount are exactly what we want to persist — but only once the embed
      // has reported real numbers (the stored duration of a YouTube episode can be off).
      if (duration.current > 0) saveRef.current(position.current, duration.current);
    },
    [saveRef],
  );

  if (failed) return <PlayerMessage text={failed} onRetry={() => props.onRetry(position.current)} />;

  return (
    <>
      <YoutubePlayer
        ref={ref}
        width={props.width}
        height={props.height}
        videoId={props.videoId}
        play={wantPlay}
        forceAndroidAutoplay
        initialPlayerParams={{ start: Math.floor(props.startAt), rel: false }}
        webViewProps={{ allowsFullscreenVideo: true, style: { backgroundColor: '#000' } }}
        onReady={() => setReady(true)}
        onError={(e) =>
          setFailed(
            e === 'embed_not_allowed' || e === 'video_not_found'
              ? "This video can't be played here."
              : "Couldn't load the video. Check your connection.",
          )
        }
        onChangeState={(state) => {
          if (state === 'playing') {
            setPlaying(true);
            setWantPlay(true);
          } else if (state === 'paused') {
            setPlaying(false);
            setWantPlay(false);
            if (duration.current > 0) saveRef.current(position.current, duration.current);
          } else if (state === 'ended') {
            setPlaying(false);
            setWantPlay(false);
            const d = duration.current || position.current;
            position.current = d;
            saveRef.current(d, d, true);
            props.onEnded();
          }
        }}
      />
      {!ready && (
        <View style={styles.spinner} pointerEvents="none">
          <ActivityIndicator color="#fff" size="large" />
        </View>
      )}
    </>
  );
}

/** End-of-video prompt; counts down to the next episode when "Autoplay next" is on. */
function UpNext(props: { nextEpisodeId: string; countdown: boolean; onPlay: () => void; onCancel: () => void }) {
  const { nextEpisodeId, countdown, onPlay, onCancel } = props;
  const next = useEpisode(nextEpisodeId);
  const [left, setLeft] = useState(UP_NEXT_SECONDS);
  const onPlayRef = useLatest(onPlay);

  useEffect(() => {
    if (!countdown) return;
    if (left <= 0) {
      onPlayRef.current();
      return;
    }
    const t = setTimeout(() => setLeft((l) => l - 1), 1000);
    return () => clearTimeout(t);
  }, [left, countdown, onPlayRef]);

  const n: EpisodeDetail | undefined = next.data;
  return (
    <View style={styles.upNext}>
      <Text style={styles.upNextLabel}>{countdown ? `Up next in ${left}` : 'Up next'}</Text>
      <View style={styles.upNextRow}>
        <View style={styles.upNextThumb}>
          {n?.thumbnailUrl && (
            <CoverImage
              source={storedImage(n.thumbnailUrl)}
              style={StyleSheet.absoluteFill}
              contentFit="cover"
              seriesId={n.series.id}
              isMature={n.series.isMature}
              compact
            />
          )}
        </View>
        <Text style={styles.upNextTitle} numberOfLines={2}>
          {n ? `Ep ${n.number} · ${n.title}` : 'Next episode'}
        </Text>
      </View>
      <View style={styles.upNextButtons}>
        <NavButton label={countdown ? 'Cancel' : 'Close'} onPress={onCancel} />
        <NavButton label="Play now" primary onPress={onPlay} />
      </View>
    </View>
  );
}

function PlayerMessage({ text, onRetry }: { text: string; onRetry?: () => void }) {
  return (
    <Centered>
      <Text style={styles.messageText}>{text}</Text>
      {onRetry && <NavButton label="Try again" primary onPress={onRetry} />}
    </Centered>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <View style={styles.centered}>{children}</View>;
}

function NavButton(props: { label: string; onPress: () => void; disabled?: boolean; primary?: boolean }) {
  return (
    <Pressable
      disabled={props.disabled}
      onPress={props.onPress}
      style={({ pressed }) => [
        styles.navButton,
        props.primary && styles.navButtonPrimary,
        props.disabled && styles.navButtonDisabled,
        pressed && { opacity: 0.85 },
      ]}
    >
      <Text style={[styles.navButtonText, props.disabled && { color: colors.textFaint }]}>{props.label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.bg },
  playerBox: { backgroundColor: '#000' },
  back: {
    position: 'absolute',
    left: spacing.sm,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  backText: { color: '#fff', fontSize: 28, lineHeight: 30, marginTop: -2 },
  centered: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    padding: spacing.lg,
  },
  spinner: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  messageText: { color: colors.text, fontSize: font.md, textAlign: 'center' },
  info: { flex: 1 },
  epNumber: { color: colors.accent, fontSize: font.sm, fontWeight: '700' },
  title: { color: colors.text, fontSize: font.xl, fontWeight: '800' },
  series: { color: colors.textMuted, fontSize: font.md, fontWeight: '600' },
  meta: { color: colors.textFaint, fontSize: font.sm },
  navRow: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.lg },
  engagement: { marginTop: spacing.md },
  navButton: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceAlt,
  },
  navButtonPrimary: { backgroundColor: colors.accent },
  navButtonDisabled: { backgroundColor: colors.surface },
  navButtonText: { color: '#fff', fontSize: font.md, fontWeight: '700' },
  upNext: {
    ...StyleSheet.absoluteFill,
    backgroundColor: colors.overlay,
    // Bottom-aligned so the top-left back button stays clear.
    justifyContent: 'flex-end',
    padding: spacing.lg,
    gap: spacing.md,
  },
  upNextLabel: { color: colors.textMuted, fontSize: font.sm, fontWeight: '700' },
  upNextRow: { flexDirection: 'row', gap: spacing.md, alignItems: 'center' },
  upNextThumb: {
    width: 112,
    height: 63,
    borderRadius: radius.sm,
    overflow: 'hidden',
    backgroundColor: colors.surfaceAlt,
  },
  upNextTitle: { flex: 1, color: colors.text, fontSize: font.md, fontWeight: '700' },
  upNextButtons: { flexDirection: 'row', gap: spacing.md },
});
