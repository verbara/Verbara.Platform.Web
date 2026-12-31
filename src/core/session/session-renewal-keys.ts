/**
 * The `common` locale keys of the notice shown while the console waits to renew the session. Each
 * notice is keyed by its `data-notice-code`, which is the same in every locale.
 */
export const SESSION_RENEWAL_NOTICE_KEYS = {
  'session-renewal-waiting': 'session.renewal.waiting',
  'session-renewal-paused': 'session.renewal.paused',
} as const;

/**
 * The notice's controls, and the texts of a request that was not sent because of the wait and of an
 * action that got no answer offline.
 */
export const SESSION_RENEWAL_KEYS = {
  tryNow: 'session.renewal.tryNow',
  signIn: 'session.renewal.signIn',
  requestWaiting: 'session.renewal.requestWaiting',
  requestOffline: 'session.renewal.requestOffline',
} as const;
