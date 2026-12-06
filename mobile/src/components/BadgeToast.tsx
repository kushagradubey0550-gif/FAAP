/**
 * Announces newly earned badges with a banner at the top of the screen. Watches GET /me/badges
 * (refetched by checkBadges() after reading, rating, commenting). The first load for an account
 * is silent, so existing badges aren't announced again on a new device.
 */
import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { navigationRef } from '../navigation/linking';
import { useBadges } from '../services/streak';
import { useAppState } from '../store/appState';
import { font, makeStyles, radius, spacing, useColors } from '../theme';
import { badgeIcon } from '../utils/badgeIcons';

const SHOW_MS = 3500;
const HIDE_MS = 220;

const markShown = (key: string) => {
  const { knownBadges, setKnownBadges } = useAppState.getState();
  if (knownBadges && !knownBadges.includes(key)) setKnownBadges([...knownBadges, key]);
};

export function BadgeToast() {
  const styles = useStyles();
  const c = useColors();
  const insets = useSafeAreaInsets();
  const badges = useBadges();
  const known = useAppState((s) => s.knownBadges);
  const earned = badges.data?.badges.filter((b) => b.earned);
  // The first earned badge not announced yet (one at a time).
  const current = known && earned ? earned.find((b) => !known.includes(b.key)) : undefined;
  const shown = useSharedValue(0);

  // First load for this account: remember what's already earned, silently.
  useEffect(() => {
    if (earned && known === null) useAppState.getState().setKnownBadges(earned.map((b) => b.key));
  }, [earned, known]);

  const key = current?.key;
  useEffect(() => {
    if (!key) return;
    shown.set(0);
    shown.set(withSpring(1, { damping: 16 }));
    let done: ReturnType<typeof setTimeout> | undefined;
    const hide = setTimeout(() => {
      shown.set(withTiming(0, { duration: HIDE_MS }));
      done = setTimeout(() => markShown(key), HIDE_MS + 30);
    }, SHOW_MS);
    return () => {
      clearTimeout(hide);
      clearTimeout(done);
    };
  }, [key, shown]);

  const animated = useAnimatedStyle(() => ({
    opacity: shown.get(),
    transform: [{ translateY: interpolate(shown.get(), [0, 1], [-80, 0]) }],
  }));

  if (!current) return null;
  const open = () => {
    markShown(current.key);
    if (navigationRef.isReady()) navigationRef.navigate('Badges');
  };
  return (
    <Animated.View pointerEvents="box-none" style={[styles.wrap, { top: insets.top + spacing.sm }, animated]}>
      <Pressable
        onPress={open}
        style={styles.toast}
        accessibilityRole="button"
        accessibilityLabel={`Badge earned: ${current.title}`}
      >
        <View style={styles.icon}>
          <Ionicons name={badgeIcon(current.key)} size={22} color={c.onAccent} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.kicker}>Badge earned</Text>
          <Text style={styles.title} numberOfLines={1}>
            {current.title}
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={c.textMuted} />
      </Pressable>
    </Animated.View>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    wrap: { position: 'absolute', left: spacing.lg, right: spacing.lg, zIndex: 100, elevation: 100 },
    toast: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      backgroundColor: c.surface,
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: c.border,
      padding: spacing.md,
      shadowColor: '#000',
      shadowOpacity: 0.3,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 4 },
      elevation: 8,
    },
    icon: {
      width: 40,
      height: 40,
      borderRadius: 20,
      backgroundColor: c.accent,
      alignItems: 'center',
      justifyContent: 'center',
    },
    kicker: { color: c.accent, fontSize: font.xs, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.6 },
    title: { color: c.text, fontSize: font.md, fontWeight: '700', marginTop: 1 },
  }),
);
