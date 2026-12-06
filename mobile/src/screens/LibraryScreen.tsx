import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { useGenres, useSeriesList, type SeriesFilters } from '../api/queries';
import type { ContentType, Series, SeriesStatus } from '../api/types';
import { SeriesCard, SeriesCardSkeleton } from '../components/SeriesCard';
import { EmptyState, ErrorState } from '../components/StateViews';
import type { TabScreenProps } from '../navigation/types';
import { font, makeStyles, radius, spacing, useColors } from '../theme';

const SORTS: { key: SeriesFilters['sort']; label: string }[] = [
  { key: 'latest', label: 'Latest' },
  { key: 'popular', label: 'Popular' },
  { key: 'az', label: 'A–Z' },
];
const TYPES: { key: ContentType | undefined; label: string }[] = [
  { key: undefined, label: 'All' },
  { key: 'comic', label: 'Comics' },
  { key: 'video', label: 'Videos' },
];
const STATUSES: { key: SeriesStatus | undefined; label: string }[] = [
  { key: undefined, label: 'Any status' },
  { key: 'ongoing', label: 'Ongoing' },
  { key: 'completed', label: 'Completed' },
  { key: 'hiatus', label: 'Hiatus' },
];

const GAP = spacing.md;
const PADDING = spacing.lg;
const SEARCH_DEBOUNCE_MS = 300;

/** Browse + search: title search, type / status / genre filters and sort. */
export function LibraryScreen({ navigation }: TabScreenProps<'Library'>) {
  const styles = useStyles();
  const colors = useColors();
  const { width } = useWindowDimensions();

  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<SeriesFilters['sort']>('latest');
  const [type, setType] = useState<ContentType | undefined>();
  const [status, setStatus] = useState<SeriesStatus | undefined>();
  const [genre, setGenre] = useState<string | undefined>();
  const [showFilters, setShowFilters] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setSearch(text.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [text]);

  const filters = useMemo<SeriesFilters>(
    () => ({ sort, search: search || undefined, type, status, genre }),
    [sort, search, type, status, genre],
  );
  const query = useSeriesList(filters);
  const genres = useGenres();
  const activeFilters = [status, genre].filter(Boolean).length;

  // Responsive grid: ~160pt per card, at least 2 columns.
  const columns = Math.max(2, Math.floor((width - PADDING * 2 + GAP) / (160 + GAP)));
  const cardWidth = (width - PADDING * 2 - GAP * (columns - 1)) / columns;

  const items = useMemo(() => query.data?.pages.flatMap((p) => p.data) ?? [], [query.data]);
  const total = query.data?.pages[0]?.pagination?.total;
  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([query.refetch(), genres.refetch()]);
    setRefreshing(false);
  }, [query, genres]);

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

  const clearFilters = () => {
    setStatus(undefined);
    setGenre(undefined);
  };

  const header = (
    <View style={styles.header}>
      <View style={styles.searchRow}>
        <View style={styles.searchBox}>
          <Ionicons name="search" size={18} color={colors.textMuted} />
          <TextInput
            value={text}
            onChangeText={setText}
            placeholder="Search titles"
            placeholderTextColor={colors.textFaint}
            style={styles.searchInput}
            returnKeyType="search"
            autoCorrect={false}
          />
          {text ? (
            <Pressable onPress={() => setText('')} hitSlop={10} accessibilityLabel="Clear search">
              <Ionicons name="close-circle" size={18} color={colors.textMuted} />
            </Pressable>
          ) : null}
        </View>
        <Pressable
          onPress={() => setShowFilters((v) => !v)}
          style={[styles.filterButton, (showFilters || activeFilters > 0) && styles.filterButtonActive]}
          accessibilityLabel="Filters"
        >
          <Ionicons name="options-outline" size={20} color={activeFilters ? colors.accent : colors.text} />
          {activeFilters > 0 && <Text style={styles.filterCount}>{activeFilters}</Text>}
        </Pressable>
      </View>

      <Chips options={TYPES} value={type} onChange={setType} />

      {showFilters && (
        <View style={styles.filters}>
          <Chips options={STATUSES} value={status} onChange={setStatus} />
          {!!genres.data?.length && (
            <Chips
              options={[{ key: undefined, label: 'All genres' }, ...genres.data.map((g) => ({ key: g.genre, label: g.genre }))]}
              value={genre}
              onChange={setGenre}
            />
          )}
          {activeFilters > 0 && (
            <Pressable onPress={clearFilters} hitSlop={8}>
              <Text style={styles.clear}>Clear filters</Text>
            </Pressable>
          )}
        </View>
      )}

      <View style={styles.sortRow}>
        <Text style={styles.count}>{total !== undefined ? `${total} series` : ' '}</Text>
        <View style={styles.sorts}>
          {SORTS.map((s) => (
            <Pressable key={s.key} onPress={() => setSort(s.key)} hitSlop={6}>
              <Text style={[styles.sortText, sort === s.key && styles.sortTextActive]}>{s.label}</Text>
            </Pressable>
          ))}
        </View>
      </View>
    </View>
  );

  if (query.isError && !items.length) {
    return <ErrorState message={query.error.message} onRetry={() => query.refetch()} />;
  }

  return (
    <FlatList
      key={columns} // numColumns can't change on the fly
      style={styles.container}
      contentContainerStyle={styles.content}
      data={query.isPending ? [] : items}
      keyExtractor={(s) => s.id}
      numColumns={columns}
      columnWrapperStyle={{ gap: GAP }}
      renderItem={renderItem}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      ListHeaderComponent={header}
      ListEmptyComponent={
        query.isPending ? (
          <View style={[styles.skeletonGrid, { gap: GAP }]}>
            {Array.from({ length: columns * 2 }, (_, i) => (
              <SeriesCardSkeleton key={i} width={cardWidth} />
            ))}
          </View>
        ) : search || type || activeFilters ? (
          <EmptyState
            title="No matches"
            body="Try a different title or fewer filters."
            emoji="🔎"
            action={activeFilters ? { label: 'Clear filters', onPress: clearFilters } : undefined}
          />
        ) : (
          <EmptyState title="Nothing here yet" body="New series will show up here." emoji="📚" />
        )
      }
      ListFooterComponent={
        query.isFetchingNextPage ? (
          <View style={[styles.skeletonGrid, { gap: GAP, marginTop: GAP }]}>
            {Array.from({ length: columns }, (_, i) => (
              <SeriesCardSkeleton key={i} width={cardWidth} />
            ))}
          </View>
        ) : undefined
      }
      onEndReachedThreshold={0.5}
      onEndReached={() => query.hasNextPage && !query.isFetchingNextPage && query.fetchNextPage()}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} colors={[colors.accent]} />
      }
    />
  );
}

