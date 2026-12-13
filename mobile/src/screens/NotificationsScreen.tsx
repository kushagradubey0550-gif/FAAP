import Ionicons from '@expo/vector-icons/Ionicons';
import { useFocusEffect } from '@react-navigation/native';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import type { InboxItem } from '../api/types';
import { EmptyState, ErrorState } from '../components/StateViews';
import { openAppLink } from '../navigation/linking';
import type { ScreenProps } from '../navigation/types';
import { markInboxRead, useInbox } from '../services/inbox';
import { pushSupported } from '../services/push';
import { useAuth } from '../store/auth';
import { useInboxSeen } from '../store/inbox';
import { font, makeStyles, radius, spacing, useColors } from '../theme';
import { timeAgo } from '../utils/format';
import { storedImage } from '../utils/imageSource';
import { confirmMature, CoverImage } from '../components/MatureCover';

const ICON: Record<InboxItem['type'], React.ComponentProps<typeof Ionicons>['name']> = {
  new_episode: 'sparkles',
  new_series: 'albums',
  broadcast: 'megaphone',
};

/** New episodes of favorites, new series and announcements. */
export function NotificationsScreen({ navigation }: ScreenProps<'Notifications'>) {
  const styles = useStyles();
  const c = useColors();
  const qc = useQueryClient();
  const inbox = useInbox();
  const signedIn = useAuth((s) => !!s.refreshToken);
  // Unread state as it was when the screen opened, so the dots stay visible while reading.
  const [seenAtOpen] = useState(() => useInboxSeen.getState().seenAt);
  const [refreshing, setRefreshing] = useState(false);

  // Opening the inbox marks everything read (after it's loaded).
  useFocusEffect(
    useCallback(() => {
      if (inbox.data) void markInboxRead(qc);
    }, [inbox.data, qc]),
  );

  const isUnread = (i: InboxItem) => (signedIn ? !i.read : new Date(i.createdAt).getTime() > seenAtOpen);

  if (inbox.isError && !inbox.data)
    return <ErrorState message={inbox.error.message} onRetry={() => void inbox.refetch()} />;
  if (inbox.isPending) return <ActivityIndicator color={c.accent} style={{ marginTop: spacing.xxl }} />;

  return (
    <FlatList
      style={styles.container}
      contentContainerStyle={styles.content}
      data={inbox.data.items}
      keyExtractor={(i) => i.id}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await inbox.refetch();
            setRefreshing(false);
          }}
          tintColor={c.accent}
          colors={[c.accent]}
        />
      }
      ListHeaderComponent={
        !signedIn ? (
          <Pressable style={styles.banner} onPress={() => navigation.navigate('Login')}>
            <Ionicons name="notifications-outline" size={20} color={c.accent} />
            <Text style={styles.bannerText}>Sign in to hear about new episodes of your favorite series.</Text>
          </Pressable>
        ) : !pushSupported ? (
          <Text style={styles.note}>Push alerts need the installed app; in Expo Go, new episodes show up here.</Text>
        ) : undefined
      }
      ListEmptyComponent={
        <EmptyState
          title="Nothing new yet"
          body="New episodes of your favorites and new series will show up here."
          emoji="🔔"
        />
      }
      renderItem={({ item }) => (
        <Pressable
          onPress={() => confirmMature({ id: item.seriesId, isMature: item.isMature }, () => openAppLink(item.url))}
          style={({ pressed }) => [styles.row, pressed && { backgroundColor: c.surfaceAlt }]}
          accessibilityRole="button"
        >
          <View style={styles.thumb}>
            {item.imageUrl ? (
              <CoverImage
                source={storedImage(item.imageUrl)}
                style={StyleSheet.absoluteFill}
                contentFit="cover"
                cachePolicy="memory-disk"
                seriesId={item.seriesId}
                isMature={item.isMature}
                compact
              />
            ) : (
              <Ionicons name={ICON[item.type]} size={22} color={c.accent} />
            )}
          </View>
          <View style={styles.flex}>
            <Text style={styles.title} numberOfLines={1}>
              {item.title}
            </Text>
            {item.body ? (
              <Text style={styles.body} numberOfLines={2}>
                {item.body}
              </Text>
            ) : null}
            <Text style={styles.time}>{timeAgo(new Date(item.createdAt).getTime())}</Text>
          </View>
          {isUnread(item) && <View style={styles.dot} accessibilityLabel="Unread" />}
        </Pressable>
      )}
    />
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: c.bg },
    content: { padding: spacing.lg, gap: spacing.sm, flexGrow: 1 },
    flex: { flex: 1, gap: 2 },
    banner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      padding: spacing.md,
      borderRadius: radius.md,
      backgroundColor: c.accentSoft,
      marginBottom: spacing.sm,
    },
    bannerText: { flex: 1, color: c.text, fontSize: font.sm, lineHeight: 19 },
    note: { color: c.textFaint, fontSize: font.xs, marginBottom: spacing.sm },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      padding: spacing.md,
      borderRadius: radius.md,
      backgroundColor: c.surface,
    },
    thumb: {
      width: 48,
      height: 64,
      borderRadius: radius.sm,
      overflow: 'hidden',
      backgroundColor: c.surfaceAlt,
      alignItems: 'center',
      justifyContent: 'center',
    },
    title: { color: c.text, fontSize: font.md, fontWeight: '700' },
    body: { color: c.textMuted, fontSize: font.sm, lineHeight: 18 },
    time: { color: c.textFaint, fontSize: font.xs, marginTop: 2 },
    dot: { width: 9, height: 9, borderRadius: 5, backgroundColor: c.accent },
  }),
);
