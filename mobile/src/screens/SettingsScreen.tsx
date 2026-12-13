import Constants from 'expo-constants';
import { Image } from 'expo-image';
import type { ReactNode } from 'react';
import { Alert, Linking, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { ReadingDirection, ReadingMode } from '../api/types';
import { setShowMature, updateSettings } from '../services/account';
import { pushSupported, registerPush } from '../services/push';
import { useAuth } from '../store/auth';
import { totalDownloadedBytes, useDownloads } from '../store/downloads';
import { useSettings, type ThemePref } from '../store/settings';
import { font, makeStyles, radius, spacing, useColors } from '../theme';
import { ADULT_AGE } from '../utils/age';
import { formatBytes } from '../utils/format';

const THEMES: { key: ThemePref; label: string }[] = [
  { key: 'dark', label: 'Dark' },
  { key: 'light', label: 'Light' },
  { key: 'system', label: 'System' },
];
const MODES: { key: ReadingMode | null; label: string }[] = [
  { key: null, label: 'Series default' },
  { key: 'vertical', label: 'Vertical scroll' },
  { key: 'horizontal', label: 'Page by page' },
];
const DIRECTIONS: { key: ReadingDirection | null; label: string }[] = [
  { key: null, label: 'Series default' },
  { key: 'ltr', label: 'Left to right' },
  { key: 'rtl', label: 'Right to left' },
];

export function SettingsScreen() {
  const styles = useStyles();
  const s = useSettings();
  const signedIn = useAuth((st) => !!st.refreshToken);
  const user = useAuth((st) => st.user);
  const queryClient = useQueryClient();
  const [matureBusy, setMatureBusy] = useState(false);
  const navigation = useNavigation();
  const downloads = useDownloads((st) => st.items);
  const downloadCount = Object.values(downloads).filter((d) => d.status === 'done').length;

  const allowPush = async () => {
    const result = await registerPush();
    if (result === 'registered') Alert.alert('Notifications are on', "We'll let you know about new episodes.");
    else if (result === 'denied')
      Alert.alert('Notifications are blocked', 'Allow them for this app in your phone settings.', [
        { text: 'Not now', style: 'cancel' },
        { text: 'Open settings', onPress: () => void Linking.openSettings() },
      ]);
    else
      Alert.alert(
        "Couldn't turn on notifications",
        'Push needs the Firebase setup in this build (see mobile/README.md).',
      );
  };

  const showMature = signedIn && !!user?.settings.showMature && !!user?.canSeeMature;
  const matureDetail = !signedIn
    ? `Adults only (${ADULT_AGE}+). Sign in to turn it on.`
    : !user?.dateOfBirth
      ? `Adults only (${ADULT_AGE}+). You'll be asked for your date of birth once.`
      : !user.isAdult && user.role !== 'admin'
        ? `Available from age ${ADULT_AGE}.`
        : 'Mature series appear with blurred covers until you tap one to show it.';
  const toggleMature = async (on: boolean) => {
    if (!signedIn) {
      Alert.alert('Sign in first', `Mature content is for adults (${ADULT_AGE}+) with an account.`, [
        { text: 'Not now', style: 'cancel' },
        { text: 'Sign in', onPress: () => navigation.navigate('Login') },
      ]);
      return;
    }
    if (on && !user?.dateOfBirth && user?.role !== 'admin') return navigation.navigate('DateOfBirth');
    if (on && !user?.isAdult && user?.role !== 'admin') {
      Alert.alert('Not available', `Mature content is only available from age ${ADULT_AGE}.`);
      return;
    }
    setMatureBusy(true);
    try {
      await setShowMature(on, queryClient);
    } catch (err) {
      Alert.alert("Couldn't change the setting", (err as Error).message);
    } finally {
      setMatureBusy(false);
    }
  };

  const clearCache = () =>
    Alert.alert('Clear image cache?', 'Covers and pages will download again the next time you open them.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Clear',
        style: 'destructive',
        onPress: async () => {
          await Promise.all([Image.clearDiskCache(), Image.clearMemoryCache()]);
          Alert.alert('Image cache cleared');
        },
      },
    ]);

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Section title="Appearance">
        <Segmented options={THEMES} value={s.theme} onChange={(theme) => updateSettings({ theme })} />
      </Section>

      <Section title="Comics" note="Overrides each series' default. You can still switch inside the reader.">
        <Text style={styles.label}>Reading mode</Text>
        <Segmented options={MODES} value={s.readingMode} onChange={(readingMode) => updateSettings({ readingMode })} />
        <Text style={styles.label}>Page direction (page by page)</Text>
        <Segmented
          options={DIRECTIONS}
          value={s.readingDirection}
          onChange={(readingDirection) => updateSettings({ readingDirection })}
        />
      </Section>

      <Section title="Content" note={signedIn ? 'Saved to your account.' : undefined}>
        <Toggle
          label={`Show mature content (${ADULT_AGE}+)`}
          detail={matureDetail}
          value={showMature}
          disabled={matureBusy || (signedIn && !!user?.dateOfBirth && !user.isAdult && user.role !== 'admin')}
          onChange={(on) => void toggleMature(on)}
        />
      </Section>

      <Section title="Videos">
        <Toggle
          label="Autoplay next episode"
          detail="Counts down to the next episode when a video ends."
          value={s.autoplayNext}
          onChange={(autoplayNext) => updateSettings({ autoplayNext })}
        />
      </Section>

      <Section
        title="Notifications"
        note={
          !signedIn
            ? 'Sign in to get notifications. Guests see announcements in the inbox (bell on Home).'
            : pushSupported
              ? 'Also shown in the inbox (bell on Home).'
              : 'Push alerts need the installed app; in Expo Go they appear in the inbox (bell on Home).'
        }
      >
        <Toggle
          label="New episodes"
          detail="When a series in your favorites gets a new episode."
          value={s.notifications.newEpisodes}
          onChange={(newEpisodes) => updateSettings({ notifications: { ...s.notifications, newEpisodes } })}
        />
        <Toggle
          label="New series"
          detail="When a new series is published."
          value={s.notifications.newSeries}
          onChange={(newSeries) => updateSettings({ notifications: { ...s.notifications, newSeries } })}
        />
        {signedIn && pushSupported && (
          <Pressable onPress={allowPush} style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}>
            <Text style={styles.rowLabel}>Allow push notifications on this phone</Text>
          </Pressable>
        )}
      </Section>

      <Section title="Data & storage">
        <Toggle
          label="Data saver"
          detail="Don't download the next episode ahead of time."
          value={s.dataSaver}
          onChange={(dataSaver) => updateSettings({ dataSaver })}
        />
        <Pressable
          onPress={() => navigation.navigate('Downloads')}
          style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}
          accessibilityRole="button"
        >
          <View style={styles.flex}>
            <Text style={styles.rowLabel}>Downloads</Text>
            <Text style={styles.rowDetail}>
              {downloadCount
                ? `${downloadCount} episode${downloadCount === 1 ? '' : 's'} · ${formatBytes(totalDownloadedBytes(downloads))} used`
                : 'Nothing downloaded'}
            </Text>
          </View>
          <Text style={styles.chevron}>›</Text>
        </Pressable>
        <Pressable onPress={clearCache} style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}>
          <Text style={styles.rowLabel}>Clear image cache</Text>
        </Pressable>
      </Section>

      <Text style={styles.footer}>
        {signedIn ? 'Settings are saved to your account.' : 'Settings are saved on this device.'}
        {'\n'}Version {Constants.expoConfig?.version ?? '—'}
      </Text>
    </ScrollView>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  const styles = useStyles();
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      <View style={styles.card}>{children}</View>
      {note ? <Text style={styles.note}>{note}</Text> : null}
    </View>
  );
}

