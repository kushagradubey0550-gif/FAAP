/**
 * Deep links: `fap://series/<id>`, `fap://read/<id>`, `fap://watch/<id>`, `fap://home` and
 * `fap://notifications`. They come from the share pages (backend /s/...), push notifications and
 * the in-app inbox. In Expo Go the scheme is exp://<host>:8081/--/<path> instead.
 */
import { createNavigationContainerRef, type LinkingOptions } from '@react-navigation/native';
import * as Linking from 'expo-linking';
import { initialPushUrl, subscribePushTaps } from '../services/push';
import type { RootStackParamList } from './types';

export const navigationRef = createNavigationContainerRef<RootStackParamList>();

/**
 * Expo Go opens links as `exp://<host>:8081/--/<path>`. `Linking.createURL` returns `fap:///` even
 * there (the app declares its own scheme), so rewrite those links to `fap://<path>` ourselves.
 */
function normalize(url: string): string {
  return url.replace(/^exps?:\/\/[^/]+\/--\//, 'fap://');
}

export const linking: LinkingOptions<RootStackParamList> = {
  prefixes: ['fap://'],
  config: {
    // Deep-linked screens open on top of the tabs, so Back leads somewhere.
    initialRouteName: 'Tabs',
    screens: {
      Tabs: { screens: { Home: 'home' } },
      SeriesDetails: 'series/:seriesId',
      Reader: 'read/:episodeId',
      Video: 'watch/:episodeId',
      Notifications: 'notifications',
    },
  },
  async getInitialURL() {
    const url = await Linking.getInitialURL();
    return url ? normalize(url) : await initialPushUrl();
  },
  subscribe(listener) {
    const sub = Linking.addEventListener('url', ({ url }) => listener(normalize(url)));
    const unsubscribePush = subscribePushTaps(listener);
    return () => {
      sub.remove();
      unsubscribePush();
    };
  },
};

const APP_LINK = /^fap:\/\/(read|watch|series|home|notifications)(?:\/([A-Za-z0-9]+))?/;

/** Opens a `fap://` link from inside the app (inbox rows). Returns false if it isn't one. */
export function openAppLink(url: string): boolean {
  const m = APP_LINK.exec(url);
  if (!m || !navigationRef.isReady()) return false;
  const [, kind, id] = m;
  if (kind === 'read' && id) navigationRef.navigate('Reader', { episodeId: id });
  else if (kind === 'watch' && id) navigationRef.navigate('Video', { episodeId: id });
  else if (kind === 'series' && id) navigationRef.navigate('SeriesDetails', { seriesId: id });
  else if (kind === 'notifications') navigationRef.navigate('Notifications');
  else navigationRef.navigate('Tabs', { screen: 'Home' });
  return true;
}
