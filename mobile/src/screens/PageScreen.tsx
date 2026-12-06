import Ionicons from '@expo/vector-icons/Ionicons';
import { useQuery } from '@tanstack/react-query';
import Constants from 'expo-constants';
import { useLayoutEffect } from 'react';
import { Alert, Linking, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { apiGet } from '../api/client';
import type { PageKey, StaticPage } from '../api/types';
import { Skeleton } from '../components/Skeleton';
import { ErrorState } from '../components/StateViews';
import { APP_NAME } from '../config';
import type { ScreenProps } from '../navigation/types';
import { font, makeStyles, radius, spacing, useColors } from '../theme';
import { parseBlocks, parseInline } from '../utils/simpleText';

export const pageKey = (key: PageKey) => ['page', key] as const;

export function usePage(key: PageKey) {
  return useQuery({
    queryKey: pageKey(key),
    queryFn: () => apiGet<StaticPage>(`/pages/${key}`).then((r) => r.data),
    staleTime: 60 * 60 * 1000,
  });
}

export const APP_VERSION = Constants.expoConfig?.version ?? '1.0.0';

/** Opens the email app with the app version and device filled in. */
export async function sendFeedback(email: string) {
  const device =
    Platform.OS === 'android' ? `${Platform.constants.Brand ?? ''} ${Platform.constants.Model ?? ''}`.trim() : 'iOS';
  const body = `\n\n\n---\n${APP_NAME} ${APP_VERSION} · ${Platform.OS} ${Platform.Version} · ${device}`;
  const url = `mailto:${email}?subject=${encodeURIComponent(`${APP_NAME} feedback`)}&body=${encodeURIComponent(body)}`;
  try {
    await Linking.openURL(url);
  } catch {
    Alert.alert('No email app found', `Write to ${email} from any email app.`);
  }
}

/** About, Terms, Privacy, Contact: editable in the admin panel. */
export function PageScreen({ route, navigation }: ScreenProps<'Page'>) {
  const styles = useStyles();
  const c = useColors();
  const page = usePage(route.params.key);
  const p = page.data;

  useLayoutEffect(() => {
    if (p) navigation.setOptions({ title: p.title });
  }, [navigation, p]);

  if (page.isError && !p)
    return <ErrorState message={(page.error as Error).message} onRetry={() => void page.refetch()} />;

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl refreshing={page.isRefetching} onRefresh={() => void page.refetch()} tintColor={c.accent} />
      }
    >
      {!p ? (
        <View style={{ gap: spacing.md }}>
          {[90, 100, 80, 95, 60].map((w, i) => (
            <Skeleton key={i} style={{ height: 14, width: `${w}%` }} />
          ))}
        </View>
      ) : (
        <>
          {p.updatedAt && <Text style={styles.updated}>Last updated {new Date(p.updatedAt).toLocaleDateString()}</Text>}
          <SimpleText source={p.body} />
          {p.key === 'contact' && p.contactEmail && (
            <Pressable
              style={styles.button}
              onPress={() => void sendFeedback(p.contactEmail!)}
              accessibilityRole="button"
            >
              <Ionicons name="mail-outline" size={18} color={c.onAccent} />
              <Text style={styles.buttonText}>Send feedback</Text>
            </Pressable>
          )}
          {p.key === 'about' && (
            <Text style={styles.updated}>
              {APP_NAME} version {APP_VERSION}
            </Text>
          )}
        </>
      )}
    </ScrollView>
  );
}

/** Renders the simple page format (headings, paragraphs, lists, bold, links). */
export function SimpleText({ source }: { source: string }) {
  const styles = useStyles();
  return (
    <View style={{ gap: spacing.md }}>
      {parseBlocks(source).map((b, i) =>
        b.type === 'list' ? (
          <View key={i} style={{ gap: spacing.xs }}>
            {b.items.map((item, j) => (
              <View key={j} style={styles.li}>
                <Text style={styles.p}>•</Text>
                <Text style={[styles.p, { flex: 1 }]}>
                  <Inline text={item} />
                </Text>
              </View>
            ))}
          </View>
        ) : (
          <Text key={i} style={styles[b.type]} accessibilityRole={b.type === 'p' ? undefined : 'header'}>
            <Inline text={b.text} />
          </Text>
        ),
      )}
    </View>
  );
}

function Inline({ text }: { text: string }) {
  const styles = useStyles();
  return parseInline(text).map((part, i) => (
    <Text
      key={i}
      style={[part.bold && styles.bold, part.href && styles.link]}
      onPress={part.href ? () => void Linking.openURL(part.href!).catch(() => undefined) : undefined}
    >
      {part.text}
    </Text>
  ));
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: c.bg },
    content: { padding: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.lg },
    updated: { color: c.textFaint, fontSize: font.sm },
    h1: { color: c.text, fontSize: font.xl, fontWeight: '800', marginTop: spacing.sm },
    h2: { color: c.text, fontSize: font.lg, fontWeight: '800', marginTop: spacing.sm },
    h3: { color: c.text, fontSize: font.md, fontWeight: '800' },
    p: { color: c.text, fontSize: font.md, lineHeight: 23 },
    li: { flexDirection: 'row', gap: spacing.sm, paddingLeft: spacing.xs },
    bold: { fontWeight: '800' },
    link: { color: c.accent, textDecorationLine: 'underline' },
    button: {
      flexDirection: 'row',
      alignSelf: 'flex-start',
      alignItems: 'center',
      gap: spacing.sm,
      backgroundColor: c.accent,
      borderRadius: radius.pill,
      paddingHorizontal: spacing.xl,
      paddingVertical: spacing.md,
    },
    buttonText: { color: c.onAccent, fontWeight: '800', fontSize: font.md },
  }),
);
