import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { CompositeScreenProps, NavigatorScreenParams } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { PageKey } from '../api/types';

export type TabParamList = {
  Home: undefined;
  Library: undefined;
  Favorites: undefined;
  History: undefined;
  Profile: undefined;
};

export type RootStackParamList = {
  Tabs: NavigatorScreenParams<TabParamList> | undefined;
  SeriesDetails: { seriesId: string; title?: string };
  /** `initialPage` is 0-based (resume / "Continue"). */
  Reader: { episodeId: string; initialPage?: number };
  Video: { episodeId: string };
  Login: undefined;
  Register: undefined;
  ForgotPassword: { email?: string } | undefined;
  Settings: undefined;
  Comments: { episodeId: string; title?: string };
  Notifications: undefined;
  Downloads: undefined;
  BlockedUsers: undefined;
  Badges: undefined;
  Page: { key: PageKey };
  DeleteAccount: undefined;
  DateOfBirth: undefined;
};

export type ScreenProps<T extends keyof RootStackParamList> = NativeStackScreenProps<RootStackParamList, T>;
export type TabScreenProps<T extends keyof TabParamList> = CompositeScreenProps<
  BottomTabScreenProps<TabParamList, T>,
  NativeStackScreenProps<RootStackParamList>
>;

declare global {
  // Lets useNavigation() know our routes without passing generics everywhere.
  namespace ReactNavigation {
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type
    interface RootParamList extends RootStackParamList {}
  }
}
