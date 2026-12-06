import { Pressable, StyleSheet, Text, View } from 'react-native';
import { darkColors, font, radius, spacing, useColors, type Colors } from '../theme';

/** `dark` forces the dark palette (reader / player screens are always dark). */
function usePalette(dark?: boolean): Colors {
  const themed = useColors();
  return dark ? darkColors : themed;
}

export function ErrorState({ message, onRetry, dark }: { message: string; onRetry?: () => void; dark?: boolean }) {
  const c = usePalette(dark);
  return (
    <View style={styles.wrap}>
      <Text style={styles.emoji}>😵</Text>
      <Text style={[styles.title, { color: c.text }]}>Something went wrong</Text>
      <Text style={[styles.body, { color: c.textMuted }]}>{message}</Text>
      {onRetry && (
        <Pressable style={({ pressed }) => [styles.button, { backgroundColor: c.accent }, pressed && styles.pressed]} onPress={onRetry}>
          <Text style={[styles.buttonText, { color: c.onAccent }]}>Try again</Text>
        </Pressable>
      )}
    </View>
  );
}

export function EmptyState(props: {
  title: string;
  body?: string;
  emoji?: string;
  action?: { label: string; onPress: () => void };
}) {
  const c = useColors();
  return (
    <View style={styles.wrap}>
      <Text style={styles.emoji}>{props.emoji ?? '📭'}</Text>
      <Text style={[styles.title, { color: c.text }]}>{props.title}</Text>
      {props.body && <Text style={[styles.body, { color: c.textMuted }]}>{props.body}</Text>}
      {props.action && (
        <Pressable
          style={({ pressed }) => [styles.button, { backgroundColor: c.accent }, pressed && styles.pressed]}
          onPress={props.action.onPress}
        >
          <Text style={[styles.buttonText, { color: c.onAccent }]}>{props.action.label}</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xxl, gap: spacing.sm },
  emoji: { fontSize: 44, marginBottom: spacing.sm },
  title: { fontSize: font.lg, fontWeight: '700', textAlign: 'center' },
  body: { fontSize: font.md, textAlign: 'center', lineHeight: 21 },
  button: {
    marginTop: spacing.lg,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md,
    borderRadius: radius.pill,
  },
  pressed: { opacity: 0.8 },
  buttonText: { fontWeight: '700', fontSize: font.md },
});
