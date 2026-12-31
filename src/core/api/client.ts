import { useAuthStore } from '@/core/auth/auth-store';
import { useTenantStore } from '@/core/tenant/tenant-store';
import { SessionChannel } from '@/core/session/session-channel';
import {
  PaymentRequiredError,
  isPaymentRequiredProblemDetails,
  usePaymentRequiredStore,
} from '@/core/licensing';
import { ApiError, retryAfterSecondsOf, unboundedRetryAfterSecondsOf } from './api-error';
import { startClockTimer } from './clock-timer';
import { queryClient } from './query-client';
import { takeRefreshTurn, type RefreshTurn } from './refresh-turn';
import {
  OfflineActionError,
  SessionWaitingError,
  isHeldTokenRejected,
  isHeldTokenUsable,
  isOfflineAction,
  markTokenRejected,
  sendBefore,
  startRequestTurn,
  waitForToken,
  type RequestTurn,
} from './request-token';
import {
  RENEWAL_TIMING,
  countNoVerdict,
  currentRenewal,
  endRenewal,
  heldSession,
  isImpersonating,
  isSignOutClaimed,
  isStillHeld,
  waitForNextRefresh,
  type HeldSession,
  type NoVerdict,
  type Renewal,
  type RenewalOutcome,
} from './session-renewal';
import {
  ImpersonationEndedError,
  endImpersonationLocally,
} from '@/core/auth/end-impersonation-locally';

export { ImpersonationEndedError, SessionWaitingError };
export type { RenewalOutcome };

interface RequestConfig {
  url: string;
  method: string;
  data?: unknown;
  params?: Record<string, string>;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  /**
   * When `true`, a 402 Payment Required does NOT pop the global upgrade modal —
   * it still throws {@link PaymentRequiredError} so the caller can handle it
   * locally (e.g. license-gated affordances that should silently no-op for
   * unlicensed tenants, like the optional typification AI suggestion).
   */
  suppressPaymentRequiredModal?: boolean;
  /**
   * How a successful body is read. `'json'` (the default) parses it; `'blob'` hands back the raw
   * bytes untouched, for downloads that must be saved exactly as served (the licensed-agent ledger
   * export, whose row hashes an offline verifier recomputes).
   */
  responseType?: 'json' | 'blob';
  /**
   * The `RequestInit.cache` mode, sent unchanged on the request and on its single retry after a
   * 401. Omitted, the browser's default applies. A recording passes `'no-store'` so its bytes are
   * never served from, or written to, the browser's HTTP cache.
   */
  cache?: RequestCache;
}

class UnauthorizedError extends Error {
  /** Whether the refused request was sent with an impersonation token (design D3). */
  readonly sentDuringImpersonation: boolean;
  /** The access token the refused request carried, or `null` for none (design W7). */
  readonly sentToken: string | null;

  constructor(sentDuringImpersonation: boolean, sentToken: string | null) {
    super('Unauthorized');
    this.name = 'UnauthorizedError';
    this.sentDuringImpersonation = sentDuringImpersonation;
    this.sentToken = sentToken;
  }
}

/**
 * Ends an impersonation that is over and rejects the request (design D3). Called for the 401 of a
 * request sent during an impersonation (Platform answers 401 only for an invalid, expired or revoked
 * token, and ending, revoking or timing out a session revokes its token) and by the pre-flight once
 * the impersonation token is past its `exp`. The request is NOT refreshed and replayed: a refresh
 * would mint the operator's own token from their cookie and send the request with it.
 */
function endImpersonationAndReject(): never {
  endImpersonationLocally();
  throw new ImpersonationEndedError();
}

/** A refresh somebody asked for and has no outcome yet; later askers of the same session share it. */
interface AskedRefresh {
  readonly outcome: Promise<RenewalOutcome>;
  /** Whether it is a forced one (design W7), or the renewal's own: both always reach the network. */
  readonly forced: boolean;
  readonly session: HeldSession;
}

