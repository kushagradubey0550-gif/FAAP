import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback, useMemo, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import type { ContentType } from '../api/types';
import { EmptyState } from '../components/StateViews';
import type { TabScreenProps } from '../navigation/types';
import { syncNow } from '../services/account';
import { useAuth, useCanSeeMature } from '../store/auth';
import { progressFraction, useProgress, type ProgressEntry } from '../store/progress';
import { font, makeStyles, radius, spacing, useColors } from '../theme';
import { formatDuration, timeAgo } from '../utils/format';
import { storedImage } from '../utils/imageSource';
import { confirmMature, CoverImage } from '../components/MatureCover';

const FILTERS: { key: ContentType | undefined; label: string }[] = [
  { key: undefined, label: 'All' },
  { key: 'comic', label: 'Comics' },
  { key: 'video', label: 'Videos' },
];

const THUMB_W = 112;

/** Everything read or watched, newest first (this device + the account when signed in). */
export function HistoryScreen({ navigation }: TabScreenProps<'History'>) {
  const styles = useStyles();
  const colors = useColors();
  const entries = useProgress((s) => s.entries);
  const signedIn = useAuth((s) => !!s.refreshToken);
  const canSeeMature = useCanSeeMature();
  const [filter, setFilter] = useState<ContentType | undefined>();

  const items = useMemo(
    () =>
      Object.values(entries)
        .filter((e) => (!filter || e.contentType === filter) && (canSeeMature || !e.seriesIsMature))
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [entries, filter, canSeeMature],
  );

  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await syncNow().catch(() => undefined);
    setRefreshing(false);
  }, []);

  const open = useCallback(
    (e: ProgressEntry) =>
      e.contentType === 'video'
        ? navigation.navigate('Video', { episodeId: e.episodeId })
        : navigation.navigate('Reader', { episodeId: e.episodeId, initialPage: e.completed ? 0 : (e.lastPage ?? 0) }),
    [navigation],
  );

  return (
    <FlatList
      style={styles.container}
      contentContainerStyle={styles.content}
      data={items}
      keyExtractor={(e) => e.episodeId}
      renderItem={({ item }) => <HistoryRow entry={item} onPress={() => open(item)} />}
      ItemSeparatorComponent={() => <View style={styles.separator} />}
      ListHeaderComponent={
        <View style={styles.header}>
          <View style={styles.chips}>
            {FILTERS.map((f) => {
              const active = filter === f.key;
              return (
                <Pressable
                  key={f.label}
                  onPress={() => setFilter(f.key)}
                  style={[styles.chip, active && styles.chipActive]}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>{f.label}</Text>
                </Pressable>
              );
            })}
          </View>
          {!signedIn && (
            <Pressable style={styles.banner} onPress={() => navigation.navigate('Login')}>
              <Ionicons name="sync-outline" size={20} color={colors.accent} />
              <Text style={styles.bannerText}>Sign in to continue where you left off on any device.</Text>
              <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
            </Pressable>
          )}
        </View>
      }
      ListEmptyComponent={
        <EmptyState
          title={filter ? `No ${filter === 'video' ? 'videos' : 'comics'} yet` : 'Nothing here yet'}
          body="Episodes you read or watch show up here."
          emoji="🕘"
          action={{ label: 'Browse series', onPress: () => navigation.navigate('Library') }}
        />
      }
      refreshControl={
        signedIn ? (
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.accent}
            colors={[colors.accent]}
          />
        ) : undefined
      }
    />
  );
}

function HistoryRow({ entry, onPress }: { entry: ProgressEntry; onPress: () => void }) {
  const styles = useStyles();
  const isVideo = entry.contentType === 'video';
  const fraction = progressFraction(entry);
  const detail = entry.completed
    ? isVideo
      ? 'Watched'
      : 'Read'
    : isVideo
      ? entry.durationSec
        ? `${formatDuration(Math.max(0, entry.durationSec - (entry.lastPositionSec ?? 0)))} left`
        : 'Started'
      : entry.totalPages
        ? `Page ${(entry.lastPage ?? 0) + 1} of ${entry.totalPages}`
        : 'Started';

  return (
    <Pressable
      onPress={() => confirmMature({ id: entry.seriesId, isMature: entry.seriesIsMature }, onPress)}
      style={({ pressed }) => [styles.row, pressed && { opacity: 0.85 }]}
    >
      <View style={styles.thumb}>
        {entry.thumbnailUrl ? (
          <CoverImage
            source={storedImage(entry.thumbnailUrl)}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            seriesId={entry.seriesId}
            isMature={entry.seriesIsMature}
            compact
          />
        ) : null}
        {isVideo && (
          <View style={styles.play}>
            <Ionicons name="play" size={14} color="#fff" />
          </View>
        )}
        <View style={styles.track}>
          <View style={[styles.fill, { width: `${Math.round(Math.min(1, fraction) * 100)}%` }]} />
        </View>
      </View>
      <View style={styles.info}>
        <Text style={styles.series} numberOfLines={1}>
          {entry.seriesTitle}
        </Text>
        <Text style={styles.title} numberOfLines={1}>
          Ep {entry.number}
          {entry.title ? ` · ${entry.title}` : ''}
        </Text>
        <Text style={[styles.meta, entry.completed && styles.done]} numberOfLines={1}>
          {detail} · {timeAgo(entry.updatedAt)}
        </Text>
      </View>
    </Pressable>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: c.bg },
    content: { padding: spacing.lg, paddingBottom: spacing.xxl, flexGrow: 1 },
    header: { gap: spacing.md, marginBottom: spacing.lg },
    chips: { flexDirection: 'row', gap: spacing.sm },
    chip: {
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.sm,
      borderRadius: radius.pill,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.border,
    },
    chipActive: { backgroundColor: c.accentSoft, borderColor: c.accent },
    chipText: { color: c.textMuted, fontSize: font.sm, fontWeight: '600' },
    chipTextActive: { color: c.accent },
    banner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      padding: spacing.md,
      borderRadius: radius.md,
      backgroundColor: c.accentSoft,
    },
    bannerText: { flex: 1, color: c.text, fontSize: font.sm, lineHeight: 19 },
    separator: { height: spacing.md },
    row: { flexDirection: 'row', gap: spacing.md, alignItems: 'center' },
    thumb: {
      width: THUMB_W,
      height: THUMB_W * 0.5625,
      borderRadius: radius.sm,
      overflow: 'hidden',
      backgroundColor: c.surfaceAlt,
    },
    play: {
      position: 'absolute',
      top: spacing.xs,
      left: spacing.xs,
      backgroundColor: c.overlay,
      borderRadius: radius.sm,
      padding: 3,
    },
    track: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 3, backgroundColor: 'rgba(255,255,255,0.25)' },
    fill: { height: 3, backgroundColor: c.accent },
    info: { flex: 1, gap: 2 },
    series: { color: c.text, fontSize: font.md, fontWeight: '700' },
    title: { color: c.textMuted, fontSize: font.sm },
    meta: { color: c.textFaint, fontSize: font.xs, marginTop: 2 },
    done: { color: c.success },
  }),
);
