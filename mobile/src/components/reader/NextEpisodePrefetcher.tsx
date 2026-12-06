import { Image } from 'expo-image';
import { StyleSheet, View } from 'react-native';
import { useEpisode } from '../../api/queries';

const PREFETCH_PAGES = 3;

/**
 * Warms the cache for the next episode: fetches its data (so opening it is instant)
 * and renders its first pages invisibly. We render instead of using Image.prefetch()
 * because prefetch caches by URL, while the reader caches by the stable `cacheKey`.
 */
export function NextEpisodePrefetcher({ episodeId }: { episodeId: string }) {
  const { data } = useEpisode(episodeId);
  if (!data) return null;
  return (
    <View style={styles.hidden} pointerEvents="none">
      {data.pages.slice(0, PREFETCH_PAGES).map((p) => (
        <Image
          key={p.cacheKey}
          source={{ uri: p.url, cacheKey: p.cacheKey }}
          cachePolicy="memory-disk"
          allowDownscaling={false}
          style={styles.pixel}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  hidden: { position: 'absolute', width: 1, height: 1, opacity: 0, overflow: 'hidden' },
  pixel: { width: 1, height: 1 },
});
