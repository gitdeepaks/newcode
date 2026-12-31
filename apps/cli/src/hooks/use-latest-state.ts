import { type RefObject, useCallback, useRef, useState } from "react";

/**
 * State for key handlers. Several keys can arrive in one write, with no render
 * between them, so a handler reads the ref: the value from the last render can
 * be some keys behind.
 */
export function useLatestState<T>(
  initial: T,
): [value: T, setValue: (next: T) => void, latestRef: RefObject<T>] {
  const [value, setState] = useState(initial);
  const latestRef = useRef(initial);
  const setValue = useCallback((next: T) => {
    latestRef.current = next;
    setState(next);
  }, []);
  return [value, setValue, latestRef];
}