let _asked: AskedRefresh | null = null;
/** The in-flight {@link probeSession} of this tab, shared by concurrent callers. */
let _probePromise: Promise<SessionProbeResult> | null = null;

/**
 * Lazily-created cross-tab bus. Built on first successful refresh so SSR /
 * test environments without `window` (or `BroadcastChannel`) never construct
 * one eagerly. `SessionChannel` itself degrades to a no-op when the underlying
 * `BroadcastChannel` is unavailable.
 */
let _sessionChannel: SessionChannel | null = null;

function getSessionChannel(): SessionChannel | null {
  if (typeof window === 'undefined') return null;
  if (!_sessionChannel) {
    _sessionChannel = new SessionChannel();
  }
  return _sessionChannel;
}

/** The body of a successful `POST /api/v1/auth/refresh`. */
interface RefreshResponseBody {
  accessToken: string;
  expiresAt: string;
  /** Whose token it is, exactly as the sign-in named them (design D6, rule 3). */
  user: { id: string };
  tenantId: string;
  permissions?: string[];
  sessionIdleTimeoutMinutes?: number;
  /** The caller's tenant type (design D5); omitted by an older Platform, which keeps the stored one. */
  tenantType?: string;
}

function postRefresh(signal: AbortSignal): Promise<Response> {
  return fetch('/api/v1/auth/refresh', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    signal,
  });
}

/**
 * Applies a successful refresh: pushes the new token into the auth store and broadcasts
 * `'refreshed'` to other tabs so they reschedule their proactive-refresh timers. Shared by
 * {@link renewAccessToken} and {@link probeSession}, so both apply a token the same way.
 */
function applyRefreshedToken(data: RefreshResponseBody): void {
  const store = useAuthStore.getState();
  if (store.user && store.tenantId) {
    store.setAuth(
      data.accessToken,
      new Date(data.expiresAt).getTime(),
      store.user,
      store.tenantId,
      // An omitted field keeps the stored list; an explicit array, the EMPTY one included, is the
      // server's answer and replaces it, as login does (`data.permissions ?? []`). Since Platform
      // v2.23.0 the refresh endpoint applies the same role-default fallback as login
      // (`EffectivePermissions`), so an unresolvable RBAC lookup reports the role defaults, never
      // `[]`; `[]` now means the caller holds nothing in this tenant (Platform filters
      // `features:agent-assist:manage` out for callers outside the Platform tenant). Keeping the
      // stored list on `[]` would leave such a session showing affordances the API rejects.
      data.permissions ?? store.permissions,
      store.features,
      data.sessionIdleTimeoutMinutes ?? store.sessionIdleTimeoutMinutes,
      // `undefined` keeps the stored type, like an omitted `permissions` (design D5).
      data.tenantType,
    );
  }

  // Tell other tabs a fresh token landed so they reschedule (and don't each
  // race to refresh). Only on success — a failed refresh broadcasts nothing.
  getSessionChannel()?.post('refreshed');
}

/** One answer of the refresh route, classified: the token comes only with `renewed`. */
type RefreshAnswer =
  | { readonly outcome: 'renewed'; readonly body: RefreshResponseBody }
  | { readonly outcome: 'refused' }
  | ({ readonly outcome: 'undecided' } & NoVerdict);

const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';

/**
 * Whether a success's body is a token this console can hold, and says whose it is: a captive portal
 * also answers 200.
 */
function isRefreshResponseBody(body: unknown): body is RefreshResponseBody {
  if (typeof body !== 'object' || body === null) return false;
  const { accessToken, expiresAt, user, tenantId } = body as Partial<
    Record<keyof RefreshResponseBody, unknown>
  >;
  return (
    isText(accessToken) &&
    isText(expiresAt) &&
    !Number.isNaN(Date.parse(expiresAt)) &&
    isText((user as { id?: unknown } | null | undefined)?.id) &&
    isText(tenantId)
  );
}

