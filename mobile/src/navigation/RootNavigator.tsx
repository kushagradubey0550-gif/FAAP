import Ionicons from '@expo/vector-icons/Ionicons';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import type { ComponentProps } from 'react';
import { NotificationBell } from '../components/NotificationBell';
import { APP_NAME } from '../config';
import { ForgotPasswordScreen } from '../screens/auth/ForgotPasswordScreen';
import { BadgesScreen } from '../screens/BadgesScreen';
import { BlockedUsersScreen } from '../screens/BlockedUsersScreen';
import { DateOfBirthScreen } from '../screens/DateOfBirthScreen';
import { DeleteAccountScreen } from '../screens/DeleteAccountScreen';
import { PageScreen } from '../screens/PageScreen';
import { CommentsScreen } from '../screens/CommentsScreen';
import { DownloadsScreen } from '../screens/DownloadsScreen';
import { LoginScreen } from '../screens/auth/LoginScreen';
import { RegisterScreen } from '../screens/auth/RegisterScreen';
import { FavoritesScreen } from '../screens/FavoritesScreen';
import { HistoryScreen } from '../screens/HistoryScreen';
import { HomeScreen } from '../screens/HomeScreen';
import { LibraryScreen } from '../screens/LibraryScreen';
import { NotificationsScreen } from '../screens/NotificationsScreen';
import { ProfileScreen } from '../screens/ProfileScreen';
import { ReaderScreen } from '../screens/ReaderScreen';
import { SeriesDetailsScreen } from '../screens/SeriesDetailsScreen';
import { SettingsScreen } from '../screens/SettingsScreen';
import { VideoScreen } from '../screens/VideoScreen';
import { useColors } from '../theme';
import type { RootStackParamList, TabParamList } from './types';

const Stack = createNativeStackNavigator<RootStackParamList>();
const Tabs = createBottomTabNavigator<TabParamList>();

type IconName = ComponentProps<typeof Ionicons>['name'];
const tabIcon = (active: IconName, inactive: IconName) =>
  function TabIcon({ color, focused, size }: { color: string; focused: boolean; size: number }) {
    return <Ionicons name={focused ? active : inactive} color={color} size={size - 2} />;
  };

function MainTabs() {
  const c = useColors();
  return (
    <Tabs.Navigator
      screenOptions={{
        headerStyle: { backgroundColor: c.bg },
        headerTintColor: c.text,
        headerShadowVisible: false,
        headerTitleStyle: { fontWeight: '800', color: c.text },
        tabBarStyle: { backgroundColor: c.surface, borderTopColor: c.border },
        tabBarActiveTintColor: c.accent,
        tabBarInactiveTintColor: c.textMuted,
        sceneStyle: { backgroundColor: c.bg },
      }}
    >
      <Tabs.Screen
        name="Home"
        component={HomeScreen}
        options={{
          title: APP_NAME,
          tabBarLabel: 'Home',
          headerTitleStyle: { fontWeight: '800', color: c.accent },
          headerRight: () => <NotificationBell />,
          tabBarIcon: tabIcon('home', 'home-outline'),
        }}
      />
      <Tabs.Screen
        name="Library"
        component={LibraryScreen}
        options={{ tabBarIcon: tabIcon('search', 'search-outline') }}
      />
      <Tabs.Screen
        name="Favorites"
        component={FavoritesScreen}
        options={{ tabBarIcon: tabIcon('heart', 'heart-outline') }}
      />
      <Tabs.Screen name="History" component={HistoryScreen} options={{ tabBarIcon: tabIcon('time', 'time-outline') }} />
      <Tabs.Screen
        name="Profile"
        component={ProfileScreen}
        options={{ tabBarIcon: tabIcon('person-circle', 'person-circle-outline') }}
      />
    </Tabs.Navigator>
  );
}

export function RootNavigator() {
  const c = useColors();
  return (
    <Stack.Navigator
      screenOptions={{
        headerStyle: { backgroundColor: c.bg },
        headerTintColor: c.text,
        headerShadowVisible: false,
        contentStyle: { backgroundColor: c.bg },
      }}
    >
      <Stack.Screen name="Tabs" component={MainTabs} options={{ headerShown: false }} />
      <Stack.Screen
        name="SeriesDetails"
        component={SeriesDetailsScreen}
        // headerStyle must be overridden too, or the stack-wide background makes the bar opaque.
        options={{
          title: '',
          headerTransparent: true,
          headerStyle: { backgroundColor: 'transparent' },
          headerTintColor: '#fff',
        }}
      />
      <Stack.Screen
        name="Reader"
        component={ReaderScreen}
        options={{ headerShown: false, animation: 'fade', contentStyle: { backgroundColor: '#000' } }}
      />
      <Stack.Screen
        name="Video"
        component={VideoScreen}
        options={{ headerShown: false, animation: 'fade', contentStyle: { backgroundColor: '#000' } }}
      />
      <Stack.Group screenOptions={{ presentation: 'modal' }}>
        <Stack.Screen name="Login" component={LoginScreen} options={{ title: 'Sign in' }} />
        <Stack.Screen name="Register" component={RegisterScreen} options={{ title: 'Create account' }} />
        <Stack.Screen name="ForgotPassword" component={ForgotPasswordScreen} options={{ title: 'Reset password' }} />
      </Stack.Group>
      <Stack.Screen name="Settings" component={SettingsScreen} />
      <Stack.Screen
        name="Comments"
        component={CommentsScreen}
        options={({ route }) => ({ title: 'Comments', headerBackTitle: route.params.title })}
      />
      <Stack.Screen name="Notifications" component={NotificationsScreen} />
      <Stack.Screen name="Downloads" component={DownloadsScreen} />
      <Stack.Screen name="BlockedUsers" component={BlockedUsersScreen} options={{ title: 'Blocked users' }} />
      <Stack.Screen name="Badges" component={BadgesScreen} options={{ title: 'Streak & badges' }} />
      <Stack.Screen name="Page" component={PageScreen} options={{ title: '' }} />
      <Stack.Screen name="DeleteAccount" component={DeleteAccountScreen} options={{ title: 'Delete account' }} />
      <Stack.Screen name="DateOfBirth" component={DateOfBirthScreen} options={{ title: 'Date of birth' }} />
    </Stack.Navigator>
  );
}