function Chips<K extends string | undefined>(props: {
  options: { key: K; label: string }[];
  value: K;
  onChange: (k: K) => void;
}) {
  const styles = useStyles();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
      {props.options.map((o) => {
        const active = props.value === o.key;
        return (
          <Pressable key={o.key ?? 'all'} onPress={() => props.onChange(o.key)} style={[styles.chip, active && styles.chipActive]}>
            <Text style={[styles.chipText, active && styles.chipTextActive]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.bg },
    content: { padding: PADDING, gap: spacing.xl, paddingBottom: spacing.xxl, flexGrow: 1 },
    header: { gap: spacing.md },
    searchRow: { flexDirection: 'row', gap: spacing.sm },
    searchBox: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: radius.pill,
      paddingHorizontal: spacing.md,
      height: 44,
    },
    searchInput: { flex: 1, color: colors.text, fontSize: font.md, paddingVertical: 0 },
    filterButton: {
      width: 44,
      height: 44,
      borderRadius: 22,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
    },
    filterButtonActive: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
    filterCount: {
      position: 'absolute',
      top: -2,
      right: -2,
      minWidth: 18,
      height: 18,
      borderRadius: 9,
      backgroundColor: colors.accent,
      color: colors.onAccent,
      fontSize: 11,
      fontWeight: '800',
      textAlign: 'center',
      lineHeight: 18,
      overflow: 'hidden',
    },
    filters: { gap: spacing.sm },
    chips: { gap: spacing.sm },
    chip: {
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.sm,
      borderRadius: radius.pill,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
    },
    chipActive: { backgroundColor: colors.accentSoft, borderColor: colors.accent },
    chipText: { color: colors.textMuted, fontSize: font.sm, fontWeight: '600' },
    chipTextActive: { color: colors.accent },
    clear: { color: colors.accent, fontSize: font.sm, fontWeight: '700' },
    sortRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    count: { color: colors.textFaint, fontSize: font.sm },
    sorts: { flexDirection: 'row', gap: spacing.lg },
    sortText: { color: colors.textMuted, fontSize: font.sm, fontWeight: '600' },
    sortTextActive: { color: colors.accent, fontWeight: '800' },
    skeletonGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  }),
);
