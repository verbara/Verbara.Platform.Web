import { describe, expect, it } from 'vitest';
import { MINT_REFUSAL_KEYS } from '@/core/api/mint-refusal';
import { MFA_STEP_ERROR_KEYS } from '@/core/auth/sign-in-refusal';
import { TEST_LOCALES, createLocaleI18n } from '@/test/locale-i18n';
import { SESSION_RENEWAL_KEYS, SESSION_RENEWAL_NOTICE_KEYS } from './session-renewal-keys';

/** The sign-in page's notice for a tab that ended because someone else signed in. */
const SESSION_REPLACED_KEY = 'auth.session_replaced';

const KEYS = [
  ...Object.values(SESSION_RENEWAL_NOTICE_KEYS),
  ...Object.values(SESSION_RENEWAL_KEYS),
  SESSION_REPLACED_KEY,
];

/** The wording that the current texts replace, by locale. */
const PREVIOUS = {
  'en-US': {
    seconds: 'Recovery codes were just generated. Wait 7 seconds and try again.',
    moment: 'Recovery codes were just generated. Wait a moment and try again.',
    mfa: 'Too many attempts. Please wait a few minutes and try again.',
  },
  'es-419': {
    seconds:
      'Los códigos de recuperación se acaban de generar. Espera 7 segundos e inténtalo de nuevo.',
    moment:
      'Los códigos de recuperación se acaban de generar. Espera un momento e inténtalo de nuevo.',
    mfa: 'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.',
  },
  'pt-BR': {
    seconds:
      'Os códigos de recuperação acabaram de ser gerados. Aguarde 7 segundos e tente novamente.',
    moment:
      'Os códigos de recuperação acabaram de ser gerados. Aguarde um momento e tente novamente.',
    mfa: 'Muitas tentativas. Aguarde alguns minutos e tente novamente.',
  },
} as const;

/** Words that would name a cause: codes generated, attempts, wrong data, a busy server. */
const CAUSES = /generat|gener[ao]|ger[ao]d|attempt|intentos|tentativas|code|código|busy|ocupad/i;
const MINUTES = /minut/i;

describe.each(TEST_LOCALES)('session renewal texts in %s', (lng) => {
  // The parity gate compares key sets only, so it stays green for a key missing from all three.
  it.each(KEYS)('Text_ShouldBePresentAndNonEmpty_ForKey %s', async (key) => {
    const i18n = await createLocaleI18n(lng);
    expect(i18n.exists(key)).toBe(true);
    expect(i18n.t(key).trim()).not.toBe('');
    expect(i18n.t(key)).not.toBe(key);
  });

  it('Texts_ShouldAllDiffer_WhenTheySayDifferentThings', async () => {
    const i18n = await createLocaleI18n(lng);
    expect(new Set(KEYS.map((key) => i18n.t(key))).size).toBe(KEYS.length);
  });

  it('MintWaitText_ShouldAskToWaitWithoutNamingACause', async () => {
    const i18n = await createLocaleI18n(lng);
    const seconds = i18n.t(MINT_REFUSAL_KEYS.throttledSeconds, { count: 7 });
    const moment = i18n.t(MINT_REFUSAL_KEYS.throttled);

    expect(seconds).not.toBe(PREVIOUS[lng].seconds);
    expect(moment).not.toBe(PREVIOUS[lng].moment);
    expect(seconds).not.toMatch(CAUSES);
    expect(moment).not.toMatch(CAUSES);
    expect(seconds).toContain('7');
    expect(moment).not.toMatch(/\d/);
  });

  it('MfaWaitText_ShouldSpeakNeitherOfAttemptsNorOfMinutes', async () => {
    const i18n = await createLocaleI18n(lng);
    const text = i18n.t(MFA_STEP_ERROR_KEYS['rate-limited']);

    expect(text).not.toBe(PREVIOUS[lng].mfa);
    expect(text).not.toMatch(CAUSES);
    expect(text).not.toMatch(MINUTES);
    expect(text).not.toMatch(/\d/);
  });
});

describe('the cause check itself', () => {
  it.each(TEST_LOCALES)('Causes_ShouldMatchThePreviousWording_In %s', (lng) => {
    expect(PREVIOUS[lng].seconds).toMatch(CAUSES);
    expect(PREVIOUS[lng].moment).toMatch(CAUSES);
    expect(PREVIOUS[lng].mfa).toMatch(CAUSES);
  });
});
