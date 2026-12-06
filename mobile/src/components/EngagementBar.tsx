import Ionicons from '@expo/vector-icons/Ionicons';
import { useNavigation } from '@react-navigation/native';
import { useQueryClient } from '@tanstack/react-query';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import type { EpisodeDetail } from '../api/types';
import { setLiked, setRating } from '../services/engagement';
import { useAuth } from '../store/auth';
import { colors, font, radius, spacing } from '../theme';
import { shareLink } from '../utils/share';

/**
 * Like, rate (1–5 stars), comments and share for an episode. Drawn on the dark reader/player
 * surfaces, so it uses the fixed dark palette.
 */
export function EngagementBar({ episode, compact }: { episode: EpisodeDetail; compact?: boolean }) {
  const qc = useQueryClient();
  const navigation = useNavigation();
  const signedIn = useAuth((s) => !!s.refreshToken);
  const e = episode.engagement;
  const isVideo = episode.contentType === 'video';

  const needAccount = (what: string) =>
    Alert.alert('Sign in to ' + what, 'Create a free account or sign in to like, rate and comment.', [
      { text: 'Not now', style: 'cancel' },
      { text: 'Sign in', onPress: () => navigation.navigate('Login') },
    ]);
  const fail = (err: Error) => Alert.alert('Something went wrong', err.message);

  const like = () => (signedIn ? setLiked(qc, episode.id, !e?.liked).catch(fail) : needAccount('like'));
  const rate = (n: number) =>
    signedIn ? setRating(qc, episode.id, e?.myRating === n ? null : n).catch(fail) : needAccount('rate');

  return (
    <View style={[styles.wrap, compact && styles.compact]}>
      <View style={styles.row}>
        <Action
          icon={e?.liked ? 'heart' : 'heart-outline'}
          tint={e?.liked ? '#ff5a6e' : colors.text}
          label={String(e?.likes ?? 0)}
          onPress={like}
          a11y={e?.liked ? 'Unlike' : 'Like'}
        />
        <Action
          icon="chatbubble-outline"
          label={String(e?.commentCount ?? 0)}
          onPress={() => navigation.navigate('Comments', { episodeId: episode.id, title: `Ep ${episode.number} · ${episode.title}` })}
          a11y="Comments"
        />
        <Action
          icon="share-social-outline"
          label="Share"
          onPress={() =>
            void shareLink({ kind: isVideo ? 'watch' : 'read', id: episode.id }, `${episode.series.title} · Ep ${episode.number}`)
          }
          a11y="Share"
        />
      </View>
      <View style={styles.ratingRow}>
        <View style={styles.stars} accessibilityRole="adjustable" accessibilityLabel={`Your rating: ${e?.myRating ?? 'none'}`}>
          {[1, 2, 3, 4, 5].map((n) => (
            <Pressable key={n} onPress={() => rate(n)} hitSlop={6} accessibilityLabel={`Rate ${n} of 5`}>
              <Ionicons
                name={(e?.myRating ?? 0) >= n ? 'star' : 'star-outline'}
                size={compact ? 22 : 26}
                color={(e?.myRating ?? 0) >= n ? '#f5b84a' : colors.textMuted}
              />
            </Pressable>
          ))}
        </View>
        <Text style={styles.ratingText}>
          {e?.ratingCount ? `${e.ratingAvg.toFixed(1)} · ${e.ratingCount} rating${e.ratingCount === 1 ? '' : 's'}` : 'Be the first to rate'}
        </Text>
      </View>
    </View>
  );
}

function Action(props: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  onPress: () => void;
  tint?: string;
  a11y: string;
}) {
  return (
    <Pressable
      onPress={props.onPress}
      style={({ pressed }) => [styles.action, pressed && { opacity: 0.7 }]}
      accessibilityRole="button"
      accessibilityLabel={props.a11y}
    >
      <Ionicons name={props.icon} size={20} color={props.tint ?? colors.text} />
      <Text style={styles.actionText}>{props.label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.md, alignSelf: 'stretch' },
  compact: { gap: spacing.sm },
  row: { flexDirection: 'row', gap: spacing.sm },
  action: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs + 2,
    paddingVertical: spacing.sm + 2,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceAlt,
  },
  actionText: { color: colors.text, fontSize: font.sm, fontWeight: '700' },
  ratingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.md, flexWrap: 'wrap' },
  stars: { flexDirection: 'row', gap: spacing.xs },
  ratingText: { color: colors.textMuted, fontSize: font.sm },
});
