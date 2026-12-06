import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, font, radius, spacing } from '../../theme';

interface Props {
  episodeNumber: number;
  hasNext: boolean;
  onNext: () => void;
  onBackToSeries: () => void;
  /** Like / rate / comments / share (absent when offline). */
  engagement?: ReactNode;
}

/** Shown after the last page: rate, like, comment, share, then next episode. */
export function EndOfEpisodeCard({ episodeNumber, hasNext, onNext, onBackToSeries, engagement }: Props) {
  return (
    <View style={styles.card}>
      <Text style={styles.kicker}>END OF EPISODE {episodeNumber}</Text>
      <Text style={styles.title}>{hasNext ? 'Ready for more?' : 'You’re all caught up!'}</Text>
      {!hasNext && <Text style={styles.body}>New episodes will appear here when they’re released.</Text>}
      {engagement ? <View style={styles.engagement}>{engagement}</View> : null}
      {hasNext && (
        <Pressable style={({ pressed }) => [styles.primary, pressed && styles.pressed]} onPress={onNext}>
          <Text style={styles.primaryText}>Next episode →</Text>
        </Pressable>
      )}
      <Pressable style={({ pressed }) => [styles.secondary, pressed && styles.pressed]} onPress={onBackToSeries}>
        <Text style={styles.secondaryText}>Back to series</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    margin: spacing.xl,
    marginVertical: spacing.xxl * 2,
    padding: spacing.xl,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    alignItems: 'center',
    gap: spacing.md,
  },
  kicker: { color: colors.accent, fontSize: font.xs, fontWeight: '800', letterSpacing: 1.5 },
  title: { color: colors.text, fontSize: font.xl, fontWeight: '800', textAlign: 'center' },
  body: { color: colors.textMuted, fontSize: font.md, textAlign: 'center' },
  primary: {
    alignSelf: 'stretch',
    backgroundColor: colors.accent,
    borderRadius: radius.pill,
    paddingVertical: spacing.md + 2,
    alignItems: 'center',
    marginTop: spacing.sm,
  },
  primaryText: { color: '#fff', fontSize: font.md, fontWeight: '800' },
  secondary: {
    alignSelf: 'stretch',
    borderRadius: radius.pill,
    paddingVertical: spacing.md,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
  secondaryText: { color: colors.text, fontSize: font.md, fontWeight: '600' },
  pressed: { opacity: 0.8 },
  engagement: { alignSelf: 'stretch', paddingVertical: spacing.sm },
});
