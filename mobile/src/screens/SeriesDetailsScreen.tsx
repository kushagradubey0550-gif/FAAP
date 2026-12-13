import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback, useLayoutEffect, useMemo, useState } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSeries, useSeriesEpisodes } from '../api/queries';
import type { ContentType, EpisodeSummary } from '../api/types';
import { BannerFade } from '../components/BannerFade';
import { DownloadButton } from '../components/DownloadButton';
import { confirmMature, CoverImage } from '../components/MatureCover';
import { Skeleton } from '../components/Skeleton';
import { MoreLikeThis } from '../components/MoreLikeThis';
import { ErrorState } from '../components/StateViews';
import type { ScreenProps } from '../navigation/types';
import { setFavorite } from '../services/account';
import { useFavorites } from '../store/favorites';
import { progressFraction, useProgress, type ProgressEntry } from '../store/progress';
import { font, makeStyles, radius, spacing, useColors } from '../theme';
import { formatDate, formatDuration } from '../utils/format';
import { shareLink } from '../utils/share';
import { storedImage } from '../utils/imageSource';

export function SeriesDetailsScreen({ route, navigation }: ScreenProps<'SeriesDetails'>) {
  const styles = useStyles();
  const { seriesId } = route.params;
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [order, setOrder] = useState<'asc' | 'desc'>('desc');
  const [expanded, setExpanded] = useState(false);

  const series = useSeries(seriesId);
  const s = series.data;
  // Comics | Videos. Defaults to whichever exists; the switch only shows when both do.
  const [tabChoice, setTab] = useState<ContentType | null>(null);
  const tab: ContentType = tabChoice ?? (s && !s.hasComics && s.hasVideos ? 'video' : 'comic');
  const showTabs = !!s?.hasComics && !!s?.hasVideos;
  const episodes = useSeriesEpisodes(seriesId, order, tab, !!s);

  const entries = useProgress((st) => st.entries);
  // Most recent unfinished episode of this series in the current tab.
  const resume = useMemo(
    () =>
      Object.values(entries)
        .filter((e) => e.seriesId === seriesId && e.contentType === tab && !e.completed)
        .sort((a, b) => b.updatedAt - a.updatedAt)[0],
    [entries, seriesId, tab],
  );

  const isFavorite = useFavorites((st) => st.ids.includes(seriesId));
  const title = s?.title ?? route.params.title;
  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () => (
        <View style={styles.headerButtons}>
          <Pressable
            onPress={() => void shareLink({ kind: 'series', id: seriesId }, title ?? 'Check out this series')}
            hitSlop={10}
            style={styles.heart}
            accessibilityRole="button"
            accessibilityLabel="Share"
          >
            <Ionicons name="share-social-outline" size={21} color="#fff" />
          </Pressable>
          <Pressable
            onPress={() =>
              setFavorite(seriesId, !isFavorite).catch((err: Error) =>
                Alert.alert("Couldn't update favorites", err.message),
              )
            }
            hitSlop={10}
            style={styles.heart}
            accessibilityRole="button"
            accessibilityLabel={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
          >
            <Ionicons name={isFavorite ? 'heart' : 'heart-outline'} size={22} color={isFavorite ? '#ff5a6e' : '#fff'} />
          </Pressable>
        </View>
      ),
    });
  }, [navigation, seriesId, isFavorite, title, styles.heart, styles.headerButtons]);

  const openEpisode = useCallback(
    (ep: { id: string; contentType: ContentType }) =>
      ep.contentType === 'video'
        ? navigation.navigate('Video', { episodeId: ep.id })
        : navigation.navigate('Reader', { episodeId: ep.id }),
    [navigation],
  );

  if (series.isError) return <ErrorState message={series.error.message} onRetry={() => series.refetch()} />;

  const list = episodes.data ?? [];
  // "Start" = lowest episode number regardless of the list order.
  const first = list.length ? (order === 'asc' ? list[0] : list[list.length - 1]) : undefined;
  const verb = tab === 'video' ? 'watching' : 'reading';
  const cta: { label: string; target?: { id: string; contentType: ContentType } } = resume
    ? { label: `Continue ${verb} · Ep ${resume.number}`, target: { id: resume.episodeId, contentType: tab } }
    : first
      ? { label: `Start ${verb} · Ep ${first.number}`, target: first }
      : { label: episodes.isPending ? ' ' : 'No episodes yet' };
  const bannerHeight = Math.min(width * 0.62, 320) + insets.top;
  const coverWidth = Math.min(width * 0.3, 140);

  const header = (
    <View>
      <View style={{ height: bannerHeight }}>
        {s?.bannerUrl || s?.coverUrl ? (
          <CoverImage
            source={storedImage(s.bannerUrl ?? s.coverUrl)}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            blurRadius={s.bannerUrl ? 0 : 20}
            seriesId={s.id}
            isMature={s.isMature}
            compact
          />
        ) : (
          <Skeleton style={[StyleSheet.absoluteFill, { borderRadius: 0 }]} />
        )}
        <BannerFade />
      </View>

      <View style={[styles.headRow, { marginTop: -coverWidth * 0.75 }]}>
        <Pressable
          onPress={() => s && confirmMature(s)}
          disabled={!s?.isMature}
          style={[styles.cover, { width: coverWidth, height: coverWidth * 1.5 }]}
        >
          {s?.coverUrl ? (
            <CoverImage
              source={storedImage(s.coverUrl)}
              style={StyleSheet.absoluteFill}
              contentFit="cover"
              seriesId={s.id}
              isMature={s.isMature}
            />
          ) : (
            <Skeleton style={StyleSheet.absoluteFill} />
          )}
        </Pressable>
        <View style={styles.headText}>
          {s ? (
            <>
              <Text style={styles.title}>{s.title}</Text>
              <Text style={styles.meta}>
                {s.isMature ? '18+ · ' : ''}
                {s.status[0]!.toUpperCase() + s.status.slice(1)} · {s.episodeCount} episodes
              </Text>
              <Text style={styles.meta}>
                {[s.hasComics && 'Comics', s.hasVideos && 'Videos'].filter(Boolean).join(' + ')}
              </Text>
              {s.hasComics && (
                <Text style={styles.meta}>
                  {s.readingMode === 'vertical' ? 'Vertical scroll' : 'Page by page'}
                  {s.readingMode === 'horizontal' && s.readingDirection === 'rtl' ? ' · Right to left' : ''}
                </Text>
              )}
            </>
          ) : (
            <>
              <Skeleton style={{ height: 24, width: '80%' }} />
              <Skeleton style={{ height: 14, width: '50%' }} />
            </>
          )}
        </View>
      </View>

      <View style={styles.body}>
        {s && s.genres.length > 0 && (
          <View style={styles.genres}>
            {s.genres.map((g) => (
              <View key={g} style={styles.genre}>
                <Text style={styles.genreText}>{g}</Text>
              </View>
            ))}
          </View>
        )}
        {s?.description ? (
          <Pressable onPress={() => setExpanded((e) => !e)}>
            <Text style={styles.description} numberOfLines={expanded ? undefined : 3}>
              {s.description}
            </Text>
          </Pressable>
        ) : null}

        {showTabs && (
          <View style={styles.segment}>
            {(['comic', 'video'] as const).map((t) => (
              <Pressable
                key={t}
                onPress={() => setTab(t)}
                style={[styles.segmentItem, tab === t && styles.segmentItemActive]}
              >
                <Text style={[styles.segmentText, tab === t && styles.segmentTextActive]}>
                  {t === 'comic' ? 'Comics' : 'Videos'}
                </Text>
              </Pressable>
            ))}
          </View>
        )}

        <Pressable
          disabled={!cta.target}
          onPress={() => cta.target && openEpisode(cta.target)}
          style={({ pressed }) => [styles.cta, !cta.target && styles.ctaDisabled, pressed && { opacity: 0.85 }]}
        >
          <Text style={styles.ctaText}>{cta.label}</Text>
        </Pressable>

        <View style={styles.listHeader}>
          <Text style={styles.sectionTitle}>{tab === 'video' ? 'Videos' : 'Episodes'}</Text>
          <Pressable onPress={() => setOrder((o) => (o === 'asc' ? 'desc' : 'asc'))} hitSlop={10}>
            <Text style={styles.orderToggle}>{order === 'desc' ? 'Newest first ↓' : 'Oldest first ↑'}</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );

  return (
    <FlatList
      style={styles.container}
      data={list}
      keyExtractor={(e) => e.id}
      ListHeaderComponent={header}
      renderItem={({ item }) => (
        <EpisodeRow
          episode={item}
          progress={entries[item.id]}
          mature={s?.isMature}
          onPress={() => confirmMature({ id: seriesId, isMature: s?.isMature }, () => openEpisode(item))}
        />
      )}
      ItemSeparatorComponent={() => <View style={styles.separator} />}
      ListEmptyComponent={
        episodes.isPending ? (
          <View style={styles.body}>
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} style={{ height: 64, marginBottom: spacing.md }} />
            ))}
          </View>
        ) : episodes.isError ? (
          <ErrorState message={episodes.error.message} onRetry={() => episodes.refetch()} />
        ) : (
          <Text style={styles.empty}>Episodes are on the way.</Text>
        )
      }
      ListFooterComponent={<MoreLikeThis seriesId={seriesId} />}
      contentContainerStyle={{ paddingBottom: insets.bottom + spacing.xxl }}
    />
  );
}

