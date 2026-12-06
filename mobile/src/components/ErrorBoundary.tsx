/** Last-resort screen when rendering crashes: reports the error and offers a restart. */
import Ionicons from '@expo/vector-icons/Ionicons';
import { reloadAppAsync } from 'expo';
import { Component, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { reportError } from '../services/monitoring';
import { darkColors as c, font, radius, spacing } from '../theme';

export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: { componentStack?: string | null }) {
    reportError(error, { componentStack: info.componentStack });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <View style={styles.wrap}>
        <Ionicons name="alert-circle-outline" size={56} color={c.textMuted} />
        <Text style={styles.title}>Something went wrong</Text>
        <Text style={styles.body}>
          The app ran into a problem. Restarting usually fixes it; your progress is saved.
        </Text>
        <Pressable
          style={styles.button}
          onPress={() => void reloadAppAsync('error boundary')}
          accessibilityRole="button"
        >
          <Text style={styles.buttonText}>Restart the app</Text>
        </Pressable>
        {__DEV__ && <Text style={styles.dev}>{this.state.error.message}</Text>}
      </View>
    );
  }
}

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
    backgroundColor: c.bg,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xxl,
    gap: spacing.md,
  },
  title: { color: c.text, fontSize: font.xl, fontWeight: '800', textAlign: 'center' },
  body: { color: c.textMuted, fontSize: font.md, lineHeight: 22, textAlign: 'center' },
  button: {
    backgroundColor: c.accent,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md,
    marginTop: spacing.md,
  },
  buttonText: { color: c.onAccent, fontWeight: '800', fontSize: font.md },
  dev: { color: c.danger, fontSize: font.xs, textAlign: 'center', marginTop: spacing.lg },
});
