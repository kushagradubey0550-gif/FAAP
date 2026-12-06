import Ionicons from '@expo/vector-icons/Ionicons';
import { FlatList, RefreshControl, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import type { Badge } from '../api/types';
import { Skeleton } from '../components/Skeleton';
import { ErrorState } from '../components/StateViews';
import { useBadges } from '../services/streak';
import { font, makeStyles, radius, spacing, useColors } from '../theme';
import { badgeIcon } from '../utils/badgeIcons';

const COLUMN_MIN = 150;

/** Reading streak, stats, and every badge (earned in color, the rest with progress). */
export function BadgesScreen() {
  const styles = useStyles();
  const c = useColors();
  const { width } = useWindowDimensions();
  const columns = Math.max(2, Math.floor((width - spacing.lg * 2) / COLUMN_MIN));
  const badges = useBadges();

  if (badges.isError && !badges.data)
    return <ErrorState message={(badges.error as Error).message} onRetry={() => void badges.refetch()} />;
  const d = badges.data;
  const earned = d?.badges.filter((b) => b.earned).length ?? 0;

  return (
    <FlatList
      key={columns}
      style={styles.container}
      contentContainerStyle={styles.content}
      data={d?.badges ?? []}
      keyExtractor={(b) => b.key}
      numColumns={columns}
      columnWrapperStyle={styles.row}
      refreshControl={
        <RefreshControl refreshing={badges.isRefetching} onRefresh={() => void badges.refetch()} tintColor={c.accent} />
      }
      ListHeaderComponent={
        d ? (
          <View style={styles.header}>
            <View style={styles.streakCard}>
              <Ionicons name="flame" size={40} color={d.streak.current ? c.accent : c.textFaint} />
              <View style={{ flex: 1 }}>
                <Text style={styles.streakValue}>
                  {d.streak.current} day{d.streak.current === 1 ? '' : 's'}
                </Text>
                <Text style={styles.muted}>
                  {d.streak.current
                    ? 'Current streak. Read or watch something tomorrow to keep it going.'
                    : 'Read or watch something today to start a streak.'}
                </Text>
              </View>
            </View>
            <View style={styles.stats}>
              <Stat label="Best streak" value={d.streak.longest} />
              <Stat label="Episodes finished" value={d.stats.episodesCompleted} />
              <Stat label="Badges" value={`${earned}/${d.badges.length}`} />
            </View>
          </View>
        ) : (
          <View style={styles.header}>
            <Skeleton style={{ height: 96, borderRadius: radius.lg }} />
            <Skeleton style={{ height: 64, borderRadius: radius.md }} />
          </View>
        )
      }
      renderItem={({ item }) => <BadgeCard badge={item} columns={columns} />}
    />
  );
}

function Stat({ label, value }: { label: string; value: number | string }) {
  const styles = useStyles();
  return (
    <View style={styles.stat}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

function BadgeCard({ badge, columns }: { badge: Badge; columns: number }) {
  const styles = useStyles();
  const c = useColors();
  const pct = badge.target ? badge.current / badge.target : 0;
  return (
    <View
      style={[styles.badge, { flexBasis: `${100 / columns - 2}%` }]}
      accessible
      accessibilityLabel={`${badge.title}. ${badge.description}. ${badge.earned ? 'Earned' : `${badge.current} of ${badge.target}`}`}
    >
      <View style={[styles.icon, badge.earned ? { backgroundColor: c.accent } : styles.iconLocked]}>
        <Ionicons name={badgeIcon(badge.key)} size={26} color={badge.earned ? c.onAccent : c.textFaint} />
      </View>
      <Text style={[styles.badgeTitle, !badge.earned && { color: c.textMuted }]} numberOfLines={1}>
        {badge.title}
      </Text>
      <Text style={styles.badgeDesc} numberOfLines={2}>
        {badge.description}
      </Text>
      {badge.earned ? (
        <Text style={styles.earned}>
          <Ionicons name="checkmark-circle" size={12} color={c.success} /> Earned
          {badge.earnedAt ? ` ${new Date(badge.earnedAt).toLocaleDateString()}` : ''}
        </Text>
      ) : badge.target > 1 ? (
        <View style={styles.progressWrap}>
          <View style={styles.track}>
            <View style={[styles.fill, { width: `${Math.round(pct * 100)}%` }]} />
          </View>
          <Text style={styles.progressText}>
            {badge.current}/{badge.target}
          </Text>
        </View>
      ) : (
        <Text style={styles.progressText}>Not yet</Text>
      )}
    </View>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: c.bg },
    content: { padding: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.md },
    header: { gap: spacing.md, marginBottom: spacing.sm },
    streakCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.lg,
      backgroundColor: c.surface,
      borderRadius: radius.lg,
      padding: spacing.lg,
    },
    streakValue: { color: c.text, fontSize: font.xl, fontWeight: '800' },
    muted: { color: c.textMuted, fontSize: font.sm, lineHeight: 19, marginTop: 2 },
    stats: { flexDirection: 'row', gap: spacing.md },
    stat: { flex: 1, backgroundColor: c.surface, borderRadius: radius.md, padding: spacing.md, alignItems: 'center' },
    statValue: { color: c.text, fontSize: font.lg, fontWeight: '800' },
    statLabel: { color: c.textMuted, fontSize: font.xs, marginTop: 2, textAlign: 'center' },
    row: { gap: spacing.md },
    badge: {
      flexGrow: 1,
      backgroundColor: c.surface,
      borderRadius: radius.lg,
      padding: spacing.md,
      alignItems: 'center',
      gap: spacing.xs,
    },
    icon: {
      width: 52,
      height: 52,
      borderRadius: 26,
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: spacing.xs,
    },
    iconLocked: { backgroundColor: c.surfaceAlt },
    badgeTitle: { color: c.text, fontSize: font.md, fontWeight: '700', textAlign: 'center' },
    badgeDesc: { color: c.textMuted, fontSize: font.xs, textAlign: 'center', lineHeight: 16, minHeight: 32 },
    earned: { color: c.success, fontSize: font.xs, fontWeight: '700', marginTop: spacing.xs },
    progressWrap: { alignSelf: 'stretch', alignItems: 'center', gap: 4, marginTop: spacing.xs },
    track: { alignSelf: 'stretch', height: 4, borderRadius: 2, backgroundColor: c.surfaceAlt, overflow: 'hidden' },
    fill: { height: 4, backgroundColor: c.accent },
    progressText: { color: c.textFaint, fontSize: font.xs, fontWeight: '600', marginTop: spacing.xs },
  }),
);