/**
 * Sends one refresh and classifies its answer. The one place that decides what an answer says about
 * the session, for {@link renewAccessToken} and {@link probeSession} alike. Never throws.
 *
 * Only a 401 and a 403 are a refusal. A 400 or a 404 is not: Platform answers them for failures of
 * its own, and so does a gateway without the route.
 */
async function requestRefresh(signal: AbortSignal, sentAt: number): Promise<RefreshAnswer> {
  let end: NoVerdict = { retryAfterSeconds: null, answered: false, sentAt };
  try {
    const res = await postRefresh(signal);
    if (res.status === 401 || res.status === 403) return { outcome: 'refused' };
    end = { ...end, answered: true };

    const body: unknown = res.ok ? await res.json().catch(() => null) : null;
    if (isRefreshResponseBody(body)) return { outcome: 'renewed', body };
    const retryAfterSeconds = unboundedRetryAfterSecondsOf(res.headers.get('Retry-After'));
    end = { ...end, retryAfterSeconds };
  } catch {
    // The network failed: no verdict.
  }
  return { outcome: 'undecided', ...end };
}

/** The end of a refresh that got no HTTP answer, or was never sent. */
const noAnswer = (sentAt: number): RefreshAnswer => ({
  outcome: 'undecided',
  retryAfterSeconds: null,
  answered: false,
  sentAt,
});

/**
 * {@link requestRefresh}, given up after 150 s without an answer, so that it frees the Web Lock, or
 * when a sign-in aborts it.
 */
async function requestRefreshWithinLimit(turn: RefreshTurn): Promise<RefreshAnswer> {
  const { controller } = turn;
  const sentAt = Date.now();
  if (controller.signal.aborted) return noAnswer(sentAt);

  turn.sentAt = sentAt;
  const givenUp = new Promise<RefreshAnswer>((resolve) => {
    controller.signal.addEventListener('abort', () => resolve(noAnswer(sentAt)));
  });
  const limit = startClockTimer(RENEWAL_TIMING.givenUpAfterMs, () => controller.abort());
  try {
    return await Promise.race([requestRefresh(controller.signal, sentAt), givenUp]);
  } finally {
    limit.cancel();
  }
}

/** Where a tab lands when its browser holds another user's session: the sign-in page says why. */
const SESSION_REPLACED_LOGIN = '/login?reason=session-replaced';

/**
 * Ends this tab's session because someone else signed in from this browser (design D6, rule 3).
 * Neither Platform nor the other tabs are told: the cookie is good and belongs to the other session.
 */
function endReplacedSession(): void {
  endRenewal('replaced');
  useAuthStore.getState().logout();
  window.location.href = SESSION_REPLACED_LOGIN;
}

/**
 * Reads the data on screen once more, after a renewal that outlived the held token: meanwhile reads
 * failed and events were missed (design D5). A read that is still waiting for the token is not sent
 * twice.
 */
function readTheScreenAgain(): void {
  void queryClient.invalidateQueries(undefined, { cancelRefetch: false });
}

interface RefreshJob {
  /** The renewal this refresh belongs to; `null` when anything else asked for it. */
  readonly renewal: Renewal | null;
  /**
   * Whether it is the session check. During an impersonation the check still sends its request and
   * reports the verdict, but applies no token and starts no renewal.
   */
  readonly isCheck: boolean;
  /** Asked when the turn comes: whether the held token has made the refresh unnecessary. */
  readonly isUnnecessary?: () => boolean;
}

/**
 * One refresh of this tab: its turn, its request, and what its answer changes (design D2, D6). The
 * lock is held for the request only, never for the wait that follows. Never rejects.
 *
 * It answers at the refresh's end, or `undecided` after 10 s without one. The refresh then goes on
 * and its answer still counts, but not as a second one without a verdict.
 */
