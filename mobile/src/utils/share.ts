import { Share } from 'react-native';
import { API_URL } from '../config';

/**
 * Public share pages are served by the backend (/s/...): they show a preview (title, cover) and
 * open the app through the `fap://` scheme, or the store when it isn't installed.
 */
const SITE_URL = API_URL.replace(/\/api\/?$/, '');

export type ShareTarget = { kind: 'series'; id: string } | { kind: 'read' | 'watch'; id: string };

export const shareUrl = (t: ShareTarget) => `${SITE_URL}/s/${t.kind}/${t.id}`;

export async function shareLink(t: ShareTarget, title: string) {
  const url = shareUrl(t);
  await Share.share({ title, message: `${title}\n${url}`, url }).catch(() => undefined);
}