function Segmented<K>(props: { options: { key: K; label: string }[]; value: K; onChange: (k: K) => void }) {
  const styles = useStyles();
  return (
    <View style={styles.segmented}>
      {props.options.map((o) => {
        const active = o.key === props.value;
        return (
          <Pressable
            key={o.label}
            onPress={() => props.onChange(o.key)}
            style={[styles.segment, active && styles.segmentActive]}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
          >
            <Text style={[styles.segmentText, active && styles.segmentTextActive]} numberOfLines={1}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function Toggle(props: {
  label: string;
  detail?: string;
  value: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  const styles = useStyles();
  const c = useColors();
  return (
    <View style={styles.row}>
      <View style={styles.flex}>
        <Text style={styles.rowLabel}>{props.label}</Text>
        {props.detail ? <Text style={styles.rowDetail}>{props.detail}</Text> : null}
      </View>
      <Switch
        value={props.value}
        disabled={props.disabled}
        onValueChange={props.onChange}
        trackColor={{ true: c.accent, false: c.border }}
        thumbColor="#fff"
      />
    </View>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: c.bg },
    content: { padding: spacing.lg, gap: spacing.xl, paddingBottom: spacing.xxl * 2 },
    flex: { flex: 1 },
    section: { gap: spacing.sm },
    sectionTitle: {
      color: c.textMuted,
      fontSize: font.xs,
      fontWeight: '800',
      letterSpacing: 1,
      textTransform: 'uppercase',
    },
    card: { backgroundColor: c.surface, borderRadius: radius.lg, padding: spacing.md, gap: spacing.md },
    note: { color: c.textFaint, fontSize: font.xs, lineHeight: 16 },
    label: { color: c.text, fontSize: font.sm, fontWeight: '600' },
    segmented: { flexDirection: 'row', backgroundColor: c.surfaceAlt, borderRadius: radius.md, padding: 3 },
    segment: { flex: 1, paddingVertical: spacing.sm, borderRadius: radius.sm, alignItems: 'center' },
    segmentActive: { backgroundColor: c.accent },
    segmentText: { color: c.textMuted, fontSize: font.sm, fontWeight: '600' },
    segmentTextActive: { color: c.onAccent, fontWeight: '800' },
    row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 44 },
    rowLabel: { color: c.text, fontSize: font.md, fontWeight: '600' },
    rowDetail: { color: c.textMuted, fontSize: font.xs, marginTop: 2 },
    chevron: { color: c.textFaint, fontSize: font.xl },
    footer: { color: c.textFaint, fontSize: font.xs, textAlign: 'center', lineHeight: 18 },
  }),
);