function runRefresh(job: RefreshJob): Promise<RenewalOutcome> {
  const asker = heldSession();
  const mayRenew = !isImpersonating();
  /** Nobody signed in, or an impersonation: there is no session to renew. */
  const canRenew = () => mayRenew && !isImpersonating() && heldSession().userId !== null;
  /** The renewal that has already counted this refresh, after 10 s without an answer. */
  let countedIn: Renewal | null = null;

  /** Whether an answer may still say something about the session that sent the request. */
  const isInEffect = (session: HeldSession) =>
    isStillHeld(session) && (job.isCheck || !isImpersonating());

  const land = (sender: HeldSession, answer: RefreshAnswer): RenewalOutcome => {
    if (!isInEffect(sender)) return 'undecided';
    if (answer.outcome === 'refused') {
      // An open page whose token no longer works may have nothing that asks for a refresh, so the
      // renewal signs out itself and the guard redirects, keeping the page to return to (design D5).
      // A page load has no token: its restore answers the guard.
      const endsThePage =
        currentRenewal() !== null && sender.token !== null && !isHeldTokenUsable();
      endRenewal('refused');
      // A session check that waited for this answer signs out instead, with its own reason.
      if (endsThePage && !isSignOutClaimed()) useAuthStore.getState().logout();
      return 'refused';
    }
    if (answer.outcome === 'renewed') {
      const { user, tenantId } = answer.body;
      const isOurs = user.id === sender.userId && tenantId === sender.tenantId;
      // The refresh cookie belongs to the original sign-in — during an impersonation, the
      // operator's. Applying its token would install the operator's own token next to the target
      // tenant while the impersonation stays active, dropping its read-only guard and its
      // attribution. So the check only reports the verdict and keeps the impersonation token.
      if (isImpersonating()) return isOurs ? 'renewed' : 'undecided';
      // Nobody is signed in here, so there is no session to renew or to end.
      if (sender.userId === null) return 'undecided';
      if (!isOurs) {
        endReplacedSession();
        return 'replaced';
      }
      const wentWithoutAToken = currentRenewal() !== null && !isHeldTokenUsable();
      endRenewal('renewed');
      try {
        applyRefreshedToken(answer.body);
      } catch {
        return 'undecided';
      }
      if (wentWithoutAToken) readTheScreenAgain();
      return 'renewed';
    }
    if (canRenew()) {
      if (countedIn === null || countedIn !== currentRenewal()) countNoVerdict(sendRenewalRefresh);
      waitForNextRefresh(answer);
    }
    return 'undecided';
  };

  const takeTurn = async (turn: RefreshTurn): Promise<RenewalOutcome> => {
    // The renewal was cancelled while this waited, or another refresh opened one meanwhile.
    const renewal = countedIn ?? job.renewal;
    if (currentRenewal() !== renewal) return 'undecided';

    const sender = heldSession();
    if (sender.userId !== asker.userId || sender.tenantId !== asker.tenantId) return 'undecided';
    if (!job.isCheck && isImpersonating()) return 'undecided';
    // The renewal's own refresh always reaches the network: only the server can judge the session.
    if (renewal === null && job.isUnnecessary?.()) return 'renewed';

    return land(sender, await requestRefreshWithinLimit(turn));
  };

  return new Promise((resolve) => {
    const noAnswerYet = mayRenew
      ? startClockTimer(RENEWAL_TIMING.noAnswerAfterMs, () => {
          if (isInEffect(asker) && canRenew() && currentRenewal() === job.renewal) {
            countedIn = countNoVerdict(sendRenewalRefresh);
          }
          resolve('undecided');
        })
      : null;

    takeRefreshTurn(takeTurn)
      .catch(() =>
        // The lock could not be had: nothing was sent, which says nothing about the session.
        land(asker, noAnswer(Date.now())),
      )
      .then(resolve, () => resolve('undecided'))
      .finally(() => noAnswerYet?.cancel());
  });
}

/** {@link runRefresh}, shared with whoever asks for a refresh before it has an outcome. */
function askForRefresh(job: RefreshJob, forced: boolean): Promise<RenewalOutcome> {
  const asked: AskedRefresh = { outcome: runRefresh(job), forced, session: heldSession() };
  _asked = asked;
  void asked.outcome.then(() => {
    if (_asked === asked) _asked = null;
  });
  return asked.outcome;
}