function EpisodeRow(props: {
  episode: EpisodeSummary;
  progress?: ProgressEntry;
  mature?: boolean;
  onPress: () => void;
}) {
  const styles = useStyles();
  const colors = useColors();
  const { episode, progress } = props;
  const isVideo = episode.contentType === 'video';
  const fraction = progressFraction(progress);
  const size = isVideo
    ? episode.video?.durationSec
      ? formatDuration(episode.video.durationSec)
      : 'Video'
    : `${episode.pageCount} pages`;
  const done = progress?.completed ? (isVideo ? ' · Watched' : ' · Read') : '';
  return (
    <Pressable
      onPress={props.onPress}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.surface }]}
    >
      <View style={styles.thumb}>
        {episode.thumbnailUrl && (
          <CoverImage
            source={storedImage(episode.thumbnailUrl)}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            seriesId={episode.seriesId}
            isMature={props.mature}
            compact
          />
        )}
        {isVideo && <Text style={styles.playGlyph}>▶</Text>}
        {fraction > 0 && (
          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: `${Math.min(1, fraction) * 100}%` }]} />
          </View>
        )}
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={styles.epNumber}>Episode {episode.number}</Text>
        <Text style={styles.epTitle} numberOfLines={1}>
          {episode.title}
        </Text>
        <Text style={styles.epMeta}>
          {size}
          {episode.publishedAt ? ` · ${formatDate(episode.publishedAt)}` : ''}
          {done}
        </Text>
      </View>
      <DownloadButton episode={episode} />
    </Pressable>
  );
}

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.bg },
    headerButtons: { flexDirection: 'row', gap: spacing.sm },
    heart: {
      width: 38,
      height: 38,
      borderRadius: 19,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: 'rgba(0, 0, 0, 0.45)',
    },
    headRow: { flexDirection: 'row', paddingHorizontal: spacing.lg, gap: spacing.lg, alignItems: 'flex-end' },
    cover: {
      borderRadius: radius.md,
      overflow: 'hidden',
      backgroundColor: colors.surfaceAlt,
      borderWidth: 2,
      borderColor: colors.bg,
    },
    headText: { flex: 1, gap: spacing.xs, paddingBottom: spacing.xs },
    title: { color: colors.text, fontSize: font.xl, fontWeight: '800' },
    meta: { color: colors.textMuted, fontSize: font.sm },
    body: { paddingHorizontal: spacing.lg, paddingTop: spacing.lg, gap: spacing.lg },
    genres: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
    genre: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: radius.pill,
      paddingHorizontal: spacing.md,
      paddingVertical: 4,
    },
    genreText: { color: colors.textMuted, fontSize: font.xs, fontWeight: '600' },
    description: { color: colors.textMuted, fontSize: font.md, lineHeight: 22 },
    cta: {
      backgroundColor: colors.accent,
      borderRadius: radius.pill,
      paddingVertical: spacing.md + 2,
      alignItems: 'center',
    },
    ctaDisabled: { backgroundColor: colors.surfaceAlt },
    ctaText: { color: '#fff', fontSize: font.md, fontWeight: '800' },
    listHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: spacing.sm },
    sectionTitle: { color: colors.text, fontSize: font.lg, fontWeight: '700' },
    orderToggle: { color: colors.accent, fontSize: font.sm, fontWeight: '600' },
    row: {
      flexDirection: 'row',
      gap: spacing.md,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.md,
      alignItems: 'center',
    },
    thumb: {
      width: 96,
      height: 54,
      borderRadius: radius.sm,
      overflow: 'hidden',
      backgroundColor: colors.surfaceAlt,
      alignItems: 'center',
      justifyContent: 'center',
    },
    playGlyph: { color: '#fff', fontSize: 18, textShadowColor: '#000', textShadowRadius: 6 },
    progressTrack: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      height: 3,
      backgroundColor: 'rgba(255,255,255,0.25)',
    },
    progressFill: { height: 3, backgroundColor: colors.accent },
    segment: {
      flexDirection: 'row',
      backgroundColor: colors.surface,
      borderRadius: radius.pill,
      padding: 4,
      borderWidth: 1,
      borderColor: colors.border,
    },
    segmentItem: { flex: 1, alignItems: 'center', paddingVertical: spacing.sm, borderRadius: radius.pill },
    segmentItemActive: { backgroundColor: colors.accentSoft },
    segmentText: { color: colors.textMuted, fontSize: font.md, fontWeight: '700' },
    segmentTextActive: { color: colors.accent },
    epNumber: { color: colors.accent, fontSize: font.xs, fontWeight: '700' },
    epTitle: { color: colors.text, fontSize: font.md, fontWeight: '600' },
    epMeta: { color: colors.textFaint, fontSize: font.xs },
    separator: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: colors.border,
      marginLeft: spacing.lg + 96 + spacing.md,
    },
    empty: { color: colors.textMuted, textAlign: 'center', padding: spacing.xxl },
  }),
);
