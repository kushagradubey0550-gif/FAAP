import Ionicons from '@expo/vector-icons/Ionicons';
import { useLayoutEffect, useMemo } from 'react';
import { Alert, Pressable, SectionList, StyleSheet, Text, View } from 'react-native';
import { EmptyState } from '../components/StateViews';
import type { ScreenProps } from '../navigation/types';
import { cancelDownload, downloadEpisode, removeAllDownloads, removeDownload } from '../services/downloads';
import { totalDownloadedBytes, useDownloads, type DownloadItem } from '../store/downloads';
import { font, makeStyles, radius, spacing, useColors } from '../theme';
import { formatBytes, formatDuration } from '../utils/format';
import { confirmMature, CoverImage } from '../components/MatureCover';
import { useCanSeeMature } from '../store/auth';

/** Everything saved for offline reading/watching, grouped by series. */
export function DownloadsScreen({ navigation }: ScreenProps<'Downloads'>) {
  const styles = useStyles();
  const c = useColors();
  const items = useDownloads((s) => s.items);
  const total = totalDownloadedBytes(items);
  const canSeeMature = useCanSeeMature();

  const sections = useMemo(() => {
    const bySeries = new Map<string, { title: string; data: DownloadItem[] }>();
    for (const item of Object.values(items)) {
      // Mature downloads stay on the phone but are only listed while the account may see them.
      if (item.snapshot.series.isMature && !canSeeMature) continue;
      const key = item.snapshot.series.id;
      if (!bySeries.has(key)) bySeries.set(key, { title: item.snapshot.series.title, data: [] });
      bySeries.get(key)!.data.push(item);
    }
    for (const s of bySeries.values()) {
      s.data.sort(
        (a, b) => a.snapshot.contentType.localeCompare(b.snapshot.contentType) || a.snapshot.number - b.snapshot.number,
      );
    }
    return [...bySeries.values()].sort((a, b) => a.title.localeCompare(b.title));
  }, [items, canSeeMature]);

  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: sections.length
        ? () => (
            <Pressable
              hitSlop={10}
              onPress={() =>
                Alert.alert('Delete all downloads?', `Frees ${formatBytes(total)} on this device.`, [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Delete all', style: 'destructive', onPress: removeAllDownloads },
                ])
              }
            >
              <Text style={{ color: c.danger, fontWeight: '700', fontSize: font.md }}>Delete all</Text>
            </Pressable>
          )
        : undefined,
    });
  }, [navigation, sections.length, total, c.danger]);

  const open = (item: DownloadItem) => {
    if (item.status !== 'done') return;
    if (item.snapshot.contentType === 'video') navigation.navigate('Video', { episodeId: item.episodeId });
    else navigation.navigate('Reader', { episodeId: item.episodeId });
  };

  const menu = (item: DownloadItem) => {
    if (item.status === 'failed') {
      Alert.alert('Download failed', item.error ?? 'Try again?', [
        { text: 'Remove', style: 'destructive', onPress: () => removeDownload(item.episodeId) },
        {
          text: 'Try again',
          onPress: () => downloadEpisode(item.episodeId).catch((e: Error) => Alert.alert("Can't download", e.message)),
        },
      ]);
    } else if (item.status === 'done') {
      Alert.alert('Remove download?', `Frees ${formatBytes(item.bytes)}.`, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Remove', style: 'destructive', onPress: () => removeDownload(item.episodeId) },
      ]);
    } else {
      cancelDownload(item.episodeId);
    }
  };

  return (
    <SectionList
      style={styles.container}
      contentContainerStyle={styles.content}
      sections={sections}
      keyExtractor={(i) => i.episodeId}
      stickySectionHeadersEnabled={false}
      ListHeaderComponent={
        sections.length ? (
          <Text style={styles.summary}>
            {Object.keys(items).length} episode{Object.keys(items).length === 1 ? '' : 's'} · {formatBytes(total)} on
            this device. Downloads open without a connection.
          </Text>
        ) : undefined
      }
      ListEmptyComponent={
        <EmptyState
          title="No downloads"
          body="Tap the download icon next to an episode to read or watch it offline. YouTube videos can only be watched online."
          emoji="📥"
        />
      }
      renderSectionHeader={({ section }) => <Text style={styles.section}>{section.title}</Text>}
      renderItem={({ item }) => {
        const s = item.snapshot;
        const isVideo = s.contentType === 'video';
        const status =
          item.status === 'done'
            ? `${formatBytes(item.bytes)} · ${isVideo ? formatDuration(item.video?.durationSec ?? 0) : `${item.pages?.length ?? 0} pages`}`
            : item.status === 'failed'
              ? (item.error ?? 'Failed')
              : item.status === 'queued'
                ? 'Waiting…'
                : `Downloading… ${Math.round(item.progress * 100)}%`;
        return (
          <Pressable
            onPress={() => confirmMature(s.series, () => open(item))}
            style={({ pressed }) => [styles.row, pressed && { backgroundColor: c.surfaceAlt }]}
          >
            <View style={styles.thumb}>
              {item.thumbnailUri ? (
                <CoverImage
                  source={item.thumbnailUri}
                  style={StyleSheet.absoluteFill}
                  contentFit="cover"
                  seriesId={s.series.id}
                  isMature={s.series.isMature}
                  compact
                />
              ) : null}
              {isVideo && <Ionicons name="play" size={16} color="#fff" style={styles.play} />}
            </View>
            <View style={styles.flex}>
              <Text style={styles.ep}>
                {isVideo ? 'Video' : 'Episode'} {s.number}
              </Text>
              <Text style={styles.title} numberOfLines={1}>
                {s.title}
              </Text>
              <Text style={[styles.meta, item.status === 'failed' && { color: c.danger }]} numberOfLines={1}>
                {status}
              </Text>
              {item.status === 'downloading' && (
                <View style={styles.track}>
                  <View style={[styles.fill, { width: `${Math.round(item.progress * 100)}%` }]} />
                </View>
              )}
            </View>
            <Pressable
              onPress={() => menu(item)}
              hitSlop={10}
              accessibilityLabel={item.status === 'done' ? 'Remove download' : 'Cancel'}
            >
              <Ionicons
                name={item.status === 'done' ? 'trash-outline' : item.status === 'failed' ? 'refresh' : 'close'}
                size={20}
                color={c.textMuted}
              />
            </Pressable>
          </Pressable>
        );
      }}
    />
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: c.bg },
    content: { padding: spacing.lg, gap: spacing.sm, flexGrow: 1 },
    flex: { flex: 1, gap: 2 },
    summary: { color: c.textMuted, fontSize: font.sm, lineHeight: 19 },
    section: {
      color: c.textMuted,
      fontSize: font.xs,
      fontWeight: '800',
      letterSpacing: 1,
      textTransform: 'uppercase',
      marginTop: spacing.md,
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      padding: spacing.sm,
      borderRadius: radius.md,
      backgroundColor: c.surface,
    },
    thumb: {
      width: 96,
      height: 54,
      borderRadius: radius.sm,
      overflow: 'hidden',
      backgroundColor: c.surfaceAlt,
      alignItems: 'center',
      justifyContent: 'center',
    },
    play: { textShadowColor: 'rgba(0,0,0,0.6)', textShadowRadius: 4 },
    ep: { color: c.accent, fontSize: font.xs, fontWeight: '700' },
    title: { color: c.text, fontSize: font.md, fontWeight: '700' },
    meta: { color: c.textMuted, fontSize: font.xs },
    track: { height: 3, borderRadius: 2, backgroundColor: c.border, overflow: 'hidden', marginTop: 4 },
    fill: { height: 3, backgroundColor: c.accent },
  }),
);
