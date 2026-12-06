import type { ComponentRef, ReactNode, Ref } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from 'react-native';
import { font, makeStyles, radius, spacing, useColors } from '../theme';

/** Scrollable, keyboard-aware page for forms. */
export function FormScreen({ children }: { children: ReactNode }) {
  const styles = useStyles();
  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView style={styles.flex} contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
        {children}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

export type TextInputHandle = ComponentRef<typeof TextInput>;

export function Field({
  label,
  hint,
  style,
  ref,
  ...input
}: TextInputProps & { label: string; hint?: string; ref?: Ref<TextInputHandle> }) {
  const styles = useStyles();
  const c = useColors();
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput ref={ref} placeholderTextColor={c.textFaint} style={[styles.input, style]} {...input} />
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

export function PrimaryButton(props: { label: string; onPress: () => void; busy?: boolean; disabled?: boolean; danger?: boolean }) {
  const styles = useStyles();
  const c = useColors();
  const off = props.disabled || props.busy;
  return (
    <Pressable
      onPress={props.onPress}
      disabled={off}
      style={({ pressed }) => [styles.button, props.danger && styles.danger, off && styles.buttonOff, pressed && styles.pressed]}
      accessibilityRole="button"
    >
      {props.busy ? <ActivityIndicator color={c.onAccent} /> : <Text style={styles.buttonText}>{props.label}</Text>}
    </Pressable>
  );
}

export function TextLink({ label, onPress }: { label: string; onPress: () => void }) {
  const styles = useStyles();
  return (
    <Pressable onPress={onPress} hitSlop={8} style={styles.linkWrap}>
      <Text style={styles.link}>{label}</Text>
    </Pressable>
  );
}

export function FormMessage({ text, tone = 'error' }: { text?: string | null; tone?: 'error' | 'info' }) {
  const styles = useStyles();
  if (!text) return null;
  return <Text style={[styles.message, tone === 'info' && styles.info]}>{text}</Text>;
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    flex: { flex: 1, backgroundColor: c.bg },
    page: { padding: spacing.xl, gap: spacing.lg, paddingBottom: spacing.xxl * 2 },
    field: { gap: spacing.xs },
    label: { color: c.textMuted, fontSize: font.sm, fontWeight: '600' },
    input: {
      backgroundColor: c.surface,
      borderColor: c.border,
      borderWidth: 1,
      borderRadius: radius.md,
      paddingHorizontal: spacing.md,
      height: 48,
      color: c.text,
      fontSize: font.md,
    },
    hint: { color: c.textFaint, fontSize: font.xs },
    button: {
      backgroundColor: c.accent,
      borderRadius: radius.pill,
      height: 50,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: spacing.sm,
    },
    danger: { backgroundColor: c.danger },
    buttonOff: { opacity: 0.5 },
    pressed: { opacity: 0.8 },
    buttonText: { color: c.onAccent, fontWeight: '800', fontSize: font.md },
    linkWrap: { alignSelf: 'center', paddingVertical: spacing.xs },
    link: { color: c.accent, fontWeight: '700', fontSize: font.sm },
    message: { color: c.danger, fontSize: font.sm, lineHeight: 19 },
    info: { color: c.success },
  }),
);
