import { useCallback, useMemo, useState } from 'react';
import {
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useHome } from '../api/queries';
import type { HomeEpisode, Series } from '../api/types';
import { SeriesCard, SeriesCardSkeleton } from '../components/SeriesCard';
import { Skeleton } from '../components/Skeleton';
import { EmptyState, ErrorState } from '../components/StateViews';
import type { TabScreenProps } from '../navigation/types';
import { continueList, progressFraction, useProgress, type ProgressEntry } from '../store/progress';
import { font, makeStyles, radius, spacing, useColors } from '../theme';
import { formatDuration } from '../utils/format';
import { storedImage } from '../utils/imageSource';
import { confirmMature, CoverImage } from '../components/MatureCover';
import { useCanSeeMature } from '../store/auth';

const SERIES_CARD = 120;
const VIDEO_CARD = 220;
const COMIC_CARD = 128;

export function HomeScreen({ navigation }: TabScreenProps<'Home'>) {
  const styles = useStyles();
  const colors = useColors();
  const { width } = useWindowDimensions();
  const home = useHome();
  const entries = useProgress((s) => s.entries);
  const canSeeMature = useCanSeeMature();
  const continuing = useMemo(() => continueList(entries, 12, canSeeMature), [entries, canSeeMature]);

  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await home.refetch();
    setRefreshing(false);
  }, [home]);

  const openSeries = useCallback(
    (s: { id: string; title: string }) => navigation.navigate('SeriesDetails', { seriesId: s.id, title: s.title }),
    [navigation],
  );
  const openEpisode = useCallback(
    (ep: { id: string; contentType: 'comic' | 'video' }, initialPage?: number) =>
      ep.contentType === 'video'
        ? navigation.navigate('Video', { episodeId: ep.id })
        : navigation.navigate('Reader', { episodeId: ep.id, initialPage }),
    [navigation],
  );

  if (home.isError && !home.data) return <ErrorState message={home.error.message} onRetry={() => home.refetch()} />;

  const d = home.data;
  const nothing =
    d &&
    !continuing.length &&
    !d.featured.length &&
    !d.latestComics.length &&
    !d.latestVideos.length &&
    !d.popular.length;

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={onRefresh}
          tintColor={colors.accent}
          colors={[colors.accent]}
        />
      }
    >
      {!d ? (
        <HomeSkeleton width={width} />
      ) : nothing ? (
        <EmptyState title="Nothing here yet" body="New comics and videos will show up here." emoji="📚" />
      ) : (
        <>
          {d.featured.length > 0 && <Featured series={d.featured} width={width} onPress={openSeries} />}

          {continuing.length > 0 && (
            <Row title="Continue">
              <HList
                data={continuing}
                keyExtractor={(e) => e.episodeId}
                renderItem={(e) => (
                  <ContinueCard
                    entry={e}
                    onPress={() =>
                      openEpisode({ id: e.episodeId, contentType: e.contentType }, e.lastPage ?? undefined)
                    }
                  />
                )}
              />
            </Row>
          )}

          {d.latestComics.length > 0 && (
            <Row title="Latest comics">
              <HList
                data={d.latestComics}
                keyExtractor={(e) => e.id}
                renderItem={(e) => <ComicEpisodeCard episode={e} onPress={() => openEpisode(e)} />}
              />
            </Row>
          )}

          {d.latestVideos.length > 0 && (
            <Row title="Latest videos">
              <HList
                data={d.latestVideos}
                keyExtractor={(e) => e.id}
                renderItem={(e) => (
                  <VideoEpisodeCard
                    episode={e}
                    progress={progressFraction(entries[e.id])}
                    onPress={() => openEpisode(e)}
                  />
                )}
              />
            </Row>
          )}

          {d.popular.length > 0 && (
            <Row title="Popular">
              <SeriesRow series={d.popular} onPress={openSeries} />
            </Row>
          )}

          {d.genres.map((g) =>
            g.series.length ? (
              <Row key={g.genre} title={g.genre}>
                <SeriesRow series={g.series} onPress={openSeries} />
              </Row>
            ) : null,
          )}
        </>
      )}
    </ScrollView>
  );
}

function Row({ title, children }: { title: string; children: React.ReactNode }) {
  const styles = useStyles();
  return (
    <View style={styles.row}>
      <Text style={styles.rowTitle}>{title}</Text>
      {children}
    </View>
  );
}

function HList<T>(props: {
  data: T[];
  keyExtractor: (item: T) => string;
  renderItem: (item: T) => React.ReactElement;
}) {
  const styles = useStyles();
  return (
    <FlatList
      horizontal
      data={props.data}
      keyExtractor={props.keyExtractor}
      renderItem={({ item }) => props.renderItem(item)}
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.hlist}
    />
  );
}

