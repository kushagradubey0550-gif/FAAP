/**
 * Crash reporting with Sentry (free Developer plan). Off unless EXPO_PUBLIC_SENTRY_DSN is set.
 * Sends crashes and unexpected errors with technical details (device model, OS, app version),
 * never the reader's name or email; signed media URLs lose their query string.
 * In Expo Go only JavaScript errors are captured; native crashes need a dev/release build.
 */
import * as Sentry from '@sentry/react-native';
import Constants from 'expo-constants';

const DSN = process.env.EXPO_PUBLIC_SENTRY_DSN;

export const monitoringEnabled = !!DSN;

const stripQuery = (url: unknown) => (typeof url === 'string' ? url.split('?')[0] : url);

export function initMonitoring() {
  if (!DSN) return;
  Sentry.init({
    dsn: DSN,
    environment: __DEV__ ? 'development' : 'production',
    release: `fap-mobile@${Constants.expoConfig?.version ?? '0'}`,
    sendDefaultPii: false,
    tracesSampleRate: 0,
    attachScreenshot: false,
    attachViewHierarchy: false,
    beforeBreadcrumb(b) {
      if (b.data?.url) b.data.url = stripQuery(b.data.url);
      return b;
    },
    beforeSend(event) {
      delete event.user;
      if (event.request?.url) event.request.url = stripQuery(event.request.url) as string;
      return event;
    },
  });
}

/** Reports an unexpected error (no-op when Sentry is off). */
export function reportError(error: unknown, context?: Record<string, unknown>) {
  if (!DSN) return;
  Sentry.captureException(error, context ? { extra: context } : undefined);
}

/** Wraps the root component so Sentry sees crashes in rendering (no-op when off). */
export function withMonitoring(Root: () => React.JSX.Element): () => React.JSX.Element {
  return DSN ? (Sentry.wrap(Root) as unknown as () => React.JSX.Element) : Root;
}
