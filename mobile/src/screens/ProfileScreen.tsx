import Ionicons from '@expo/vector-icons/Ionicons';
import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState, type ComponentProps } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { APP_NAME } from '../config';
import type { TabScreenProps } from '../navigation/types';
import { APP_VERSION } from './PageScreen';
import { useBadges } from '../services/streak';
import { signOut, updateName } from '../services/account';
import { useAuth } from '../store/auth';
import { useFavorites } from '../store/favorites';
import { useProgress } from '../store/progress';
import { font, makeStyles, radius, spacing, useColors } from '../theme';
import { initials } from '../utils/format';

export function ProfileScreen({ navigation }: TabScreenProps<'Profile'>) {
  const styles = useStyles();
  const queryClient = useQueryClient();
  const user = useAuth((s) => s.user);
  const signedIn = useAuth((s) => !!s.refreshToken);
  const entries = useProgress((s) => s.entries);
  const favorites = useFavorites((s) => s.ids.length);

  const stats = useMemo(() => {
    const list = Object.values(entries);
    return {
      comics: list.filter((e) => e.contentType === 'comic' && e.completed).length,
      videos: list.filter((e) => e.contentType === 'video' && e.completed).length,
    };
  }, [entries]);

  const confirmSignOut = () =>
    Alert.alert('Sign out?', 'Your progress and favorites stay saved in your account.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: () => void signOut(queryClient) },
    ]);

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {signedIn && user ? (
        <AccountCard name={user.name} email={user.email} />
      ) : (
        <View style={styles.card}>
          <View style={[styles.avatar, styles.guestAvatar]}>
            <Ionicons name="person" size={30} color="#fff" />
          </View>
          <Text style={styles.name}>Reading as a guest</Text>
          <Text style={styles.muted}>
            Everything works without an account. Sign in to sync progress, favorites and settings across devices, and to
            keep a reading streak and earn badges.
          </Text>
          <View style={styles.authButtons}>
            <Pressable style={[styles.button, styles.primary]} onPress={() => navigation.navigate('Login')}>
              <Text style={styles.primaryText}>Sign in</Text>
            </Pressable>
            <Pressable style={[styles.button, styles.secondary]} onPress={() => navigation.navigate('Register')}>
              <Text style={styles.secondaryText}>Create account</Text>
            </Pressable>
          </View>
        </View>
      )}

      <View style={styles.stats}>
        <Stat value={stats.comics} label="Comics read" />
        <Stat value={stats.videos} label="Videos watched" />
        <Stat value={favorites} label="Favorites" />
      </View>

      {signedIn && <StreakCard onPress={() => navigation.navigate('Badges')} />}

      <View style={styles.list}>
        <ListItem icon="settings-outline" label="Settings" onPress={() => navigation.navigate('Settings')} />
        <ListItem icon="time-outline" label="History" onPress={() => navigation.navigate('History')} />
        <ListItem icon="heart-outline" label="Favorites" onPress={() => navigation.navigate('Favorites')} />
        <ListItem icon="download-outline" label="Downloads" onPress={() => navigation.navigate('Downloads')} />
        <ListItem icon="notifications-outline" label="Notifications" onPress={() => navigation.navigate('Notifications')} />
        {signedIn && <ListItem icon="eye-off-outline" label="Blocked users" onPress={() => navigation.navigate('BlockedUsers')} />}
        {signedIn && <ListItem icon="log-out-outline" label="Sign out" danger onPress={confirmSignOut} />}
      </View>

      <View style={styles.list}>
        <ListItem icon="information-circle-outline" label={`About ${APP_NAME}`} onPress={() => navigation.navigate('Page', { key: 'about' })} />
        <ListItem icon="chatbubble-ellipses-outline" label="Contact & feedback" onPress={() => navigation.navigate('Page', { key: 'contact' })} />
        <ListItem icon="document-text-outline" label="Terms of Use" onPress={() => navigation.navigate('Page', { key: 'terms' })} />
        <ListItem icon="shield-checkmark-outline" label="Privacy Policy" onPress={() => navigation.navigate('Page', { key: 'privacy' })} />
        {signedIn && <ListItem icon="trash-outline" label="Delete account" danger onPress={() => navigation.navigate('DeleteAccount')} />}
      </View>
      <Text style={styles.version}>
        {APP_NAME} {APP_VERSION}
      </Text>
    </ScrollView>
  );
}

function AccountCard({ name, email }: { name: string; email: string }) {
  const styles = useStyles();
  const c = useColors();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const next = draft.trim();
    if (!next || next === name) return setEditing(false);
    setBusy(true);
    try {
      await updateName(next);
      setEditing(false);
    } catch (err) {
      Alert.alert("Couldn't save your name", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.card}>
      <View style={styles.avatar}>
        <Text style={styles.avatarText}>{initials(name)}</Text>
      </View>
      {editing ? (
        <View style={styles.editRow}>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            autoFocus
            maxLength={80}
            style={styles.nameInput}
            returnKeyType="done"
            onSubmitEditing={save}
            placeholderTextColor={c.textFaint}
          />
          {busy ? (
            <ActivityIndicator color={c.accent} />
          ) : (
            <Pressable onPress={save} hitSlop={10} accessibilityLabel="Save name">
              <Ionicons name="checkmark-circle" size={28} color={c.accent} />
            </Pressable>
          )}
        </View>
      ) : (
        <Pressable
          style={styles.nameRow}
          onPress={() => {
            setDraft(name);
            setEditing(true);
          }}
          hitSlop={6}
          accessibilityLabel="Edit name"
        >
          <Text style={styles.name}>{name}</Text>
          <Ionicons name="pencil" size={16} color={c.textMuted} />
        </Pressable>
      )}
      <Text style={styles.muted}>{email}</Text>
    </View>
  );
}