/** The renewal's next refresh, when its wait is over. */
function sendRenewalRefresh(renewal: Renewal): void {
  void askForRefresh({ renewal, isCheck: false }, true);
}

/**
 * Whether the held token makes a refresh unnecessary: valid for longer than `minValidityMs`, or,
 * when no minimum is given, not inside the store's expiry buffer ({@link renewAccessToken}).
 */
function heldTokenStaysValid(minValidityMs: number | undefined): boolean {
  const state = useAuthStore.getState();
  if (minValidityMs === undefined) return !state.isTokenExpired();
  return state.tokenExpiry !== null && state.tokenExpiry - Date.now() > minValidityMs;
}

/**
 * How {@link renewAccessToken} decides whether the network is needed.
 *
 * - `minValidityMs` (design D9) is how long the held token must stay valid for the lock body to skip
 *   the network. Omitted, the skip is the request pre-flight's own test (`isTokenExpired()`, a 30 s
 *   buffer). The session manager passes its refresh lead (60 s).
 * - `force` with `rejectedToken` (change `cdr-list-reads-its-envelope`, design W7) is the recovery of
 *   a server 401: the server refused `rejectedToken`, so its validity by the console's clock proves
 *   nothing. Inside the lock the held token is compared with it instead: the same token is re-minted
 *   over the network; a different one (an earlier forced refresh in this tab already replaced it) is
 *   kept without a request. Tokens are per-tab, so another tab's re-mint never shows here.
 */
export type RefreshOptions =
  | { readonly force?: false; readonly minValidityMs?: number }
  | { readonly force: true; readonly rejectedToken: string | null };

/** Whether the token this tab holds is still the one the server rejected. */
function stillHoldsRejected(rejectedToken: string | null): boolean {
  return useAuthStore.getState().accessToken === rejectedToken;
}

/**
 * Refreshes the access token, deduplicated per-tab via `_asked` and
 * serialized across tabs via the Web Locks API (`'verbara-refresh'`). When
 * `navigator.locks` is unavailable the per-tab dedupe still applies and the
 * request is sent without a lock.
 *
 * Resolves to a {@link RenewalOutcome}: `renewed` when the token is now valid
 * (including the "another tab already refreshed" fast-path), and callers log out
 * only on `refused`: on `replaced` this module has already done it. Exported so
 * the session manager can trigger proactive refreshes.
 *
 * While the renewal waits, it answers `undecided` and sends nothing: only the renewal decides when
 * the next refresh goes out (design D2). A refresh that is out and has had no answer for 10 s gives
 * the same.
 *
 * A number is the `minValidityMs` of {@link RefreshOptions} (the session manager's form). With
 * `force`, the held-token fast path is replaced by the token comparison of {@link RefreshOptions}.
 * A forced call that finds an unforced refresh in flight in this tab waits for it, and, if that one
 * left the rejected token in place (its fast path made no request), issues its own forced call once.
 */
export function renewAccessToken(options?: number | RefreshOptions): Promise<RenewalOutcome> {
  const opts: RefreshOptions =
    typeof options === 'number' ? { minValidityMs: options } : (options ?? {});
  return refreshWith(opts, true);
}

