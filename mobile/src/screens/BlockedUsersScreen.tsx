import { useQueryClient } from '@tanstack/react-query';
import { ActivityIndicator, Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { EmptyState, ErrorState } from '../components/StateViews';
import { setBlocked, useBlocked } from '../services/engagement';
import { font, makeStyles, radius, spacing, useColors } from '../theme';
import { initials } from '../utils/format';

/** Readers whose comments you've hidden; unblock to see them again. */
export function BlockedUsersScreen() {
  const styles = useStyles();
  const c = useColors();
  const qc = useQueryClient();
  const blocked = useBlocked();

  if (blocked.isError) return <ErrorState message={blocked.error.message} onRetry={() => void blocked.refetch()} />;
  if (blocked.isPending) return <ActivityIndicator color={c.accent} style={{ marginTop: spacing.xxl }} />;

  return (
    <FlatList
      style={styles.container}
      contentContainerStyle={styles.content}
      data={blocked.data}
      keyExtractor={(u) => u.id}
      ListHeaderComponent={
        blocked.data.length ? <Text style={styles.note}>You don&apos;t see comments from these readers.</Text> : undefined
      }
      ListEmptyComponent={<EmptyState title="No one blocked" body="Block a reader from the ⋯ menu on their comment." emoji="🙂" />}
      renderItem={({ item }) => (
        <View style={styles.row}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{initials(item.name)}</Text>
          </View>
          <Text style={styles.name} numberOfLines={1}>
            {item.name}
          </Text>
          <Pressable
            style={({ pressed }) => [styles.button, pressed && { opacity: 0.7 }]}
            onPress={() => setBlocked(qc, item.id, false).catch((e: Error) => Alert.alert("Couldn't unblock", e.message))}
          >
            <Text style={styles.buttonText}>Unblock</Text>
          </Pressable>
        </View>
      )}
    />
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: c.bg },
    content: { padding: spacing.lg, gap: spacing.sm, flexGrow: 1 },
    note: { color: c.textMuted, fontSize: font.sm, marginBottom: spacing.sm },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      backgroundColor: c.surface,
      padding: spacing.md,
      borderRadius: radius.md,
    },
    avatar: { width: 36, height: 36, borderRadius: 18, backgroundColor: c.surfaceAlt, alignItems: 'center', justifyContent: 'center' },
    avatarText: { color: c.textMuted, fontWeight: '800', fontSize: font.xs },
    name: { flex: 1, color: c.text, fontSize: font.md, fontWeight: '600' },
    button: { borderWidth: 1, borderColor: c.border, borderRadius: radius.pill, paddingHorizontal: spacing.md, paddingVertical: 6 },
    buttonText: { color: c.text, fontWeight: '700', fontSize: font.sm },
  }),
);
