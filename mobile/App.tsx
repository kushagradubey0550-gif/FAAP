import { NavigationContainer } from '@react-navigation/native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { isRunningInExpoGo } from 'expo';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, useState } from 'react';
import { StyleSheet } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { BadgeToast } from './src/components/BadgeToast';
import { ErrorBoundary } from './src/components/ErrorBoundary';
import { linking, navigationRef } from './src/navigation/linking';
import { RootNavigator } from './src/navigation/RootNavigator';
import { OnboardingScreen } from './src/screens/OnboardingScreen';
import { startAccountSync } from './src/services/account';
import { initMonitoring, withMonitoring } from './src/services/monitoring';
import { useAppState } from './src/store/appState';
import { useAuth } from './src/store/auth';
import { navThemeFor, useColors, useIsDark } from './src/theme';

initMonitoring();
// Keep the splash screen up until the saved session and app state are loaded (no flash of the wrong screen).
void SplashScreen.preventAutoHideAsync().catch(() => undefined);
if (!isRunningInExpoGo()) SplashScreen.setOptions({ fade: true, duration: 250 }); // dev/release builds only

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 2, staleTime: 60_000 },
  },
});

// Progress/favorites sync with the account (no-op for guests), push registration, streaks.
startAccountSync(queryClient);

const hydrated = () => useAppState.persist.hasHydrated() && useAuth.persist.hasHydrated();

/** True once the persisted stores have loaded from disk. */
function useHydrated() {
  const [ready, setReady] = useState(hydrated);
  useEffect(() => {
    if (ready) return;
    const check = () => hydrated() && setReady(true);
    const unsubs = [useAppState.persist.onFinishHydration(check), useAuth.persist.onFinishHydration(check)];
    check();
    return () => unsubs.forEach((u) => u());
  }, [ready]);
  return ready;
}

function App() {
  const dark = useIsDark();
  const c = useColors();
  const theme = useMemo(() => navThemeFor(c, dark), [c, dark]);
  const ready = useHydrated();
  const onboardingDone = useAppState((s) => s.onboardingDone);
  const signedIn = useAuth((s) => !!s.refreshToken);

  useEffect(() => {
    if (!ready) return;
    // Readers who are already signed in skip the introduction.
    if (signedIn && !useAppState.getState().onboardingDone) useAppState.getState().finishOnboarding();
    void SplashScreen.hideAsync().catch(() => undefined);
  }, [ready, signedIn]);

  // Never hold the splash screen forever.
  useEffect(() => {
    const t = setTimeout(() => void SplashScreen.hideAsync().catch(() => undefined), 4000);
    return () => clearTimeout(t);
  }, []);

  const finishOnboarding = (next?: 'signIn' | 'register') => {
    useAppState.getState().finishOnboarding();
    if (next && navigationRef.isReady()) navigationRef.navigate(next === 'signIn' ? 'Login' : 'Register');
  };

  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <ErrorBoundary>
          <QueryClientProvider client={queryClient}>
            <NavigationContainer theme={theme} ref={navigationRef} linking={linking}>
              <StatusBar style={dark ? 'light' : 'dark'} />
              <RootNavigator />
              <BadgeToast />
            </NavigationContainer>
            {ready && !onboardingDone && !signedIn && <OnboardingScreen onDone={finishOnboarding} />}
          </QueryClientProvider>
        </ErrorBoundary>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

export default withMonitoring(App);

const styles = StyleSheet.create({
  root: { flex: 1 },
});
