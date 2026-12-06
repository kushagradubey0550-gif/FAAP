import type Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps } from 'react';

type IconName = ComponentProps<typeof Ionicons>['name'];

const ICONS: Record<string, IconName> = {
  first_episode: 'book',
  streak_3: 'flame',
  streak_7: 'bonfire',
  streak_30: 'trophy',
  episodes_10: 'library',
  episodes_50: 'albums',
  episodes_100: 'medal',
  series_complete: 'checkmark-done',
  first_comment: 'chatbubble',
  first_rating: 'star',
};

/** Icon for a badge key (badges added on the server later get a ribbon). */
export const badgeIcon = (key: string): IconName => ICONS[key] ?? 'ribbon';