async function refreshWith(opts: RefreshOptions, mayJoin: boolean): Promise<RenewalOutcome> {
  // A call that may not join (a forced re-issue) waits for whatever is in flight, then runs its own.
  if (!mayJoin) while (_asked) await _asked.outcome;

  // The refresh cookie belongs to the operator's own sign-in: during an impersonation a refresh
  // would install the operator's token next to the impersonated tenant (H17, design D3). Like the
  // session probe, it makes no call then, and reports whether the held impersonation token is still
  // before its `exp` (the 30 s buffer applies only to tokens the console can renew).
  const impersonation = useAuthStore.getState().impersonation;
  if (impersonation?.active) {
    return Date.now() < impersonation.expiresAt ? 'renewed' : 'undecided';
  }

  // Another session's refresh, still out after a sign-out, says nothing about this one.
  if (_asked && mayJoin && isStillHeld(_asked.session)) {
    const inFlightWasForced = _asked.forced;
    const shared = await _asked.outcome;
    if (
      !opts.force ||
      inFlightWasForced ||
      shared !== 'renewed' ||
      !stillHoldsRejected(opts.rejectedToken)
    ) {
      return shared;
    }
    // The shared call was unforced and kept the rejected token: one forced call of our own.
    return refreshWith(opts, false);
  }
  if (currentRenewal()) return 'undecided';

  // An earlier forced refresh in this tab may have replaced the rejected token, or another refresh
  // may have landed while this one waited for its turn. Without Web Locks only the refresh ahead of
  // the expiry, which says how long the token must last, is spared; any other asks the server.
  const isUnnecessary = () => {
    const hasLocks = typeof navigator !== 'undefined' && Boolean(navigator.locks);
    if (!hasLocks && (opts.force || opts.minValidityMs === undefined)) return false;
    return opts.force
      ? !stillHoldsRejected(opts.rejectedToken)
      : heldTokenStaysValid(opts.minValidityMs);
  };
  return askForRefresh({ renewal: null, isCheck: false, isUnnecessary }, opts.force === true);
}

/**
 * What a session probe found out about the session (design D5):
 * - `active` — the server minted a new access token, so the session holds;
 * - `ended` — the server refused the refresh (401 or 403), so the session is gone;
 * - `unknown` — no verdict (network failure, 5xx, or any other answer). Never a reason to sign out.
 *   Also when the answer was for another user: the session of this tab has then ended already, except
 *   during an impersonation, where nothing changes.
 */
export type SessionProbeResult = 'active' | 'ended' | 'unknown';

/** The session check's name for each outcome of the refresh it sends. */
const PROBE_RESULT = {
  renewed: 'active',
  refused: 'ended',
  replaced: 'unknown',
  undecided: 'unknown',
} as const satisfies Record<RenewalOutcome, SessionProbeResult>;

/**
 * Asks the server whether the session still exists, by a REAL `POST /api/v1/auth/refresh`.
 *
 * Unlike {@link renewAccessToken} it has no "held token is not expired" short-circuit: a
 * suspended account keeps a valid access token for up to its lifetime, and only the server knows
 * the refresh lineage was revoked. It runs under the same `verbara-refresh` Web Lock (so it never
 * overlaps another tab's refresh), never overlaps an in-flight refresh in this tab, and concurrent
 * probes in one tab share one request.
 *
 * On `active` the new token is applied exactly as {@link renewAccessToken} applies one, except
 * while an impersonation is active. While a renewal is in progress it answers `unknown` and sends
 * nothing. Never throws.
 */
export function probeSession(): Promise<SessionProbeResult> {
  if (_probePromise) return _probePromise;

  if (currentRenewal()) return Promise.resolve('unknown');

  const probe = runRefresh({ renewal: null, isCheck: true }).then(
    (outcome) => PROBE_RESULT[outcome],
  );
  _probePromise = probe;
  void probe.then(() => {
    if (_probePromise === probe) _probePromise = null;
  });
  return probe;
}

/**
 * Result envelope returned by {@link customFetchWithHeaders}. Exposes the
 * decoded body alongside the raw `Headers` object so callers can inspect
 * response metadata (e.g. `X-Metrics-Available` from the queue metrics
 * endpoint — see R5.2 PC.2 / B.2).
 */
export interface FetchResult<T> {
  readonly data: T;
  readonly headers: Headers;
}

