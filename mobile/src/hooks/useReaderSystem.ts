import * as Brightness from 'expo-brightness';
import * as ScreenCapture from 'expo-screen-capture';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';

/**
 * In-app brightness for the reader. Only touches brightness once the user moves
 * the slider, and restores the original level when the reader closes.
 */
export function useReaderBrightness() {
  const [value, setValue] = useState<number | null>(null);
  const original = useRef<number | null>(null);
  const changed = useRef(false);

  useEffect(() => {
    Brightness.getBrightnessAsync()
      .then((b) => {
        original.current = b;
        setValue(b);
      })
      .catch(() => undefined);

    return () => {
      if (!changed.current) return;
      if (Platform.OS === 'android') void Brightness.restoreSystemBrightnessAsync().catch(() => undefined);
      else if (original.current !== null) void Brightness.setBrightnessAsync(original.current).catch(() => undefined);
    };
  }, []);

  const set = useCallback((v: number) => {
    changed.current = true;
    setValue(v);
    void Brightness.setBrightnessAsync(v).catch(() => undefined);
  }, []);

  return { brightness: value, setBrightness: set };
}

/** Blocks screenshots / screen recording (Android FLAG_SECURE) while `enabled`. Controlled by backend config. */
export function useScreenCaptureBlock(enabled: boolean | undefined) {
  useEffect(() => {
    if (!enabled) return;
    void ScreenCapture.preventScreenCaptureAsync('reader').catch(() => undefined);
    return () => {
      void ScreenCapture.allowScreenCaptureAsync('reader').catch(() => undefined);
    };
  }, [enabled]);
}
