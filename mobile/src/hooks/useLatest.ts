import { useLayoutEffect, useRef } from 'react';

/** Ref that always holds the latest value — for callbacks registered once (player events, timers). */
export function useLatest<T>(value: T) {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
}