/**
 * The tenant an authenticated request names in `X-Tenant-Id`, or `null` for none. During an
 * impersonation every request names the impersonated tenant, whatever the tenant store holds (H17,
 * design D4): Platform refuses a header that differs from the impersonation token's `tid`. The
 * tenant store is never touched by an impersonation, so once it ends, by any path, the header is
 * again the one it was before the start. The console's brand follows the same tenant
 * (`licensee-branding-in-the-console`, design D4).
 */
export function requestTenantId(): string | null {
  const { impersonation, tenantId } = useAuthStore.getState();
  if (impersonation?.active === true) return impersonation.targetTenantId;
  return useTenantStore.getState().activeTenantId ?? tenantId;
}

async function executeRequestRaw<T>(config: RequestConfig): Promise<FetchResult<T>> {
  const { accessToken, impersonation } = useAuthStore.getState();
  const sentDuringImpersonation = impersonation?.active === true;
  const tenantId = requestTenantId();

  const url = new URL(config.url, window.location.origin);
  if (config.params) {
    Object.entries(config.params).forEach(([k, v]) => url.searchParams.set(k, v));
  }

  const response = await fetch(url.toString(), {
    method: config.method,
    body: config.data ? JSON.stringify(config.data) : undefined,
    signal: config.signal,
    ...(config.cache && { cache: config.cache }),
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...config.headers,
      ...(accessToken && { Authorization: `Bearer ${accessToken}` }),
      ...(tenantId && { 'X-Tenant-Id': tenantId }),
    },
  });

  if (response.status === 401) {
    throw new UnauthorizedError(sentDuringImpersonation, accessToken);
  }

  // Pro v2.4.0-pro + Platform v2.2.0 — LicenseGate middleware returns 402
  // Payment Required with RFC 9457 ProblemDetails carrying tier_required /
  // trial_url / upgrade_url / contact_sales_url extension members. Surface
  // them via the global PaymentRequiredDialogHost so the user sees an
  // actionable upgrade modal instead of a generic error toast.
  if (response.status === 402) {
    const body = await response.json().catch(() => null);
    if (isPaymentRequiredProblemDetails(body)) {
      // The caller may opt out of the global upgrade modal (e.g. an optional
      // license-gated affordance that should silently no-op when unlicensed).
      if (!config.suppressPaymentRequiredModal) {
        usePaymentRequiredStore.getState().show(body);
      }
      throw new PaymentRequiredError(body);
    }
    // Defensive fallback — Platform should never return 402 without a
    // ProblemDetails body, but if it ever does, fail closed with a generic
    // error rather than swallowing it silently.
    throw new Error('Payment Required (malformed response)');
  }

  if (response.status === 204) {
    return { data: undefined as T, headers: response.headers };
  }

  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null);
    // The status, Platform's machine code and the `errors` list survive; `message` keeps the
    // value callers have always read (design D1, ADR-0013).
    // `Retry-After` (whole seconds) travels with it for a throttled mint (design D3).
    throw new ApiError(
      response.status,
      body,
      retryAfterSecondsOf(response.headers.get('Retry-After')),
    );
  }

  const data = (
    config.responseType === 'blob' ? await response.blob() : await response.json()
  ) as T;
  return { data, headers: response.headers };
}

async function executeRequest<T>(config: RequestConfig): Promise<T> {
  const result = await executeRequestRaw<T>(config);
  return result.data;
}

/** A refused refresh with no renewal in progress: signs out and loads the sign-in page. */
function signOutAfterRefusal(): void {
  // A session check is signing out already, and its page load says why.
  if (isSignOutClaimed()) return;
  useAuthStore.getState().logout();
  window.location.href = '/login';
}

/**
 * Pre-flight: make sure a usable token exists before the request goes out.
 *
 * The condition used to be `isTokenExpired() && accessToken`, where the `&& accessToken` term
 * existed to skip the refresh for anonymous callers (the login page). Now that credentials are no
 * longer persisted, that term also excluded the legitimate rehydrated-but-tokenless case, so a
 * request issued while the session was restoring would have travelled unauthenticated. It is keyed
 * on `hasSession()` instead — "we believe there is a session" — and lives in one place because both
 * fetch variants need it and previously duplicated it.
 *
 * A token Platform refused counts as none, whatever its expiry says. The wait is at most 10 s
 * ({@link waitForToken}); without a token by then the request is not sent and the user stays signed in.
 */