function SeriesRow({ series, onPress }: { series: Series[]; onPress: (s: Series) => void }) {
  return (
    <HList
      data={series}
      keyExtractor={(s) => s.id}
      renderItem={(s) => <SeriesCard series={s} width={SERIES_CARD} onPress={() => onPress(s)} />}
    />
  );
}

function Featured({ series, width, onPress }: { series: Series[]; width: number; onPress: (s: Series) => void }) {
  const styles = useStyles();
  const cardWidth = Math.min(width - spacing.lg * 2, 520);
  return (
    <FlatList
      horizontal
      data={series}
      keyExtractor={(s) => s.id}
      showsHorizontalScrollIndicator={false}
      snapToInterval={cardWidth + spacing.md}
      decelerationRate="fast"
      contentContainerStyle={styles.hlist}
      renderItem={({ item }) => (
        <Pressable
          onPress={() => confirmMature(item, () => onPress(item))}
          style={({ pressed }) => pressed && { opacity: 0.9 }}
        >
          <View style={[styles.banner, { width: cardWidth, height: cardWidth * 0.5 }]}>
            {(item.bannerUrl ?? item.coverUrl) && (
              <CoverImage
                source={storedImage(item.bannerUrl ?? item.coverUrl)}
                style={StyleSheet.absoluteFill}
                contentFit="cover"
                transition={200}
                seriesId={item.id}
                isMature={item.isMature}
              />
            )}
            <View style={styles.bannerShade} />
            <View style={styles.bannerText}>
              <Text style={styles.bannerTitle} numberOfLines={1}>
                {item.title}
              </Text>
              <Text style={styles.bannerMeta} numberOfLines={1}>
                {[item.hasComics && 'Comics', item.hasVideos && 'Videos', ...item.genres.slice(0, 2)]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            </View>
          </View>
        </Pressable>
      )}
    />
  );
}

function ProgressBar({ value }: { value: number }) {
  const styles = useStyles();
  if (value <= 0) return null;
  return (
    <View style={styles.progressTrack}>
      <View style={[styles.progressFill, { width: `${Math.min(1, value) * 100}%` }]} />
    </View>
  );
}

function ContinueCard({ entry, onPress }: { entry: ProgressEntry; onPress: () => void }) {
  const styles = useStyles();
  const isVideo = entry.contentType === 'video';
  const detail = isVideo
    ? entry.durationSec
      ? `${formatDuration(Math.max(0, entry.durationSec - (entry.lastPositionSec ?? 0)))} left`
      : 'Video'
    : entry.totalPages
      ? `Page ${(entry.lastPage ?? 0) + 1} of ${entry.totalPages}`
      : 'Comic';
  return (
    <Pressable
      onPress={() => confirmMature({ id: entry.seriesId, isMature: entry.seriesIsMature }, onPress)}
      style={({ pressed }) => [{ width: VIDEO_CARD * 0.8 }, pressed && { opacity: 0.85 }]}
    >
      <View style={[styles.thumb, { height: VIDEO_CARD * 0.8 * 0.5625 }]}>
        {entry.thumbnailUrl && (
          <CoverImage
            source={storedImage(entry.thumbnailUrl)}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            seriesId={entry.seriesId}
            isMature={entry.seriesIsMature}
          />
        )}
        <View style={styles.kindBadge}>
          <Text style={styles.kindBadgeText}>{isVideo ? '▶ VIDEO' : 'COMIC'}</Text>
        </View>
        <ProgressBar value={progressFraction(entry)} />
      </View>
      <Text style={styles.cardTitle} numberOfLines={1}>
        {entry.seriesTitle}
      </Text>
      <Text style={styles.cardMeta} numberOfLines={1}>
        Ep {entry.number} · {detail}
      </Text>
    </Pressable>
  );
}

function ComicEpisodeCard({ episode, onPress }: { episode: HomeEpisode; onPress: () => void }) {
  const styles = useStyles();
  return (
    <Pressable
      onPress={() => confirmMature(episode.series, onPress)}
      style={({ pressed }) => [{ width: COMIC_CARD }, pressed && { opacity: 0.85 }]}
    >
      <View style={[styles.thumb, { height: COMIC_CARD * 1.33 }]}>
        {(episode.thumbnailUrl ?? episode.series.coverUrl) && (
          <CoverImage
            source={storedImage(episode.thumbnailUrl ?? episode.series.coverUrl)}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            transition={200}
            seriesId={episode.series.id}
            isMature={episode.series.isMature}
          />
        )}
      </View>
      <Text style={styles.cardTitle} numberOfLines={1}>
        {episode.series.title}
      </Text>
      <Text style={styles.cardMeta} numberOfLines={1}>
        Ep {episode.number} · {episode.title}
      </Text>
    </Pressable>
  );
}

function VideoEpisodeCard(props: { episode: HomeEpisode; progress: number; onPress: () => void }) {
  const styles = useStyles();
  const { episode } = props;
  const duration = episode.video?.durationSec;
  return (
    <Pressable
      onPress={() => confirmMature(episode.series, props.onPress)}
      style={({ pressed }) => [{ width: VIDEO_CARD }, pressed && { opacity: 0.85 }]}
    >
      <View style={[styles.thumb, { height: VIDEO_CARD * 0.5625 }]}>
        {(episode.thumbnailUrl ?? episode.series.coverUrl) && (
          <CoverImage
            source={storedImage(episode.thumbnailUrl ?? episode.series.coverUrl)}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            transition={200}
            seriesId={episode.series.id}
            isMature={episode.series.isMature}
          />
        )}
        {duration ? (
          <View style={styles.durationBadge}>
            <Text style={styles.durationText}>{formatDuration(duration)}</Text>
          </View>
        ) : null}
        <ProgressBar value={props.progress} />
      </View>
      <Text style={styles.cardTitle} numberOfLines={1}>
        {episode.series.title}
      </Text>
      <Text style={styles.cardMeta} numberOfLines={1}>
        Ep {episode.number} · {episode.title}
      </Text>
    </Pressable>
  );
}

function HomeSkeleton({ width }: { width: number }) {
  const styles = useStyles();
  const bannerWidth = Math.min(width - spacing.lg * 2, 520);
  return (
    <View style={{ gap: spacing.xl }}>
      <View style={styles.hlist}>
        <Skeleton style={{ width: bannerWidth, height: bannerWidth * 0.5, borderRadius: radius.lg }} />
      </View>
      {[0, 1].map((r) => (
        <View key={r} style={styles.row}>
          <Skeleton style={{ width: 140, height: 18, marginHorizontal: spacing.lg }} />
          <View style={[styles.hlist, { flexDirection: 'row' }]}>
            {[0, 1, 2].map((i) => (
              <SeriesCardSkeleton key={i} width={SERIES_CARD} />
            ))}
          </View>
        </View>
      ))}
    </View>
  );
}

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.bg },
    content: { paddingVertical: spacing.lg, gap: spacing.xl, flexGrow: 1 },
    row: { gap: spacing.md },
    rowTitle: { color: colors.text, fontSize: font.lg, fontWeight: '700', paddingHorizontal: spacing.lg },
    hlist: { paddingHorizontal: spacing.lg, gap: spacing.md },
    banner: {
      borderRadius: radius.lg,
      overflow: 'hidden',
      backgroundColor: colors.surfaceAlt,
      justifyContent: 'flex-end',
    },
    bannerShade: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.25)' },
    bannerText: { padding: spacing.lg, gap: 2 },
    bannerTitle: { color: '#fff', fontSize: font.xl, fontWeight: '800' },
    bannerMeta: { color: 'rgba(255,255,255,0.8)', fontSize: font.sm, fontWeight: '600' },
    thumb: { borderRadius: radius.md, overflow: 'hidden', backgroundColor: colors.surfaceAlt },
    cardTitle: { color: colors.text, fontSize: font.md, fontWeight: '600', marginTop: spacing.sm },
    cardMeta: { color: colors.textMuted, fontSize: font.xs, marginTop: 2 },
    durationBadge: {
      position: 'absolute',
      right: spacing.sm,
      bottom: spacing.sm,
      backgroundColor: colors.overlay,
      borderRadius: radius.sm,
      paddingHorizontal: 6,
      paddingVertical: 2,
    },
    durationText: { color: '#fff', fontSize: font.xs, fontWeight: '700' },
    kindBadge: {
      position: 'absolute',
      left: spacing.sm,
      top: spacing.sm,
      backgroundColor: colors.overlay,
      borderRadius: radius.sm,
      paddingHorizontal: 6,
      paddingVertical: 2,
    },
    kindBadgeText: { color: '#fff', fontSize: 10, fontWeight: '800', letterSpacing: 0.5 },
    progressTrack: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      height: 3,
      backgroundColor: 'rgba(255,255,255,0.25)',
    },
    progressFill: { height: 3, backgroundColor: colors.accent },
  }),
);
