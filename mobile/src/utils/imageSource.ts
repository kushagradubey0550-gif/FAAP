import type { ImageSource } from 'expo-image';

/**
 * expo-image source for an image from storage. URLs are signed and get re-signed over time, but the
 * object path never changes content (new uploads get a new timestamped key). Caching by the path keeps
 * covers and thumbnails cached across re-signing, so lists don't re-download them.
 */
export function storedImage(url: string | null | undefined): ImageSource | null {
  if (!url) return null;
  if (!/^https?:/.test(url)) return { uri: url };
  const q = url.indexOf('?');
  return { uri: url, cacheKey: q === -1 ? url : url.slice(0, q) };
}