async function ensureTokenBeforeRequest(turn: RequestTurn): Promise<void> {
  const state = useAuthStore.getState();
  // During an impersonation the request goes out with the impersonation token while it is before
  // its `exp`; past it, the impersonation ends locally and the request is not sent (design D3).
  if (state.impersonation?.active) {
    if (Date.now() < state.impersonation.expiresAt) return;
    endImpersonationAndReject();
  }
  if (!state.hasSession()) return;
  const isRejected = isHeldTokenRejected();
  if (state.accessToken && !state.isTokenExpired() && !isRejected) return;

  const outcome = await waitForToken(turn, () =>
    renewAccessToken(isRejected ? { force: true, rejectedToken: state.accessToken } : {}),
  );
  if (outcome === 'renewed') return;
  // On `replaced` the sign-in page is already loading, with its reason: nothing here may navigate.
  if (outcome === 'refused') signOutAfterRefusal();
  throw new Error('Session expired');
}

/**
 * Sends a request and, on a server 401, recovers once (design W7): a request sent during an
 * impersonation ends it and is not replayed (design D3); any other forces a real refresh of the
 * token the server rejected and sends the request once more. A 401 on that retry reaches the caller.
 * A refused refresh signs out; one without a verdict does not, and the request is sent again only if
 * the token is renewed before the request's one deadline ({@link waitForToken}).
 *
 * An action issued offline ends 10 s after it was issued, whatever became of it, and is not sent
 * later. The browser's word is used for this limit and for the text of a failed network
 * ({@link OfflineActionError}), never to decide whether to try.
 *
 * Shared by both fetch variants so their 401 semantics cannot drift.
 */
async function sendWithUnauthorizedRecovery<R>(
  config: RequestConfig,
  execute: (config: RequestConfig) => Promise<R>,
): Promise<R> {
  const turn = startRequestTurn(config.signal);
  const endsAt = isOfflineAction(config.method) ? Date.now() + RENEWAL_TIMING.requestWaitMs : null;
  turn.deadlineAt = endsAt;
  const send = () =>
    endsAt === null
      ? execute(config)
      : sendBefore(endsAt, config.signal, (signal) => execute({ ...config, signal })).catch(
          (err: unknown) => {
            // What `fetch` rejects with when the network fails; its own text is English.
            throw err instanceof TypeError ? new OfflineActionError({ cause: err }) : err;
          },
        );

  await ensureTokenBeforeRequest(turn);

  try {
    return await send();
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      if (err.sentDuringImpersonation) endImpersonationAndReject();
      markTokenRejected(err.sentToken);
      const renew = () => renewAccessToken({ force: true, rejectedToken: err.sentToken });
      // With nobody signed in there is no session to wait for.
      const outcome = turn.userId === null ? await renew() : await waitForToken(turn, renew, err);
      if (outcome === 'renewed') return send();
      if (outcome === 'refused') signOutAfterRefusal();
      if (outcome === 'replaced') throw new Error('Session expired', { cause: err });
    }

    throw err;
  }
}

export function customFetch<T>(config: RequestConfig): Promise<T> {
  return sendWithUnauthorizedRecovery(config, executeRequest<T>);
}

/**
 * Header-aware variant of {@link customFetch}. Returns the parsed body and
 * the raw `Headers` object so callers can inspect response metadata (e.g.
 * `X-Metrics-Available`). Same auth refresh + 401 retry semantics as
 * {@link customFetch}; existing call-sites should keep using `customFetch`
 * unless they need to read response headers.
 */
export function customFetchWithHeaders<T>(config: RequestConfig): Promise<FetchResult<T>> {
  return sendWithUnauthorizedRecovery(config, executeRequestRaw<T>);
}
