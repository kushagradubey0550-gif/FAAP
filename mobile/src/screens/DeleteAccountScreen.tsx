import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { Field, FormMessage, FormScreen, PrimaryButton } from '../components/Form';
import type { ScreenProps } from '../navigation/types';
import { deleteAccount } from '../services/account';
import { useAuth } from '../store/auth';
import { font, makeStyles, radius, spacing } from '../theme';

const WHAT_GOES = [
  'Your account, name and email address',
  'Reading and watching progress, history and favorites',
  'Likes, ratings, comments, reports and blocked users',
  'Your streak, badges and notification settings',
];

/** Play Store requirement: delete the account and its data from inside the app. */
export function DeleteAccountScreen({ navigation }: ScreenProps<'DeleteAccount'>) {
  const styles = useStyles();
  const queryClient = useQueryClient();
  const email = useAuth((s) => s.user?.email);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      await deleteAccount(password, queryClient);
      navigation.popToTop();
      Alert.alert('Account deleted', 'Your account and its data were deleted. You can keep reading as a guest.');
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  const confirm = () => {
    if (!password) return setError('Enter your password to confirm.');
    Alert.alert('Delete your account?', 'This happens right away and cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => void run() },
    ]);
  };

  return (
    <FormScreen>
      <Text style={styles.lead}>
        Deleting {email ? <Text style={styles.strong}>{email}</Text> : 'your account'} removes it and everything linked
        to it, right away:
      </Text>
      <View style={styles.box}>
        {WHAT_GOES.map((line) => (
          <Text key={line} style={styles.item}>
            • {line}
          </Text>
        ))}
      </View>
      <Text style={styles.note}>
        Replies other readers wrote under your comments stay, under a “Comment deleted” note. Downloads and settings on
        this phone stay until you remove them.
      </Text>
      <Field
        label="Password"
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoComplete="current-password"
        textContentType="password"
        returnKeyType="done"
        onSubmitEditing={confirm}
      />
      <FormMessage text={error} />
      <PrimaryButton label="Delete my account" onPress={confirm} busy={busy} danger />
    </FormScreen>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    lead: { color: c.text, fontSize: font.md, lineHeight: 22 },
    strong: { fontWeight: '800' },
    box: { backgroundColor: c.surface, borderRadius: radius.md, padding: spacing.lg, gap: spacing.sm },
    item: { color: c.text, fontSize: font.md, lineHeight: 21 },
    note: { color: c.textMuted, fontSize: font.sm, lineHeight: 19 },
  }),
);
