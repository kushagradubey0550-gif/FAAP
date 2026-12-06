/**
 * First-launch introduction: three skippable slides, shown once on top of the app
 * (not to readers who are already signed in).
 */
import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback, useRef, useState, type ComponentProps } from 'react';
import { FlatList, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { APP_NAME } from '../config';
import { font, makeStyles, radius, spacing, useColors } from '../theme';

type IconName = ComponentProps<typeof Ionicons>['name'];

const SLIDES: { key: string; icons: IconName[]; title: string; body: string }[] = [
  {
    key: 'welcome',
    icons: ['book', 'play-circle'],
    title: `Welcome to ${APP_NAME}`,
    body: 'Comics and video episodes in one place. Read top to bottom or page by page, and watch episodes back to back.',
  },
  {
    key: 'anywhere',
    icons: ['cloud-download', 'phone-portrait'],
    title: 'Read anywhere',
    body: 'Download episodes to read or watch offline. The app remembers where you stopped.',
  },
  {
    key: 'account',
    icons: ['flame', 'ribbon'],
    title: 'Make it yours',
    body: 'A free account syncs your progress across devices, tracks your reading streak, earns badges and tells you about new episodes.',
  },
];

export function OnboardingScreen({ onDone }: { onDone: (next?: 'signIn' | 'register') => void }) {
  const styles = useStyles();
  const c = useColors();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const list = useRef<FlatList>(null);
  const [index, setIndex] = useState(0);
  const last = index === SLIDES.length - 1;

  // Must stay the same function for the FlatList's lifetime.
  const onViewable = useCallback(({ viewableItems }: { viewableItems: { index?: number | null }[] }) => {
    if (viewableItems[0]?.index != null) setIndex(viewableItems[0].index);
  }, []);

  return (
    <View style={[styles.container, { paddingTop: insets.top, paddingBottom: insets.bottom + spacing.lg }]}>
      <View style={styles.top}>
        {!last && (
          <Pressable onPress={() => onDone()} hitSlop={12} accessibilityRole="button">
            <Text style={styles.skip}>Skip</Text>
          </Pressable>
        )}
      </View>
      <FlatList
        ref={list}
        data={SLIDES}
        keyExtractor={(s) => s.key}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onViewableItemsChanged={onViewable}
        viewabilityConfig={{ itemVisiblePercentThreshold: 60 }}
        getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
        renderItem={({ item }) => (
          <View style={[styles.slide, { width }]}>
            <View style={styles.art}>
              <View style={[styles.bubble, styles.bubbleBack]}>
                <Ionicons name={item.icons[1]} size={44} color={c.accent} />
              </View>
              <View style={styles.bubble}>
                <Ionicons name={item.icons[0]} size={64} color={c.onAccent} />
              </View>
            </View>
            <Text style={styles.title}>{item.title}</Text>
            <Text style={styles.body}>{item.body}</Text>
          </View>
        )}
      />
      <View style={styles.dots}>
        {SLIDES.map((s, i) => (
          <View key={s.key} style={[styles.dot, i === index && styles.dotActive]} />
        ))}
      </View>
      <View style={styles.actions}>
        {last ? (
          <>
            <Pressable style={styles.primary} onPress={() => onDone('register')} accessibilityRole="button">
              <Text style={styles.primaryText}>Create a free account</Text>
            </Pressable>
            <Pressable style={styles.secondary} onPress={() => onDone()} accessibilityRole="button">
              <Text style={styles.secondaryText}>Start reading as a guest</Text>
            </Pressable>
            <Pressable onPress={() => onDone('signIn')} hitSlop={8} accessibilityRole="button">
              <Text style={styles.link}>I already have an account</Text>
            </Pressable>
          </>
        ) : (
          <Pressable
            style={styles.primary}
            onPress={() => list.current?.scrollToIndex({ index: index + 1 })}
            accessibilityRole="button"
          >
            <Text style={styles.primaryText}>Next</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    container: { ...StyleSheet.absoluteFill, backgroundColor: c.bg, zIndex: 50, elevation: 50 },
    top: { height: 48, alignItems: 'flex-end', justifyContent: 'center', paddingHorizontal: spacing.xl },
    skip: { color: c.textMuted, fontSize: font.md, fontWeight: '700' },
    slide: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.xxl, gap: spacing.lg },
    art: { width: 200, height: 180, alignItems: 'center', justifyContent: 'center', marginBottom: spacing.xl },
    bubble: {
      width: 132,
      height: 132,
      borderRadius: 66,
      backgroundColor: c.accent,
      alignItems: 'center',
      justifyContent: 'center',
    },
    bubbleBack: {
      position: 'absolute',
      right: 0,
      top: 0,
      width: 84,
      height: 84,
      borderRadius: 42,
      backgroundColor: c.accentSoft,
    },
    title: { color: c.text, fontSize: font.xxl, fontWeight: '800', textAlign: 'center' },
    body: { color: c.textMuted, fontSize: font.md, lineHeight: 23, textAlign: 'center', maxWidth: 420 },
    dots: { flexDirection: 'row', justifyContent: 'center', gap: spacing.sm, marginBottom: spacing.xl },
    dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: c.border },
    dotActive: { width: 24, backgroundColor: c.accent },
    actions: { paddingHorizontal: spacing.xl, gap: spacing.md, alignItems: 'stretch' },
    primary: {
      backgroundColor: c.accent,
      borderRadius: radius.pill,
      height: 52,
      alignItems: 'center',
      justifyContent: 'center',
    },
    primaryText: { color: c.onAccent, fontSize: font.md, fontWeight: '800' },
    secondary: {
      borderRadius: radius.pill,
      height: 52,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: c.border,
    },
    secondaryText: { color: c.text, fontSize: font.md, fontWeight: '700' },
    link: { color: c.accent, fontSize: font.sm, fontWeight: '700', textAlign: 'center', paddingVertical: spacing.xs },
  }),
);
