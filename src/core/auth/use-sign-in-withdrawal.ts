import { useEffect, useRef, type RefObject } from 'react';

/**
 * A signal for `sendSignIn` that aborts when the form goes away, so a sign-in the user cancelled while
 * it waited for its turn is not sent. The controller belongs to the effect: `StrictMode` mounts twice,
 * and one made during render would already be aborted.
 */
export function useSignInWithdrawal(): RefObject<AbortSignal | undefined> {
  const signalRef = useRef<AbortSignal | undefined>(undefined);
  useEffect(() => {
    const controller = new AbortController();
    signalRef.current = controller.signal;
    return () => controller.abort();
  }, []);
  return signalRef;
}
