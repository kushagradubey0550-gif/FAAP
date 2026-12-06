import { Image } from 'expo-image';
import { memo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { Page } from '../../api/types';
import { colors, font, radius, spacing } from '../../theme';
import { Skeleton } from '../Skeleton';

interface Props {
  page: Page;
  width: number;
  height: number;
  /** Called when the user taps "Retry" — the reader refetches fresh signed URLs. */
  onRetry?: () => void;
}

/** One comic page with a skeleton while loading and a retry button on failure. */
export const PageImage = memo(function PageImage({ page, width, height, onRetry }: Props) {
  const [status, setStatus] = useState<'loading' | 'loaded' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);

  return (
    <View style={{ width, height }}>
      <Image
        key={attempt}
        // cacheKey is stable across re-signed URLs, so cached pages survive URL expiry.
        source={{ uri: page.url, cacheKey: page.cacheKey }}
        recyclingKey={page.cacheKey}
        style={StyleSheet.absoluteFill}
        contentFit="contain"
        // Downloaded pages are already files on the device: don't copy them into the disk cache.
        cachePolicy={page.url.startsWith('file:') ? 'memory' : 'memory-disk'}
        transition={120}
        onLoad={() => setStatus('loaded')}
        onError={() => setStatus('error')}
      />
      {status === 'loading' && (
        <View style={[StyleSheet.absoluteFill, styles.center]} pointerEvents="none">
          <Skeleton style={[StyleSheet.absoluteFill, { borderRadius: 0, backgroundColor: '#111318' }]} />
          <Text style={styles.pageNo}>{page.number}</Text>
        </View>
      )}
      {status === 'error' && (
        <View style={[StyleSheet.absoluteFill, styles.center, styles.errorBg]}>
          <Text style={styles.errorText}>Page {page.number} didn’t load</Text>
          <Pressable
            style={({ pressed }) => [styles.retry, pressed && { opacity: 0.8 }]}
            onPress={() => {
              setStatus('loading');
              setAttempt((a) => a + 1);
              onRetry?.();
            }}
          >
            <Text style={styles.retryText}>Retry</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
  pageNo: { color: colors.textFaint, fontSize: font.xxl, fontWeight: '800' },
  errorBg: { backgroundColor: '#111318', gap: spacing.md },
  errorText: { color: colors.textMuted, fontSize: font.md },
  retry: {
    backgroundColor: colors.accent,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.sm + 2,
    borderRadius: radius.pill,
  },
  retryText: { color: '#fff', fontWeight: '700' },
});