/** Current streak and badge count; opens the Badges screen. */
function StreakCard({ onPress }: { onPress: () => void }) {
  const styles = useStyles();
  const c = useColors();
  const badges = useBadges();
  const d = badges.data;
  const earned = d?.badges.filter((b) => b.earned).length ?? 0;
  const days = d?.streak.current ?? 0;
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.streak, pressed && { backgroundColor: c.surfaceAlt }]}
      accessibilityRole="button"
      accessibilityLabel={d ? `${days} day streak, ${earned} badges. Open streak and badges` : 'Streak and badges'}
    >
      <Ionicons name="flame" size={30} color={days ? c.accent : c.textFaint} />
      <View style={{ flex: 1 }}>
        <Text style={styles.streakTitle}>{d ? (days ? `${days}-day streak` : 'No streak yet') : 'Streak & badges'}</Text>
        <Text style={styles.streakSub}>
          {d ? `Best ${d.streak.longest} · ${earned} of ${d.badges.length} badges` : badges.isError ? "Couldn't load" : 'Loading…'}
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={c.textFaint} />
    </Pressable>
  );
}

function Stat({ value, label }: { value: number; label: string }) {
  const styles = useStyles();
  return (
    <View style={styles.stat}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

function ListItem(props: {
  icon: ComponentProps<typeof Ionicons>['name'];
  label: string;
  onPress: () => void;
  danger?: boolean;
}) {
  const styles = useStyles();
  const c = useColors();
  const tint = props.danger ? c.danger : c.text;
  return (
    <Pressable onPress={props.onPress} style={({ pressed }) => [styles.item, pressed && { backgroundColor: c.surfaceAlt }]}>
      <Ionicons name={props.icon} size={20} color={tint} />
      <Text style={[styles.itemText, { color: tint }]}>{props.label}</Text>
      {!props.danger && <Ionicons name="chevron-forward" size={18} color={c.textFaint} />}
    </Pressable>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: c.bg },
    content: { padding: spacing.lg, gap: spacing.lg, paddingBottom: spacing.xxl },
    card: {
      backgroundColor: c.surface,
      borderRadius: radius.lg,
      padding: spacing.xl,
      alignItems: 'center',
      gap: spacing.sm,
    },
    avatar: {
      width: 72,
      height: 72,
      borderRadius: 36,
      backgroundColor: c.accent,
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: spacing.sm,
    },
    guestAvatar: { backgroundColor: c.textFaint },
    avatarText: { color: c.onAccent, fontSize: font.xl, fontWeight: '800' },
    nameRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    name: { color: c.text, fontSize: font.lg, fontWeight: '800', textAlign: 'center' },
    editRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, alignSelf: 'stretch' },
    nameInput: {
      flex: 1,
      color: c.text,
      fontSize: font.lg,
      fontWeight: '700',
      borderBottomWidth: 2,
      borderBottomColor: c.accent,
      paddingVertical: spacing.xs,
    },
    muted: { color: c.textMuted, fontSize: font.sm, textAlign: 'center', lineHeight: 19 },
    authButtons: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.md },
    button: { paddingHorizontal: spacing.xl, paddingVertical: spacing.md, borderRadius: radius.pill },
    primary: { backgroundColor: c.accent },
    primaryText: { color: c.onAccent, fontWeight: '800', fontSize: font.md },
    secondary: { borderWidth: 1, borderColor: c.border },
    secondaryText: { color: c.text, fontWeight: '700', fontSize: font.md },
    stats: { flexDirection: 'row', gap: spacing.md },
    stat: { flex: 1, backgroundColor: c.surface, borderRadius: radius.md, padding: spacing.md, alignItems: 'center' },
    statValue: { color: c.text, fontSize: font.xl, fontWeight: '800' },
    statLabel: { color: c.textMuted, fontSize: font.xs, marginTop: 2, textAlign: 'center' },
    list: { backgroundColor: c.surface, borderRadius: radius.lg, overflow: 'hidden' },
    item: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, height: 52 },
    itemText: { flex: 1, fontSize: font.md, fontWeight: '600' },
    streak: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      backgroundColor: c.surface,
      borderRadius: radius.lg,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.md,
    },
    streakTitle: { color: c.text, fontSize: font.md, fontWeight: '800' },
    streakSub: { color: c.textMuted, fontSize: font.sm, marginTop: 2 },
    version: { color: c.textFaint, fontSize: font.xs, textAlign: 'center' },
  }),
);
