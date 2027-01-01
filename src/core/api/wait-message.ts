import type { TFunction } from 'i18next';

/** Up to this many seconds a wait is named in seconds; above it, in minutes. */
const MAX_SECONDS_SHOWN = 120;

/**
 * The `common` locale keys of the wait message. `seconds` and `minutes` are i18next plural base
 * keys: the locales carry their `_one`, `_many` and `_other` forms, selected by `count`.
 */
export const WAIT_MESSAGE_KEYS = {
  seconds: 'auth.wait_seconds',
  minutes: 'auth.wait_minutes',
  moment: 'auth.wait_moment',
} as const;

/**
 * What a form says when Platform answers 429: wait and try again, and nothing about why, because
 * the status does not tell the reasons apart. `retryAfterSeconds` is the `Retry-After` header as
 * `retryAfterSecondsOf` or `ApiError.retryAfterSeconds` gives it: in seconds up to 120, above that
 * in minutes rounded up so that the text never asks for less than Platform did, and no number when
 * it is `null`. The namespace is named, so the `t` of any component works.
 */
export function waitMessage(retryAfterSeconds: number | null, t: TFunction): string {
  if (retryAfterSeconds === null) return String(t(WAIT_MESSAGE_KEYS.moment, { ns: 'common' }));
  if (retryAfterSeconds <= MAX_SECONDS_SHOWN) {
    return String(t(WAIT_MESSAGE_KEYS.seconds, { ns: 'common', count: retryAfterSeconds }));
  }
  const minutes = Math.ceil(retryAfterSeconds / 60);
  return String(t(WAIT_MESSAGE_KEYS.minutes, { ns: 'common', count: minutes }));
}
