import Ionicons from '@expo/vector-icons/Ionicons';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import type { EpisodeSummary } from '../api/types';
import { cancelDownload, downloadEpisode, removeDownload } from '../services/downloads';
import { useDownloads } from '../store/downloads';
import { font, spacing, useColors } from '../theme';
import { formatBytes } from '../utils/format';

/**
 * Download control for an episode row: size → progress → saved. Nothing for YouTube videos,
 * which can only be watched online.
 */
export function DownloadButton({ episode }: { episode: EpisodeSummary }) {
  const c = useColors();
  const item = useDownloads((s) => s.items[episode.id]);
  if (episode.downloadBytes === null && !item) return null;

  const start = () =>
    downloadEpisode(episode.id).catch((err: Error) => Alert.alert("Can't download", err.message));

  let icon: React.ReactNode;
  let label: string;
  let onPress: () => void;
  let a11y: string;
  if (!item) {
    icon = <Ionicons name="arrow-down-circle-outline" size={24} color={c.textMuted} />;
    label = episode.downloadBytes ? formatBytes(episode.downloadBytes) : '';
    onPress = start;
    a11y = `Download${label ? `, ${label}` : ''}`;
  } else if (item.status === 'done') {
    icon = <Ionicons name="checkmark-circle" size={24} color={c.success} />;
    label = formatBytes(item.bytes);
    a11y = 'Downloaded. Remove download';
    onPress = () =>
      Alert.alert('Remove download?', `Frees ${formatBytes(item.bytes)}. You can still ${episode.contentType === 'video' ? 'watch' : 'read'} it online.`, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Remove', style: 'destructive', onPress: () => removeDownload(episode.id) },
      ]);
  } else if (item.status === 'failed') {
    icon = <Ionicons name="alert-circle-outline" size={24} color={c.danger} />;
    label = 'Retry';
    a11y = `Download failed: ${item.error ?? ''} Retry`;
    onPress = start;
  } else {
    icon =
      item.status === 'queued' ? (
        <ActivityIndicator size="small" color={c.textMuted} />
      ) : (
        <ProgressRing progress={item.progress} color={c.accent} track={c.border} />
      );
    label = item.status === 'queued' ? 'Waiting' : `${Math.round(item.progress * 100)}%`;
    a11y = `Downloading ${label}. Cancel`;
    onPress = () => cancelDownload(episode.id);
  }

  return (
    <Pressable onPress={onPress} hitSlop={8} style={styles.button} accessibilityRole="button" accessibilityLabel={a11y}>
      <View style={styles.icon}>{icon}</View>
      {label ? <Text style={[styles.label, { color: c.textFaint }]}>{label}</Text> : null}
    </Pressable>
  );
}

/** Cancel icon over a thin determinate bar. */
function ProgressRing({ progress, color, track }: { progress: number; color: string; track: string }) {
  return (
    <View style={styles.progressWrap}>
      <Ionicons name="close-circle-outline" size={22} color={color} />
      <View style={[styles.bar, { backgroundColor: track }]}>
        <View style={[styles.barFill, { backgroundColor: color, width: `${Math.round(Math.max(0.04, progress) * 100)}%` }]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  button: { alignItems: 'center', minWidth: 52, gap: 2, paddingLeft: spacing.sm },
  icon: { height: 26, justifyContent: 'center' },
  label: { fontSize: font.xs - 1, fontVariant: ['tabular-nums'] },
  progressWrap: { alignItems: 'center', gap: 2 },
  bar: { width: 28, height: 3, borderRadius: 2, overflow: 'hidden' },
  barFill: { height: 3, borderRadius: 2 },
});
