import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSeriesByIds } from '../api/queries';
import type { Series } from '../api/types';
import { SeriesCard, SeriesCardSkeleton } from '../components/SeriesCard';
import { EmptyState, ErrorState } from '../components/StateViews';
import type { TabScreenProps } from '../navigation/types';
import { syncNow } from '../services/account';
import { useAuth } from '../store/auth';
import { useFavorites } from '../store/favorites';
import { font, makeStyles, radius, spacing, useColors } from '../theme';

const GAP = spacing.md;
const PADDING = spacing.lg;

/** Favorited series, newest first. Works for guests (kept on the device) and syncs when signed in. */
export function FavoritesScreen({ navigation }: TabScreenProps<'Favorites'>) {
  const styles = useStyles();
  const colors = useColors();
  const { width } = useWindowDimensions();
  const ids = useFavorites((s) => s.ids);
  const signedIn = useAuth((s) => !!s.refreshToken);
  const query = useSeriesByIds(ids);

  const columns = Math.max(2, Math.floor((width - PADDING * 2 + GAP) / (160 + GAP)));
  const cardWidth = (width - PADDING * 2 - GAP * (columns - 1)) / columns;

  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await syncNow().catch(() => undefined);
    await query.refetch();
    setRefreshing(false);
  }, [query]);

  const renderItem = useCallback(
    ({ item }: { item: Series }) => (
      <SeriesCard
        series={item}
        width={cardWidth}
        onPress={() => navigation.navigate('SeriesDetails', { seriesId: item.id, title: item.title })}
      />
    ),
    [cardWidth, navigation],
  );

  const guestBanner = signedIn ? undefined : (
    <Pressable style={styles.banner} onPress={() => navigation.navigate('Login')}>
      <Ionicons name="cloud-upload-outline" size={22} color={colors.accent} />
      <Text style={styles.bannerText}>Sign in to keep your favorites on all your devices.</Text>
      <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
    </Pressable>
  );

  if (query.isError && !query.data) {
    return <ErrorState message={query.error.message} onRetry={() => query.refetch()} />;
  }

  // Series that were unpublished drop out of the list; keep only what the server returned.
  const items = ids.length ? (query.data ?? []) : [];
  const loading = ids.length > 0 && query.isPending;

  return (
    <FlatList
      key={columns}
      style={styles.container}
      contentContainerStyle={styles.content}
      data={items}
      keyExtractor={(s) => s.id}
      numColumns={columns}
      columnWrapperStyle={{ gap: GAP }}
      renderItem={renderItem}
      ListHeaderComponent={guestBanner}
      ListEmptyComponent={
        loading ? (
          <View style={[styles.grid, { gap: GAP }]}>
            {Array.from({ length: Math.min(ids.length, columns * 2) }, (_, i) => (
              <SeriesCardSkeleton key={i} width={cardWidth} />
            ))}
          </View>
        ) : (
          <EmptyState
            title="No favorites yet"
            body="Tap the heart on a series to save it here."
            emoji="💛"
            action={{ label: 'Browse series', onPress: () => navigation.navigate('Library') }}
          />
        )
      }
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} colors={[colors.accent]} />
      }
    />
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: c.bg },
    content: { padding: PADDING, gap: spacing.xl, paddingBottom: spacing.xxl, flexGrow: 1 },
    grid: { flexDirection: 'row', flexWrap: 'wrap' },
    banner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      padding: spacing.md,
      borderRadius: radius.md,
      backgroundColor: c.accentSoft,
    },
    bannerText: { flex: 1, color: c.text, fontSize: font.sm, lineHeight: 19 },
  }),
);
