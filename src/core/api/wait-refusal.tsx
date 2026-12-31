import type { ReactNode } from 'react';
import type { TFunction } from 'i18next';
import { isApiError, type ApiError } from './api-error';
import { waitMessage } from './wait-message';

/** The `data-error-code` of a request that Platform answered 429, identical in every locale. */
export const RATE_LIMITED = 'rate-limited';

export function isWaitRefusal(err: unknown): err is ApiError {
  return isApiError(err) && err.status === 429;
}

/**
 * What the console shows when Platform asks to wait (429): the wait message, in an element carrying
 * `data-error-code="rate-limited"`. The body is not read. Returns `null` for any other failure, so
 * the caller keeps its current handling.
 */
export function describeWaitRefusal(err: unknown, t: TFunction): ReactNode | null {
  if (!isWaitRefusal(err)) return null;
  return <span data-error-code={RATE_LIMITED}>{waitMessage(err.retryAfterSeconds, t)}</span>;
}
